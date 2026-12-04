/**
 * Offline field support. Field clients (surveyors, partner technicians) cache their assigned
 * work, record changes offline, and push them later as operations carrying the record version
 * they were based on. An operation whose base version no longer matches the server is not
 * applied: it is stored as a conflict for the user to resolve, so offline edits never silently
 * overwrite someone else's change. Operations are idempotent by client operation id.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { surveyReportSave, workOrderProgress, type syncPush } from '@aiec/shared';
import { schema as s, type Executor } from '../db';
import type { Actor } from '../lib/actor';
import { AppError, conflict, forbidden, notFound } from '../lib/errors';
import { getVisible } from '../lib/records';
import { audit } from '../lib/audit';
import { saveSurveyReport } from './surveys';
import { updateProgress } from './installation';

type Op = z.infer<typeof syncPush>['operations'][number];

const SNAPSHOT_FIELDS: Record<string, string[]> = {
  survey: ['status', 'report', 'readinessStatus', 'observations', 'latitude', 'longitude', 'version', 'updatedAt'],
  work_order: ['status', 'checklistState', 'progressPct', 'version', 'updatedAt'],
};
const pick = (row: any, keys: string[]) => Object.fromEntries(keys.map((k) => [k, row[k]]));

async function apply(tx: Executor, actor: Actor, recordType: string, recordId: string, payload: Record<string, unknown>, version: number) {
  if (recordType === 'survey') return saveSurveyReport(tx, actor, recordId, surveyReportSave.parse({ ...payload, version }));
  if (recordType === 'work_order') return updateProgress(tx, actor, recordId, workOrderProgress.parse({ ...payload, version }));
  throw forbidden('This record type cannot be edited offline');
}

export async function pushOperations(tx: Executor, actor: Actor, ops: Op[]) {
  if (actor.kind === 'customer') throw forbidden();
  const results = [];
  for (const op of ops) {
    const [prev] = await tx.select().from(s.syncOperations).where(and(eq(s.syncOperations.userId, actor.userId), eq(s.syncOperations.clientOpId, op.clientOpId)));
    if (prev) { results.push({ clientOpId: op.clientOpId, result: prev.result, serverVersion: prev.serverVersion, duplicate: true }); continue; }
    let result: 'applied' | 'conflict' | 'rejected' = 'applied';
    let serverVersion: number | null = null;
    let snapshot: Record<string, unknown> | null = null;
    let error: string | undefined;
    let details: unknown;
    try {
      const row = await getVisible<any>(tx, actor, op.recordType, op.recordId, { raw: true });
      if (row.version !== op.baseVersion) {
        result = 'conflict';
        serverVersion = row.version;
        snapshot = pick(row, SNAPSHOT_FIELDS[op.recordType]);
      } else {
        // Savepoint: a rejected operation must not abort the rest of the batch.
        const updated: any = await tx.transaction((sp) => apply(sp, actor, op.recordType, op.recordId, op.payload, op.baseVersion));
        serverVersion = updated.version;
      }
    } catch (e: any) {
      if (e instanceof AppError && e.status === 409) {
        result = 'conflict';
        const fresh = await getVisible<any>(tx, actor, op.recordType, op.recordId, { raw: true });
        serverVersion = fresh.version;
        snapshot = pick(fresh, SNAPSHOT_FIELDS[op.recordType]);
      } else if (e instanceof AppError) {
        result = 'rejected';
        error = e.message;
        details = e.details;
      } else if (e?.name === 'ZodError') {
        result = 'rejected';
        error = 'The offline change contains invalid data';
        details = e.issues?.map((i: any) => ({ path: i.path.join('.'), message: i.message }));
      } else throw e;
    }
    const [rec] = await tx.insert(s.syncOperations).values({
      orgId: actor.orgId, clientOpId: op.clientOpId, userId: actor.userId, recordType: op.recordType, recordId: op.recordId, baseVersion: op.baseVersion,
      payload: { ...op.payload, ...(error ? { _error: error } : {}), ...(op.createdAt ? { _recordedOfflineAt: op.createdAt } : {}) } as any,
      result, serverVersion, serverSnapshot: snapshot as any,
    }).returning();
    if (result !== 'applied') await audit(tx, actor, { action: `sync.${result}`, recordType: op.recordType, recordId: op.recordId, after: { clientOpId: op.clientOpId, baseVersion: op.baseVersion, serverVersion, error } });
    results.push({ clientOpId: op.clientOpId, id: rec.id, result, serverVersion, serverSnapshot: snapshot ?? undefined, error, details });
  }
  return { results };
}

export async function listConflicts(tx: Executor, actor: Actor) {
  return tx.select().from(s.syncOperations).where(and(eq(s.syncOperations.userId, actor.userId), eq(s.syncOperations.result, 'conflict'), isNull(s.syncOperations.resolvedAt))).orderBy(desc(s.syncOperations.createdAt));
}

/**
 * Resolve a conflict. `keep_server` discards the offline change. `apply_mine` applies it on top of
 * the version the user has just reviewed; if the record changed again meanwhile, it stays a conflict.
 */
