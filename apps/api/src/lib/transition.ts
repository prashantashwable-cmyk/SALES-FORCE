import { and, eq, getTableColumns, sql } from 'drizzle-orm';
import { findTransition, stateOf } from '@aiec/shared';
import type { Executor } from '../db';
import { hasAny, isSystem, type Actor } from './actor';
import { audit } from './audit';
import { logActivity } from './activity';
import { conflict, forbidden, ruleViolation } from './errors';
import { getObject } from './registry';

/**
 * Optimistic-concurrency update: succeeds only if the row still has `expectedVersion`.
 * Increments version and stamps updatedAt/updatedBy.
 */
export async function updateVersioned<T = any>(tx: Executor, table: any, id: string, expectedVersion: number | undefined, values: Record<string, unknown>, actor: Actor): Promise<T> {
  const cols = getTableColumns(table) as Record<string, any>;
  const set: Record<string, unknown> = { ...values };
  if (cols.updatedAt) set.updatedAt = new Date();
  if (cols.updatedBy) set.updatedBy = isSystem(actor) ? null : actor.userId;
  if (cols.version) set.version = sql`${cols.version} + 1`;
  const where = expectedVersion !== undefined && cols.version ? and(eq(cols.id, id), eq(cols.version, expectedVersion)) : eq(cols.id, id);
  const rows = await tx.update(table).set(set).where(where).returning();
  if (!rows.length) throw conflict('This record was changed by someone else since you opened it. Reload to see the latest version.', { code: 'version_conflict' });
  return rows[0] as T;
}

export interface TransitionOptions {
  reason?: string | null;
  comment?: string | null;
  /** Domain services pass system=true to perform transitions marked `system` in the machine. */
  system?: boolean;
  expectedVersion?: number;
  extra?: Record<string, unknown>;
  /** Skip the permission check (caller has already authorised, e.g. approval handler). */
  authorized?: boolean;
}

export async function applyTransition<T extends { id: string; version?: number }>(
  tx: Executor, actor: Actor, objectKey: string, row: T, action: string, opts: TransitionOptions = {},
): Promise<T> {
  const def = getObject(objectKey);
  const machineKey = def.machine ?? objectKey;
  const statusField = def.statusField ?? 'status';
  const t = findTransition(machineKey, action);
  if (!t) throw ruleViolation(`Unknown action "${action}" for ${def.label}`);
  const current = (row as any)[statusField] as string;
  if (!t.from.includes(current)) {
    throw ruleViolation(`Cannot ${t.label.toLowerCase()} a ${def.label.toLowerCase()} that is ${stateOf(machineKey, current)?.label ?? current}`);
  }
  if (t.system && !opts.system) throw forbidden(`"${t.label}" is performed through its dedicated workflow step`);
  if (!opts.authorized && !isSystem(actor) && !hasAny(actor, ...t.permissions)) throw forbidden();
  if (t.requires?.includes('reason') && !opts.reason?.trim()) throw ruleViolation('A reason is required');
  if (t.requires?.includes('comment') && !(opts.comment ?? opts.reason)?.trim()) throw ruleViolation('A comment is required');

  const updated = await updateVersioned<T>(tx, def.table, row.id, opts.expectedVersion ?? (row as any).version, { [statusField]: t.to, ...(opts.extra ?? {}) }, actor);
  const note = opts.reason ?? opts.comment ?? null;
  await audit(tx, actor, { action: `${objectKey}.${action}`, recordType: objectKey, recordId: row.id, before: { [statusField]: current }, after: { [statusField]: t.to, ...(opts.extra ?? {}) }, reason: note });
  await logActivity(tx, actor, {
    recordType: objectKey, recordId: row.id, type: 'status_change',
    subject: `${stateOf(machineKey, current)?.label ?? current} → ${stateOf(machineKey, t.to)?.label ?? t.to}`,
    body: note, meta: { action, from: current, to: t.to },
  });
  return updated;
}
