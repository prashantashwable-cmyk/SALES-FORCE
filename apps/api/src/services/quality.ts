import { and, asc, eq, notInArray } from 'drizzle-orm';
import type { z } from 'zod';
import type { correctiveActionCreate, handoverUpdate, inspectionResults, inspectionSchedule, inspectionTemplateCreate } from '@aiec/shared';
import { schema as s, type Executor } from '../db';
import { has, requirePerm, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { badRequest, forbidden, notFound, ruleViolation } from '../lib/errors';
import { onTransition } from '../lib/hooks';
import { nextNumber } from '../lib/numbering';
import { getVisible } from '../lib/records';
import { applyTransition, updateVersioned } from '../lib/transition';
import { closeTasksFor, emit, notify } from '../workflow/engine';
import { assertActive, recomputeHealth, userHasPerm } from './projects';

type Inspection = typeof s.inspections.$inferSelect;
type Defect = typeof s.defects.$inferSelect;
type Project = typeof s.projects.$inferSelect;

export async function createTemplate(tx: Executor, actor: Actor, input: z.infer<typeof inspectionTemplateCreate>) {
  requirePerm(actor, 'inspection.schedule');
  const keys = input.items.map((i) => i.key);
  if (new Set(keys).size !== keys.length) throw badRequest('Checklist item keys must be unique');
  const [t] = await tx.insert(s.inspectionTemplates).values({ orgId: actor.orgId, name: input.name, inspectionType: input.inspectionType, items: input.items as any, active: true }).returning();
  await audit(tx, actor, { action: 'inspection_template.create', recordType: 'inspection_template', recordId: t.id, after: { name: t.name, items: input.items.length } });
  return t;
}

export async function scheduleInspection(tx: Executor, actor: Actor, input: z.infer<typeof inspectionSchedule> & { reinspectionOf?: string | null }) {
  requirePerm(actor, 'inspection.schedule');
  const p = await getVisible<Project>(tx, actor, 'project', input.projectId, { raw: true });
  assertActive(p);
  const [tpl] = await tx.select().from(s.inspectionTemplates).where(and(eq(s.inspectionTemplates.id, input.templateId), eq(s.inspectionTemplates.orgId, actor.orgId), eq(s.inspectionTemplates.active, true)));
  if (!tpl) throw badRequest('Select an active inspection template');
  const [inspector] = await tx.select().from(s.users).where(eq(s.users.id, input.inspectorId));
  if (!inspector || inspector.userType !== 'internal' || !(await userHasPerm(tx, actor.orgId, input.inspectorId, 'inspection.perform'))) throw badRequest('The inspector must be an AIEC user authorised to perform inspections');
  if (input.workOrderId) {
    const [w] = await tx.select().from(s.workOrders).where(eq(s.workOrders.id, input.workOrderId));
    if (!w || w.projectId !== p.id) throw badRequest('Work order does not belong to this project');
  }
  const number = await nextNumber(tx, actor.orgId, 'inspection');
  const [ins] = await tx.insert(s.inspections).values({
    orgId: actor.orgId, number, projectId: p.id, workOrderId: input.workOrderId ?? null, templateId: tpl.id, inspectionType: tpl.inspectionType,
    inspectorId: input.inspectorId, scheduledAt: new Date(input.scheduledAt), status: 'scheduled', reinspectionOf: input.reinspectionOf ?? null, createdBy: actor.userId, updatedBy: actor.userId,
  } as any).returning();
  const items = tpl.items as { key: string; label: string; mandatory: boolean; guidance?: string | null }[];
  await tx.insert(s.inspectionItems).values(items.map((it, i) => ({ inspectionId: ins.id, key: it.key, label: it.label, mandatory: it.mandatory, guidance: it.guidance ?? null, sort: i })));
  await audit(tx, actor, { action: 'inspection.schedule', recordType: 'inspection', recordId: ins.id, after: { number, projectId: p.id, type: tpl.inspectionType, inspectorId: input.inspectorId } });
  await notify(tx, actor, { userIds: [input.inspectorId], type: 'inspection', title: `Inspection ${number} (${tpl.name}) scheduled for ${p.number}`, recordType: 'inspection', recordId: ins.id });
  return ins;
}

function assertInspector(actor: Actor, ins: Inspection) {
  if (!has(actor, 'inspection.perform') || ins.inspectorId !== actor.userId) throw forbidden('Only the assigned inspector can record this inspection');
}

onTransition('inspection', 'start', { guard: async (_tx, actor, row) => assertInspector(actor, row), extra: () => ({ startedAt: new Date() }) });

export async function saveResults(tx: Executor, actor: Actor, id: string, input: z.infer<typeof inspectionResults>) {
  const ins = await getVisible<Inspection>(tx, actor, 'inspection', id, { raw: true });
  assertInspector(actor, ins);
  if (ins.status !== 'in_progress') throw ruleViolation('Start the inspection before recording results');
  const items = await tx.select().from(s.inspectionItems).where(eq(s.inspectionItems.inspectionId, id));
  const byKey = new Map(items.map((i) => [i.key, i]));
  for (const r of input.items) {
    const it = byKey.get(r.key);
    if (!it) throw badRequest(`Unknown checklist item ${r.key}`);
    if (r.result === 'fail' && (!r.comment?.trim() || !r.severity)) throw ruleViolation(`"${it.label}": a failed item needs a comment and severity`);
    if (r.result === 'na' && it.mandatory) throw ruleViolation(`"${it.label}" is mandatory and cannot be marked not applicable`);
    if (r.evidenceDocumentId) {
      const [d] = await tx.select().from(s.documents).where(eq(s.documents.id, r.evidenceDocumentId));
      if (!d || d.recordType !== 'inspection' || d.recordId !== id) throw badRequest('Evidence must be uploaded to this inspection');
    }
    await tx.update(s.inspectionItems).set({ result: r.result, comment: r.comment ?? null, severity: r.result === 'fail' ? r.severity ?? null : null, evidenceDocumentId: r.evidenceDocumentId ?? it.evidenceDocumentId }).where(eq(s.inspectionItems.id, it.id));
  }
  await updateVersioned(tx, s.inspections, id, input.version, {}, actor);
  return tx.select().from(s.inspectionItems).where(eq(s.inspectionItems.inspectionId, id)).orderBy(asc(s.inspectionItems.sort));
}

/** Decide the outcome from the recorded results; failures raise defects against the installing partner. */
export async function completeInspection(tx: Executor, actor: Actor, id: string, summary: string, version?: number) {
  const ins = await getVisible<Inspection>(tx, actor, 'inspection', id, { raw: true });
  assertInspector(actor, ins);
  const items = await tx.select().from(s.inspectionItems).where(eq(s.inspectionItems.inspectionId, id)).orderBy(asc(s.inspectionItems.sort));
  const unanswered = items.filter((i) => i.mandatory && !i.result).map((i) => i.label);
  if (unanswered.length) throw ruleViolation('Record a result for every mandatory item', unanswered);
  const failed = items.filter((i) => i.result === 'fail');
  const [p] = await tx.select().from(s.projects).where(eq(s.projects.id, ins.projectId));
  const updated = await applyTransition(tx, actor, 'inspection', { ...ins, version: version ?? ins.version }, failed.length ? 'fail' : 'pass', {
    system: true, comment: summary, extra: { completedAt: new Date(), summary },
  });
  for (const f of failed) {
    const number = await nextNumber(tx, actor.orgId, 'defect');
    const [d] = await tx.insert(s.defects).values({
      orgId: actor.orgId, number, projectId: ins.projectId, inspectionId: ins.id, inspectionItemId: f.id, partnerId: p.partnerId, title: f.label,
      description: f.comment, severity: f.severity ?? 'major', status: 'open', createdBy: actor.userId, updatedBy: actor.userId,
    } as any).returning();
    await audit(tx, actor, { action: 'defect.create', recordType: 'defect', recordId: d.id, after: { number, inspection: ins.number, severity: d.severity } });
  }
  if (failed.length) {
    await emit(tx, actor, 'inspection.failed', { recordType: 'inspection', recordId: id, payload: { number: ins.number, defectCount: failed.length, projectManagerId: p.projectManagerId, partnerId: p.partnerId } });
  } else {
    await notify(tx, actor, { userIds: [p.projectManagerId].filter(Boolean) as string[], type: 'inspection', title: `Inspection ${ins.number} passed`, recordType: 'inspection', recordId: id, severity: 'success' });
  }
  await recomputeHealth(tx, ins.projectId);
  return { inspection: updated, defects: failed.length };
}

export async function scheduleReinspection(tx: Executor, actor: Actor, id: string, inspectorId: string, scheduledAt: string) {
  const ins = await getVisible<Inspection>(tx, actor, 'inspection', id, { raw: true });
  if (ins.status !== 'failed') throw ruleViolation('Only a failed inspection can be reinspected');
  const open = await tx.select({ n: s.defects.number }).from(s.defects).where(and(eq(s.defects.inspectionId, id), notInArray(s.defects.status, ['submitted_for_reinspection', 'verified', 'closed'])));
  if (open.length) throw ruleViolation('Defects must be corrected and submitted for reinspection first', open.map((o) => o.n));
  return scheduleInspection(tx, actor, { projectId: ins.projectId, workOrderId: ins.workOrderId, templateId: ins.templateId, inspectorId, scheduledAt, reinspectionOf: ins.id });
}

export async function inspectionDetail(tx: Executor, actor: Actor, id: string) {
  const ins = await getVisible<Inspection>(tx, actor, 'inspection', id);
  const [items, defects] = await Promise.all([
    tx.select().from(s.inspectionItems).where(eq(s.inspectionItems.inspectionId, id)).orderBy(asc(s.inspectionItems.sort)),
    tx.select().from(s.defects).where(eq(s.defects.inspectionId, id)),
  ]);
  return { inspection: ins, items, defects, canRecord: ins.inspectorId === actor.userId && has(actor, 'inspection.perform') };
}

// ---------------------------------------------------------------------------
// Defects & corrective actions
// ---------------------------------------------------------------------------

export async function assignDefect(tx: Executor, actor: Actor, id: string, ownerId: string, targetDate: string, version?: number) {
  requirePerm(actor, 'defect.manage');
  const d = await getVisible<Defect>(tx, actor, 'defect', id, { raw: true });
  const [owner] = await tx.select().from(s.users).where(eq(s.users.id, ownerId));
  if (!owner || owner.status !== 'active') throw badRequest('Select an active user');
  if (owner.userType === 'partner') {
    const [pa] = await tx.select().from(s.partnerUserAssignments).where(and(eq(s.partnerUserAssignments.userId, ownerId), eq(s.partnerUserAssignments.partnerId, d.partnerId ?? ''), eq(s.partnerUserAssignments.active, true)));
    if (!pa) throw badRequest('Partner users must belong to the installing partner');
  } else if (owner.userType !== 'internal') throw badRequest('Defects are assigned to AIEC or partner staff');
  if (['verified', 'closed'].includes(d.status)) throw ruleViolation('Defect is already verified');
  const updated = d.status === 'open'
    ? await applyTransition(tx, actor, 'defect', { ...d, version: version ?? d.version }, 'assign', { system: true, extra: { ownerId, targetDate } })
    : await updateVersioned(tx, s.defects, id, version, { ownerId, targetDate }, actor);
  if (d.status !== 'open') await audit(tx, actor, { action: 'defect.reassign', recordType: 'defect', recordId: id, before: { ownerId: d.ownerId, targetDate: d.targetDate }, after: { ownerId, targetDate } });
  await notify(tx, actor, { userIds: [ownerId], partnerId: d.partnerId, type: 'defect', title: `Defect ${d.number} assigned: ${d.title}`, body: `Target date ${targetDate}`, recordType: 'defect', recordId: id, severity: 'warning' });
  return updated;
}

async function assertDefectWorker(tx: Executor, actor: Actor, d: Defect) {
  if (has(actor, 'defect.manage') && actor.kind === 'internal') return;
  if (d.ownerId === actor.userId) return;
  if (actor.kind === 'partner' && actor.partnerRole === 'admin' && d.partnerId && actor.partnerIds.includes(d.partnerId)) return;
  throw forbidden();
}

export async function addCorrectiveAction(tx: Executor, actor: Actor, defectId: string, input: z.infer<typeof correctiveActionCreate>) {
  const d = await getVisible<Defect>(tx, actor, 'defect', defectId, { raw: true });
  await assertDefectWorker(tx, actor, d);
  if (['verified', 'closed'].includes(d.status)) throw ruleViolation('Defect is already verified');
  const [ca] = await tx.insert(s.correctiveActions).values({ defectId, action: input.action, ownerId: input.ownerId ?? d.ownerId ?? actor.userId, targetDate: input.targetDate ?? d.targetDate, status: 'open' }).returning();
  await audit(tx, actor, { action: 'defect.corrective_action', recordType: 'defect', recordId: defectId, after: { action: ca.action, ownerId: ca.ownerId } });
  return ca;
}

export async function completeCorrectiveAction(tx: Executor, actor: Actor, actionId: string, note: string, evidenceDocumentId?: string | null) {
  const [ca] = await tx.select().from(s.correctiveActions).where(eq(s.correctiveActions.id, actionId));
  if (!ca) throw notFound('Corrective action');
  const d = await getVisible<Defect>(tx, actor, 'defect', ca.defectId, { raw: true });
  await assertDefectWorker(tx, actor, d);
  if (!note?.trim()) throw ruleViolation('Describe what was done');
  if (evidenceDocumentId) {
    const [doc] = await tx.select().from(s.documents).where(eq(s.documents.id, evidenceDocumentId));
    if (!doc || doc.recordType !== 'defect' || doc.recordId !== d.id) throw badRequest('Evidence must be uploaded to this defect');
  }
  await tx.update(s.correctiveActions).set({ status: 'done', completedAt: new Date(), completionNote: note, evidenceDocumentId: evidenceDocumentId ?? null }).where(eq(s.correctiveActions.id, actionId));
  await audit(tx, actor, { action: 'defect.corrective_action_done', recordType: 'defect', recordId: d.id, after: { actionId, note } });
}

const workerGuard = async (tx: Executor, actor: Actor, row: Defect) => assertDefectWorker(tx, actor, row);
onTransition('defect', 'start_correction', { guard: workerGuard });
onTransition('defect', 'submit_for_reinspection', {
  guard: async (tx, actor, row) => {
    await assertDefectWorker(tx, actor, row);
    const open = await tx.select({ id: s.correctiveActions.id }).from(s.correctiveActions).where(and(eq(s.correctiveActions.defectId, row.id), eq(s.correctiveActions.status, 'open')));
    const any = await tx.select({ id: s.correctiveActions.id }).from(s.correctiveActions).where(eq(s.correctiveActions.defectId, row.id));
    if (!any.length) throw ruleViolation('Record at least one corrective action');
    if (open.length) throw ruleViolation('Complete all corrective actions first');
  },
});
const verifierGuard = async (_tx: Executor, actor: Actor, row: Defect) => {
  if (actor.kind !== 'internal') throw forbidden();
  if (row.ownerId === actor.userId) throw forbidden('The person who corrected a defect cannot verify it');
};
onTransition('defect', 'verify', { guard: verifierGuard, extra: (_r) => ({}), after: async (tx, actor, row) => { await tx.update(s.defects).set({ verifiedBy: actor.userId }).where(eq(s.defects.id, row.id)); } });
onTransition('defect', 'reject', { guard: verifierGuard, after: async (tx, actor, row, body) => { await notify(tx, actor, { userIds: [row.ownerId].filter(Boolean) as string[], partnerId: row.partnerId, type: 'defect', title: `Correction for ${row.number} rejected`, body: body.reason ?? undefined, recordType: 'defect', recordId: row.id, severity: 'warning' }); } });
onTransition('defect', 'close', { extra: () => ({ closedAt: new Date() }), after: async (tx, actor, row) => { await closeTasksFor(tx, actor, 'defect', row.id); await recomputeHealth(tx, row.projectId); } });

// ---------------------------------------------------------------------------
// Handover
// ---------------------------------------------------------------------------

const DEFAULT_HANDOVER_CHECKLIST = [
  { key: 'manuals', label: 'Operation & maintenance manual handed over', done: false },
  { key: 'drawings', label: 'As-built drawings handed over', done: false },
  { key: 'warranty', label: 'Warranty terms explained and card issued', done: false },
  { key: 'keys', label: 'Machine room / panel keys handed over', done: false },
  { key: 'training', label: 'Customer staff briefed on operation and emergency procedure', done: false },
];

export async function getHandover(tx: Executor, actor: Actor, projectId: string) {
  const p = await getVisible<Project>(tx, actor, 'project', projectId, { raw: true });
  let [h] = await tx.select().from(s.handoverRecords).where(eq(s.handoverRecords.projectId, p.id));
  if (!h && actor.kind === 'internal' && has(actor, 'handover.manage')) {
    [h] = await tx.insert(s.handoverRecords).values({ projectId: p.id, status: 'draft', checklist: DEFAULT_HANDOVER_CHECKLIST as any, customerAccepted: false }).returning();
  }
  return { handover: h ?? null, project: { id: p.id, number: p.number, status: p.status } };
}

export async function updateHandover(tx: Executor, actor: Actor, projectId: string, input: z.infer<typeof handoverUpdate>) {
  requirePerm(actor, 'handover.manage');
  const { handover: h } = await getHandover(tx, actor, projectId);
  if (!h) throw notFound('Handover record');
  if (h.customerAccepted) throw ruleViolation('The handover has been accepted and can no longer be edited');
  const updated = await updateVersioned(tx, s.handoverRecords, h.id, input.version, { checklist: (input.checklist ?? h.checklist) as any, notes: input.notes ?? h.notes, status: 'in_preparation' }, actor);
  await audit(tx, actor, { action: 'handover.update', recordType: 'project', recordId: projectId, after: { checklist: input.checklist, notes: input.notes } });
  return updated;
}

/** Customer acceptance — by the customer in the portal, or recorded by AIEC on the customer's written acceptance. */
export async function recordAcceptance(tx: Executor, actor: Actor, projectId: string, acceptedBy: string, version?: number) {
  const p = await getVisible<Project>(tx, actor, 'project', projectId, { raw: true });
  if (actor.kind === 'customer') requirePerm(actor, 'portal.customer');
  else requirePerm(actor, 'handover.manage');
  if (p.status !== 'handover_pending') throw ruleViolation('The project is not ready for handover');
  const [h] = await tx.select().from(s.handoverRecords).where(eq(s.handoverRecords.projectId, p.id));
  if (!h) throw ruleViolation('The handover record has not been prepared');
  if (h.customerAccepted) throw ruleViolation('Handover already accepted');
  const pending = ((h.checklist as { label: string; done: boolean }[]) ?? []).filter((c) => !c.done).map((c) => c.label);
  if (pending.length) throw ruleViolation('Complete the handover checklist first', pending);
  if (actor.kind === 'internal') {
    const docs = await tx.select({ id: s.documents.id }).from(s.documents).where(and(eq(s.documents.recordType, 'project'), eq(s.documents.recordId, p.id), eq(s.documents.category, 'customer_acceptance')));
    if (!docs.length) throw ruleViolation('Upload the customer’s signed acceptance (document category “customer_acceptance”) before recording it on their behalf');
  }
  const updated = await updateVersioned(tx, s.handoverRecords, h.id, version, {
    customerAccepted: true, customerAcceptedAt: new Date(), customerAcceptedBy: acceptedBy, customerAcceptanceRecordedBy: actor.userId, status: 'accepted',
  }, actor);
  await audit(tx, actor, { action: 'handover.accepted', recordType: 'project', recordId: p.id, after: { acceptedBy, recordedBy: actor.name, via: actor.kind === 'customer' ? 'customer portal' : 'recorded by AIEC from signed acceptance' } });
  await notify(tx, actor, { userIds: [p.projectManagerId].filter(Boolean) as string[], type: 'handover', title: `Handover accepted for ${p.number}`, recordType: 'project', recordId: p.id, severity: 'success' });
  return updated;
}
