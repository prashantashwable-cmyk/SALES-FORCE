import { schema, type Executor } from '../db';
import type { Actor } from './actor';

export interface AuditInput {
  action: string;
  recordType: string;
  recordId?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
}

/** Write an immutable audit log row in the caller's transaction. */
export async function audit(tx: Executor, actor: Actor, input: AuditInput) {
  await tx.insert(schema.auditLogs).values({
    orgId: actor.orgId,
    userId: actor.userId,
    action: input.action,
    recordType: input.recordType,
    recordId: input.recordId ?? null,
    before: (input.before ?? null) as any,
    after: (input.after ?? null) as any,
    reason: input.reason ?? null,
    ip: actor.ip ?? null,
  });
}