export async function resolveConflict(tx: Executor, actor: Actor, id: string, resolution: 'keep_server' | 'apply_mine', version: number) {
  const [op] = await tx.select().from(s.syncOperations).where(and(eq(s.syncOperations.id, id), eq(s.syncOperations.userId, actor.userId)));
  if (!op) throw notFound('Sync conflict');
  if (op.result !== 'conflict' || op.resolvedAt) throw conflict('This conflict has already been resolved');
  let updated: any = null;
  if (resolution === 'apply_mine') {
    const payload = Object.fromEntries(Object.entries(op.payload as Record<string, unknown>).filter(([k]) => !k.startsWith('_')));
    updated = await apply(tx, actor, op.recordType, op.recordId, payload, version);
  }
  await tx.update(s.syncOperations).set({ resolvedAt: new Date(), resolution, serverVersion: updated?.version ?? op.serverVersion }).where(eq(s.syncOperations.id, id));
  await audit(tx, actor, { action: 'sync.conflict_resolved', recordType: op.recordType, recordId: op.recordId, after: { resolution, version: updated?.version ?? null } });
  return { resolution, record: updated };
}

/** Everything a field user needs offline: their open surveys or work orders, with checklists and evidence lists. */
export async function pullAssignments(tx: Executor, actor: Actor) {
  const out: Record<string, unknown> = { generatedAt: new Date().toISOString(), surveys: [], workOrders: [] };
  if (actor.kind === 'internal') {
    const surveys = await tx.select().from(s.surveys).where(and(eq(s.surveys.orgId, actor.orgId), eq(s.surveys.surveyorId, actor.userId), inArray(s.surveys.status, ['scheduled', 'in_progress', 'resurvey_required']))).orderBy(asc(s.surveys.scheduledAt));
    const result = [];
    for (const sv of surveys) {
      const [site] = sv.siteId ? await tx.select().from(s.sites).where(eq(s.sites.id, sv.siteId)) : [];
      const measurements = await tx.select().from(s.surveyMeasurements).where(eq(s.surveyMeasurements.surveyId, sv.id));
      const photos = await tx.select({ id: s.documents.id, name: s.documents.name, category: s.documents.category, capturedAt: s.documents.capturedAt }).from(s.documents)
        .where(and(eq(s.documents.recordType, 'survey'), eq(s.documents.recordId, sv.id)));
      result.push({ survey: sv, site: site ? { name: site.name, address: site.address, city: site.city, latitude: site.latitude, longitude: site.longitude } : null, measurements, photos });
    }
    out.surveys = result;
  }
  if (actor.kind === 'partner') {
    const assigned = actor.partnerRole === 'admin'
      ? sql`${s.workOrders.partnerId} in (${sql.join((actor.partnerIds.length ? actor.partnerIds : ['00000000-0000-0000-0000-000000000000']).map((x) => sql`${x}`), sql`, `)})`
      : sql`${s.workOrders.id} in (select work_order_id from work_order_assignments where user_id = ${actor.userId} and active)`;
    const wos = await tx.select().from(s.workOrders).where(and(assigned, inArray(s.workOrders.status, ['assigned', 'in_progress', 'blocked', 'rework_required']))).orderBy(asc(s.workOrders.dueDate));
    const result = [];
    for (const w of wos) {
      const [p] = await tx.select({ number: s.projects.number, name: s.projects.name, siteId: s.projects.siteId }).from(s.projects).where(eq(s.projects.id, w.projectId));
      const [site] = p?.siteId ? await tx.select({ name: s.sites.name, address: s.sites.address, city: s.sites.city }).from(s.sites).where(eq(s.sites.id, p.siteId)) : [];
      const evidence = await tx.select({ id: s.installationEvidence.id, evidenceKey: s.installationEvidence.evidenceKey, status: s.installationEvidence.status, capturedAt: s.installationEvidence.capturedAt })
        .from(s.installationEvidence).where(eq(s.installationEvidence.workOrderId, w.id));
      result.push({ workOrder: w, project: p ? { number: p.number, name: p.name } : null, site: site ?? null, evidence });
    }
    out.workOrders = result;
  }
  out.conflicts = await listConflicts(tx, actor);
  return out;
}
