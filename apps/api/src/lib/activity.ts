import { schema, type Executor } from '../db';
import type { Actor } from './actor';

export async function logActivity(
  tx: Executor,
  actor: Actor,
  a: { recordType: string; recordId: string; type: string; subject: string; body?: string | null; outcome?: string | null; occurredAt?: Date; meta?: unknown },
) {
  await tx.insert(schema.activities).values({
    orgId: actor.orgId,
    recordType: a.recordType,
    recordId: a.recordId,
    type: a.type,
    subject: a.subject,
    body: a.body ?? null,
    outcome: a.outcome ?? null,
    occurredAt: a.occurredAt ?? new Date(),
    userId: actor.userId,
    meta: (a.meta ?? null) as any,
  });
}
