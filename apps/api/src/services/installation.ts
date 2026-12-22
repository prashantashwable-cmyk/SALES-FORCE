import { and, eq, inArray, ne, notInArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { workOrderCreate, workOrderProgress, workOrderReview } from '@aiec/shared';
import { schema as s, type Executor } from '../db';
import { has, requirePerm, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { badRequest, forbidden, notFound, ruleViolation } from '../lib/errors';
import { onTransition } from '../lib/hooks';
import { nextNumber } from '../lib/numbering';
import { getVisible } from '../lib/records';
import { getSetting } from '../lib/settings';
import { applyTransition, updateVersioned } from '../lib/transition';
import { closeTasksFor, emit, notify } from '../workflow/engine';
import { sha256 } from '../auth/crypto';
import { uploadDocument } from './documents';
import { assertActive, createIssue, recomputeHealth } from './projects';
import { checkEligibility } from './partners';

type WorkOrder = typeof s.workOrders.$inferSelect;
type Project = typeof s.projects.$inferSelect;
type Check = { key: string; label: string; mandatory: boolean };

async function projectOf(tx: Executor, w: WorkOrder) {
  const [p] = await tx.select().from(s.projects).where(eq(s.projects.id, w.projectId));
  return p;
}

function canDispatch(actor: Actor, p: Project) {
  if (actor.kind === 'internal') return has(actor, 'workorder.manage');
  return actor.kind === 'partner' && actor.partnerRole === 'admin' && !!p.partnerId && actor.partnerIds.includes(p.partnerId);
}

async function isAssigned(tx: Executor, workOrderId: string, userId: string) {
  const [a] = await tx.select().from(s.workOrderAssignments).where(and(eq(s.workOrderAssignments.workOrderId, workOrderId), eq(s.workOrderAssignments.userId, userId), eq(s.workOrderAssignments.active, true)));
  return a ?? null;
}

/** Field execution is limited to technicians actively assigned to the work order. */
async function assertExecutor(tx: Executor, actor: Actor, w: WorkOrder) {
  if (!has(actor, 'workorder.execute') || !(await isAssigned(tx, w.id, actor.userId))) throw forbidden('Only technicians assigned to this work order can do this');
}

export async function createWorkOrder(tx: Executor, actor: Actor, input: z.infer<typeof workOrderCreate>) {
  requirePerm(actor, 'workorder.manage');
  const p = await getVisible<Project>(tx, actor, 'project', input.projectId, { raw: true });
  assertActive(p);
  if (!p.partnerId) throw ruleViolation('Project has no installation partner');
  const cfg = await getSetting(tx, actor.orgId, 'project');
  const number = await nextNumber(tx, actor.orgId, 'work_order');
  const { technicianIds, ...rest } = input;
  const [w] = await tx.insert(s.workOrders).values({
    orgId: actor.orgId, number, ...rest, siteId: p.siteId, partnerId: p.partnerId, status: 'not_started',
    safetyChecklist: (input.safetyChecklist ?? cfg.defaultSafetyChecklist) as any, requiredEvidence: (input.requiredEvidence ?? cfg.defaultRequiredEvidence) as any,
    requiredMaterials: input.requiredMaterials as any, checklistState: {} as any, progressPct: 0, createdBy: actor.userId, updatedBy: actor.userId,
  } as any).returning();
  await audit(tx, actor, { action: 'work_order.create', recordType: 'work_order', recordId: w.id, after: { number, projectId: p.id, title: w.title, dueDate: w.dueDate } });
  if (technicianIds.length) return assignWorkOrder(tx, actor, w.id, technicianIds, input.teamName ?? null);
  await notify(tx, actor, { partnerId: p.partnerId, type: 'work_order', title: `New work order ${number} on ${p.number}: assign technicians`, recordType: 'work_order', recordId: w.id });
  return w;
}

export async function assignWorkOrder(tx: Executor, actor: Actor, id: string, technicianIds: string[], teamName: string | null, version?: number) {
  const w = await getVisible<WorkOrder>(tx, actor, 'work_order', id, { raw: true });
  const p = await projectOf(tx, w);
  if (!canDispatch(actor, p)) throw forbidden();
  if (['submitted_for_review', 'approved', 'completed'].includes(w.status)) throw ruleViolation(`Cannot reassign a work order that is ${w.status.replace(/_/g, ' ')}`);
  const elig = await checkEligibility(tx, actor.orgId, w.partnerId!, {});
  if (!elig.eligible) throw ruleViolation('The partner is not currently eligible for assignments', elig.reasons);
  const valid = await tx.select({ userId: s.partnerUserAssignments.userId }).from(s.partnerUserAssignments)
    .innerJoin(s.users, eq(s.users.id, s.partnerUserAssignments.userId))
    .where(and(eq(s.partnerUserAssignments.partnerId, w.partnerId!), eq(s.partnerUserAssignments.active, true), eq(s.users.status, 'active'), inArray(s.partnerUserAssignments.userId, technicianIds)));
  const validIds = new Set(valid.map((v) => v.userId));
  const invalid = technicianIds.filter((t) => !validIds.has(t));
  if (invalid.length) throw badRequest('Technicians must be active staff of the project’s partner company');
  // Deactivate technicians no longer on the team, then upsert the new team. One row per
  // (work order, technician) is kept (unique index), so re-adding someone reactivates their row;
  // an acceptance stays valid only if they were continuously assigned.
  await tx.update(s.workOrderAssignments).set({ active: false })
    .where(and(eq(s.workOrderAssignments.workOrderId, id), eq(s.workOrderAssignments.active, true), notInArray(s.workOrderAssignments.userId, technicianIds)));
  await tx.insert(s.workOrderAssignments)
    .values(technicianIds.map((u, i) => ({ workOrderId: id, userId: u, role: i === 0 ? 'lead' : 'member', assignedBy: actor.userId, active: true })))
    .onConflictDoUpdate({
      target: [s.workOrderAssignments.workOrderId, s.workOrderAssignments.userId],
      set: {
        role: sql`excluded.role`, assignedBy: sql`excluded.assigned_by`, active: true,
        assignedAt: sql`case when ${s.workOrderAssignments.active} then ${s.workOrderAssignments.assignedAt} else now() end`,
        acceptedAt: sql`case when ${s.workOrderAssignments.active} then ${s.workOrderAssignments.acceptedAt} else null end`,
      },
    });
  const values: Record<string, unknown> = { teamName: teamName ?? w.teamName };
  if (w.status === 'not_started') values.status = 'assigned';
  const updated = await updateVersioned<WorkOrder>(tx, s.workOrders, id, version, values, actor);
  await audit(tx, actor, { action: 'work_order.assign', recordType: 'work_order', recordId: id, before: { status: w.status }, after: { technicianIds, teamName, status: updated.status } });
  await notify(tx, actor, { userIds: technicianIds, type: 'work_order', title: `Work order ${w.number} assigned to you`, body: w.title, recordType: 'work_order', recordId: id, channels: ['in_app'] });
  return updated;
}

export async function acceptAssignment(tx: Executor, actor: Actor, id: string) {
  const w = await getVisible<WorkOrder>(tx, actor, 'work_order', id, { raw: true });
  const a = await isAssigned(tx, id, actor.userId);
  if (!a) throw forbidden();
  if (!a.acceptedAt) await tx.update(s.workOrderAssignments).set({ acceptedAt: new Date() }).where(eq(s.workOrderAssignments.id, a.id));
  await audit(tx, actor, { action: 'work_order.accept', recordType: 'work_order', recordId: w.id });
}

export async function updateProgress(tx: Executor, actor: Actor, id: string, input: z.infer<typeof workOrderProgress>) {
  const w = await getVisible<WorkOrder>(tx, actor, 'work_order', id, { raw: true });
  await assertExecutor(tx, actor, w);
  if (!['assigned', 'in_progress', 'blocked', 'rework_required'].includes(w.status)) throw ruleViolation(`Progress cannot be updated while ${w.status.replace(/_/g, ' ')}`);
  const known = new Set([...(w.safetyChecklist as Check[] ?? []), ...(w.requiredEvidence as Check[] ?? [])].map((c) => c.key));
  const state = { ...((w.checklistState as Record<string, unknown>) ?? {}) };
  for (const [k, v] of Object.entries(input.checklistState ?? {})) {
    if (!known.has(k)) throw badRequest(`Unknown checklist item ${k}`);
    state[k] = { ...v, by: actor.userId, at: new Date().toISOString() };
  }
  return updateVersioned(tx, s.workOrders, id, input.version, { checklistState: state, progressPct: input.progressPct ?? w.progressPct }, actor);
}

function missingSafety(w: WorkOrder) {
  const state = (w.checklistState as Record<string, { done?: boolean }>) ?? {};
  return ((w.safetyChecklist as Check[]) ?? []).filter((c) => c.mandatory && !state[c.key]?.done).map((c) => c.label);
}

export async function addEvidence(tx: Executor, actor: Actor, id: string, file: { buffer: Buffer; filename: string; mimetype: string }, meta: { evidenceKey: string; capturedAt?: string; latitude?: string; longitude?: string }) {
  const w = await getVisible<WorkOrder>(tx, actor, 'work_order', id, { raw: true });
  await assertExecutor(tx, actor, w);
  if (!['in_progress', 'rework_required'].includes(w.status)) throw ruleViolation('Evidence can only be added while work is in progress');
  const keys = new Set(((w.requiredEvidence as Check[]) ?? []).map((c) => c.key));
  if (!keys.has(meta.evidenceKey) && meta.evidenceKey !== 'other') throw badRequest('Unknown evidence type for this work order');
  if (!file.mimetype.startsWith('image/') && !file.mimetype.startsWith('video/') && file.mimetype !== 'application/pdf') throw badRequest('Evidence must be a photo, video or PDF');
  // The same file may not be reused as evidence for different work.
  const hash = sha256(file.buffer);
  const [reused] = await tx.select({ wo: s.workOrders.number }).from(s.installationEvidence)
    .innerJoin(s.workOrders, eq(s.workOrders.id, s.installationEvidence.workOrderId))
    .where(and(eq(s.installationEvidence.sha256, hash), eq(s.workOrders.orgId, actor.orgId), ne(s.installationEvidence.workOrderId, id))).limit(1);
  if (reused) throw ruleViolation(`This file has already been submitted as evidence for work order ${reused.wo}. Capture a new photo of this work.`);
  const [dupHere] = await tx.select({ id: s.installationEvidence.id }).from(s.installationEvidence)
    .where(and(eq(s.installationEvidence.sha256, hash), eq(s.installationEvidence.workOrderId, id), ne(s.installationEvidence.status, 'rejected'))).limit(1);
  if (dupHere) throw ruleViolation('This file is already attached to this work order');
  const doc = await uploadDocument(tx, actor, {
    recordType: 'work_order', recordId: id, category: 'installation_evidence', filename: file.filename, mimeType: file.mimetype, buffer: file.buffer, visibility: 'partner',
    capturedAt: meta.capturedAt ? new Date(meta.capturedAt) : new Date(), latitude: meta.latitude ?? null, longitude: meta.longitude ?? null,
  });
  const [ev] = await tx.insert(s.installationEvidence).values({
    workOrderId: id, projectId: w.projectId, documentId: doc.id, sha256: hash, evidenceKey: meta.evidenceKey, capturedAt: doc.capturedAt,
    latitude: meta.latitude ?? null, longitude: meta.longitude ?? null, userId: actor.userId, status: 'pending',
  }).returning();
  return { evidence: ev, document: { id: doc.id, name: doc.name, sha256: doc.sha256 } };
}

export async function submitWorkOrder(tx: Executor, actor: Actor, id: string, version?: number) {
  const w = await getVisible<WorkOrder>(tx, actor, 'work_order', id, { raw: true });
  await assertExecutor(tx, actor, w);
  const problems: string[] = [];
  const safety = missingSafety(w);
  if (safety.length) problems.push(`Safety checklist incomplete: ${safety.join('; ')}`);
  const ev = await tx.select().from(s.installationEvidence).where(and(eq(s.installationEvidence.workOrderId, id), ne(s.installationEvidence.status, 'rejected')));
  const have = new Set(ev.map((e) => e.evidenceKey));
  const missing = ((w.requiredEvidence as Check[]) ?? []).filter((c) => c.mandatory && !have.has(c.key)).map((c) => c.label);
  if (missing.length) problems.push(`Mandatory evidence missing: ${missing.join('; ')}`);
  if (problems.length) throw ruleViolation('The work order cannot be submitted yet', problems);
  const p = await projectOf(tx, w);
  const updated = await applyTransition(tx, actor, 'work_order', { ...w, version: version ?? w.version }, 'submit', { system: true, authorized: true, extra: { submittedAt: new Date(), submittedBy: actor.userId, progressPct: 100 } });
  await emit(tx, actor, 'workorder.submitted', { recordType: 'work_order', recordId: id, payload: { number: w.number, projectManagerId: p.projectManagerId, partnerId: w.partnerId } });
  return updated;
}

export async function reviewWorkOrder(tx: Executor, actor: Actor, id: string, input: z.infer<typeof workOrderReview>) {
  requirePerm(actor, 'workorder.review');
  if (actor.kind !== 'internal') throw forbidden();
  const w = await getVisible<WorkOrder>(tx, actor, 'work_order', id, { raw: true });
  if (w.submittedBy === actor.userId) throw forbidden('You cannot review work you submitted');
  const evidence = await tx.select().from(s.installationEvidence).where(and(eq(s.installationEvidence.workOrderId, id), eq(s.installationEvidence.status, 'pending')));
  for (const e of evidence) {
    const decision = input.evidenceDecisions[e.id];
    if (decision) await tx.update(s.installationEvidence).set({ status: decision, reviewedBy: actor.userId, reviewedAt: new Date() }).where(eq(s.installationEvidence.id, e.id));
  }
  if (input.decision === 'approve') {
    const accepted = await tx.select({ k: s.installationEvidence.evidenceKey }).from(s.installationEvidence).where(and(eq(s.installationEvidence.workOrderId, id), eq(s.installationEvidence.status, 'accepted')));
    const have = new Set(accepted.map((a) => a.k));
    const missing = ((w.requiredEvidence as Check[]) ?? []).filter((c) => c.mandatory && !have.has(c.key)).map((c) => c.label);
    if (missing.length) throw ruleViolation('Accept the mandatory evidence before approving', missing);
  }
  const action = input.decision === 'approve' ? 'approve' : 'request_rework';
  const updated = await applyTransition(tx, actor, 'work_order', { ...w, version: input.version ?? w.version }, action, {
    system: true, reason: input.decision === 'rework' ? input.comment : undefined, comment: input.comment,
    extra: { reviewedAt: new Date(), reviewedBy: actor.userId, reviewComment: input.comment },
  });
  await closeTasksFor(tx, actor, 'work_order', id);
  const techs = await tx.select({ u: s.workOrderAssignments.userId }).from(s.workOrderAssignments).where(and(eq(s.workOrderAssignments.workOrderId, id), eq(s.workOrderAssignments.active, true)));
  await notify(tx, actor, { userIds: techs.map((t) => t.u), partnerId: w.partnerId, type: 'work_order', title: `Work order ${w.number} ${input.decision === 'approve' ? 'approved' : 'needs rework'}`, body: input.comment, recordType: 'work_order', recordId: id, severity: input.decision === 'approve' ? 'success' : 'warning' });
  await recomputeHealth(tx, w.projectId);
  return updated;
}

export async function workOrderDetail(tx: Executor, actor: Actor, id: string) {
  const w = await getVisible<WorkOrder>(tx, actor, 'work_order', id);
  const [assignments, evidence, materials] = await Promise.all([
    tx.select({ id: s.workOrderAssignments.id, userId: s.workOrderAssignments.userId, name: s.users.name, role: s.workOrderAssignments.role, acceptedAt: s.workOrderAssignments.acceptedAt, active: s.workOrderAssignments.active })
      .from(s.workOrderAssignments).innerJoin(s.users, eq(s.users.id, s.workOrderAssignments.userId)).where(and(eq(s.workOrderAssignments.workOrderId, id), eq(s.workOrderAssignments.active, true))),
    tx.select({ e: s.installationEvidence, name: s.documents.name, mimeType: s.documents.mimeType }).from(s.installationEvidence).innerJoin(s.documents, eq(s.documents.id, s.installationEvidence.documentId)).where(eq(s.installationEvidence.workOrderId, id)),
    tx.select().from(s.materialRecords).where(eq(s.materialRecords.workOrderId, id)),
  ]);
  const assigned = assignments.some((a) => a.userId === actor.userId);
  return { workOrder: w, assignments, evidence: evidence.map((r) => ({ ...r.e, name: r.name, mimeType: r.mimeType })), materials, canExecute: assigned && has(actor, 'workorder.execute'), missingSafety: missingSafety(w as WorkOrder) };
}

const executorGuard = async (tx: Executor, actor: Actor, row: WorkOrder) => assertExecutor(tx, actor, row);
onTransition('work_order', 'start', {
  guard: async (tx, actor, row) => {
    await assertExecutor(tx, actor, row);
    const missing = missingSafety(row);
    if (missing.length) throw ruleViolation('Complete the mandatory safety checklist before starting work', missing);
  },
});
onTransition('work_order', 'block', {
  guard: async (tx, actor, row) => { if (!has(actor, 'workorder.manage')) await executorGuard(tx, actor, row); },
  extra: (_r, b) => ({ blockedReason: b.reason }),
  after: async (tx, actor, row, body) => {
    const p = await projectOf(tx, row);
    await createIssue(tx, actor, { projectId: row.projectId, workOrderId: row.id, title: `Work order ${row.number} blocked`, description: body.reason ?? null, severity: 'high', isBlocker: true, ownerId: p.projectManagerId });
    await emit(tx, actor, 'workorder.blocked', { recordType: 'work_order', recordId: row.id, payload: { number: row.number, reason: body.reason, projectManagerId: p.projectManagerId, partnerId: row.partnerId } });
  },
});
onTransition('work_order', 'unblock', {
  guard: async (tx, actor, row) => { if (!has(actor, 'workorder.manage')) await executorGuard(tx, actor, row); },
  extra: () => ({ blockedReason: null }),
  after: async (tx, _actor, row) => { await recomputeHealth(tx, row.projectId); },
});
onTransition('work_order', 'complete', { extra: () => ({ completedAt: new Date() }) });

export async function getWorkOrder(tx: Executor, id: string) {
  const [w] = await tx.select().from(s.workOrders).where(eq(s.workOrders.id, id));
  if (!w) throw notFound('Work order');
  return w;
}

export { sql };
