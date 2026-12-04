import { and, asc, eq } from 'drizzle-orm';
import type { ApprovalLevel } from '@aiec/shared';
import { schema as s, type Executor } from '../db';
import { has, hasRole, isSystem, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { logActivity } from '../lib/activity';
import { conflict, forbidden, notFound, ruleViolation } from '../lib/errors';
import { nextNumber } from '../lib/numbering';
import { closeTasksFor, createTask, notify } from '../workflow/engine';
import { addHours } from '../lib/util';

export type ApprovalType =
  | 'quotation' | 'partner_selection' | 'partner_verification' | 'payment_exception' | 'variation'
  | 'commission' | 'project_closure' | 'refund' | 'commission_rule';

export interface ApprovalHandler {
  onApproved: (tx: Executor, actor: Actor, req: typeof s.approvalRequests.$inferSelect, comment: string | null) => Promise<void>;
  onRejected: (tx: Executor, actor: Actor, req: typeof s.approvalRequests.$inferSelect, comment: string | null) => Promise<void>;
}

const handlers = new Map<string, ApprovalHandler>();
export function registerApprovalHandler(type: ApprovalType, h: ApprovalHandler) {
  handlers.set(type, h);
}

export interface RequestApprovalInput {
  type: ApprovalType;
  recordType: string;
  recordId: string;
  title: string;
  summary?: string;
  amount?: number | null;
  levels: ApprovalLevel[];
  reasons?: unknown;
}

export async function requestApproval(tx: Executor, actor: Actor, input: RequestApprovalInput) {
  if (!input.levels.length) throw ruleViolation('An approval request needs at least one approval level');
  const number = await nextNumber(tx, actor.orgId, 'approval');
  const [req] = await tx.insert(s.approvalRequests).values({
    orgId: actor.orgId, number, type: input.type, recordType: input.recordType, recordId: input.recordId,
    title: input.title, summary: input.summary ?? null, amount: input.amount ?? null, levels: input.levels as any,
    reasons: (input.reasons ?? null) as any, requestedBy: actor.userId,
  }).returning();
  await routeToLevel(tx, actor, req, 0);
  await audit(tx, actor, { action: 'approval.requested', recordType: input.recordType, recordId: input.recordId, after: { approval: number, type: input.type, levels: input.levels, reasons: input.reasons } });
  await logActivity(tx, actor, { recordType: input.recordType, recordId: input.recordId, type: 'approval', subject: `Approval requested (${number}): ${input.title}`, body: input.summary ?? null });
  return req;
}

async function routeToLevel(tx: Executor, actor: Actor, req: typeof s.approvalRequests.$inferSelect, level: number) {
  const lvl = (req.levels as ApprovalLevel[])[level];
  await createTask(tx, actor, {
    title: `Approve: ${req.title}`,
    description: `${req.number} – level ${level + 1} (${lvl.label}). ${req.summary ?? ''}`.trim(),
    recordType: 'approval_request', recordId: req.id, assigneeRole: lvl.role, dueAt: addHours(new Date(), 24), priority: 'high',
    completionCriteria: 'Approval decision recorded with comment', dedupeKey: `approval:${req.id}:${level}`,
  });
  await notify(tx, actor, { role: lvl.role, type: 'approval_requested', title: `Approval needed: ${req.title}`, body: req.summary ?? undefined, recordType: 'approval_request', recordId: req.id, severity: 'warning' });
}

export async function decideApproval(tx: Executor, actor: Actor, approvalId: string, decision: 'approved' | 'rejected', comment: string | null, expectedVersion?: number) {
  const [req] = await tx.select().from(s.approvalRequests).where(and(eq(s.approvalRequests.id, approvalId), eq(s.approvalRequests.orgId, actor.orgId))).for('update');
  if (!req) throw notFound('Approval request');
  if (req.status !== 'pending') throw conflict(`Approval request is already ${req.status}`);
  if (expectedVersion !== undefined && expectedVersion !== req.version) throw conflict('This approval request changed since you opened it. Reload and try again.');
  const levels = req.levels as ApprovalLevel[];
  const lvl = levels[req.currentLevel];
  if (!isSystem(actor)) {
    if (!has(actor, 'approvals.decide')) throw forbidden();
    if (!hasRole(actor, lvl.role) && !hasRole(actor, 'super_admin')) throw forbidden(`This approval level requires the ${lvl.label} role`);
    // Segregation of duties: nobody approves their own request.
    if (req.requestedBy === actor.userId) throw forbidden('You cannot decide an approval you requested');
    const prior = await tx.select().from(s.approvalDecisions).where(and(eq(s.approvalDecisions.approvalRequestId, req.id), eq(s.approvalDecisions.decidedBy, actor.userId)));
    if (prior.length) throw forbidden('You have already decided an earlier level of this approval');
  }
  if (decision === 'rejected' && !comment?.trim()) throw ruleViolation('A comment is required when rejecting');

  await tx.insert(s.approvalDecisions).values({ approvalRequestId: req.id, level: req.currentLevel, role: lvl.role, decision, comment, decidedBy: actor.userId });
  await closeTasksFor(tx, actor, 'approval_request', req.id, `approval:${req.id}:${req.currentLevel}`);

  const handler = handlers.get(req.type);
  let finalStatus: string = 'pending';
  if (decision === 'rejected') {
    finalStatus = 'rejected';
    await tx.update(s.approvalRequests).set({ status: 'rejected', decidedAt: new Date(), version: req.version + 1 }).where(eq(s.approvalRequests.id, req.id));
    if (handler) await handler.onRejected(tx, actor, { ...req, status: 'rejected' }, comment);
  } else if (req.currentLevel + 1 < levels.length) {
    const [updated] = await tx.update(s.approvalRequests).set({ currentLevel: req.currentLevel + 1, version: req.version + 1 }).where(eq(s.approvalRequests.id, req.id)).returning();
    await routeToLevel(tx, actor, updated, req.currentLevel + 1);
  } else {
    finalStatus = 'approved';
    await tx.update(s.approvalRequests).set({ status: 'approved', decidedAt: new Date(), version: req.version + 1 }).where(eq(s.approvalRequests.id, req.id));
    if (handler) await handler.onApproved(tx, actor, { ...req, status: 'approved' }, comment);
  }
  await audit(tx, actor, { action: `approval.${decision}`, recordType: req.recordType, recordId: req.recordId, after: { approval: req.number, level: req.currentLevel + 1, role: lvl.role, decision, finalStatus }, reason: comment });
  await logActivity(tx, actor, { recordType: req.recordType, recordId: req.recordId, type: 'approval', subject: `${req.number} level ${req.currentLevel + 1} (${lvl.label}) ${decision}`, body: comment });
  if (req.requestedBy && finalStatus !== 'pending') {
    await notify(tx, actor, { userIds: [req.requestedBy], type: 'approval_decided', title: `${req.title}: ${finalStatus}`, body: comment ?? undefined, recordType: req.recordType, recordId: req.recordId });
  }
  return { status: finalStatus };
}

export async function cancelPendingApprovals(tx: Executor, actor: Actor, recordType: string, recordId: string, reason: string) {
  const pending = await tx.select().from(s.approvalRequests).where(and(eq(s.approvalRequests.recordType, recordType), eq(s.approvalRequests.recordId, recordId), eq(s.approvalRequests.status, 'pending')));
  for (const req of pending) {
    await tx.insert(s.approvalDecisions).values({ approvalRequestId: req.id, level: req.currentLevel, role: (req.levels as ApprovalLevel[])[req.currentLevel].role, decision: 'cancelled', comment: reason, decidedBy: actor.userId });
    await tx.update(s.approvalRequests).set({ status: 'cancelled', decidedAt: new Date(), version: req.version + 1 }).where(eq(s.approvalRequests.id, req.id));
    await closeTasksFor(tx, actor, 'approval_request', req.id);
  }
}

export async function approvalHistory(tx: Executor, recordType: string, recordId: string) {
  const reqs = await tx.select().from(s.approvalRequests).where(and(eq(s.approvalRequests.recordType, recordType), eq(s.approvalRequests.recordId, recordId))).orderBy(asc(s.approvalRequests.requestedAt));
  const out = [];
  for (const r of reqs) {
    const decisions = await tx.select().from(s.approvalDecisions).where(eq(s.approvalDecisions.approvalRequestId, r.id)).orderBy(asc(s.approvalDecisions.decidedAt));
    out.push({ ...r, decisions });
  }
  return out;
}
