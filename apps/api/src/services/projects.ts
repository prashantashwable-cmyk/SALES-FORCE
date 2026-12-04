import { and, asc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { formatINR, milestoneAmounts, type PaymentMilestoneInput } from '@aiec/shared';
import type { changeRequestCreate, issueCreate, issueUpdate, materialCreate, materialUpdate, milestoneUpdate, projectCreate, projectTaskCreate, projectTaskUpdate } from '@aiec/shared';
import { schema as s, type Executor } from '../db';
import { has, hasAny, requirePerm, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { logActivity } from '../lib/activity';
import { badRequest, forbidden, notFound, ruleViolation } from '../lib/errors';
import { onEditCheck, onTransition } from '../lib/hooks';
import { nextNumber } from '../lib/numbering';
import { getVisible } from '../lib/records';
import { getSetting } from '../lib/settings';
import { applyTransition, updateVersioned } from '../lib/transition';
import { addDaysIso, defined, diff, isoDate } from '../lib/util';
import { closeTasksFor, emit, notify } from '../workflow/engine';
import { registerApprovalHandler, requestApproval } from './approvals';

type Project = typeof s.projects.$inferSelect;
const TERMINAL = ['closed', 'cancelled'];

export async function userHasPerm(tx: Executor, orgId: string, userId: string, perm: string) {
  const [row] = await tx.select({ id: s.users.id }).from(s.users)
    .innerJoin(s.userRoleAssignments, eq(s.userRoleAssignments.userId, s.users.id))
    .innerJoin(s.rolePermissions, eq(s.rolePermissions.roleId, s.userRoleAssignments.roleId))
    .where(and(eq(s.users.id, userId), eq(s.users.orgId, orgId), eq(s.users.status, 'active'), eq(s.rolePermissions.permissionKey, perm))).limit(1);
  return !!row;
}

export function assertProjectManager(actor: Actor, p: Project) {
  if (!has(actor, 'project.manage')) throw forbidden();
  if (!has(actor, 'project.read_all') && p.projectManagerId !== actor.userId) throw forbidden('Only the assigned project manager can change this project');
}

export function assertActive(p: Project) {
  if (TERMINAL.includes(p.status)) throw ruleViolation(`Project is ${p.status}`);
}

onEditCheck('project', (a, row) => a.kind === 'internal' && has(a, 'project.manage') && (has(a, 'project.read_all') || row.projectManagerId === a.userId));

// ---------------------------------------------------------------------------
// Creation from the approved commercial basis
// ---------------------------------------------------------------------------

export async function createProject(tx: Executor, actor: Actor, input: z.infer<typeof projectCreate>) {
  requirePerm(actor, 'project.create');
  const q = await getVisible<typeof s.quotations.$inferSelect>(tx, actor, 'quotation', input.quotationId, { raw: true });
  if (q.status !== 'accepted') throw ruleViolation('A project can only be created from a quotation the customer has accepted');
  const [proposal] = await tx.select().from(s.partnerProposals).where(eq(s.partnerProposals.id, input.partnerProposalId));
  if (!proposal || proposal.opportunityId !== q.opportunityId) throw badRequest('The partner proposal does not belong to this opportunity');
  if (proposal.status !== 'selected') throw ruleViolation('The partner selection has not been approved');
  const [existing] = await tx.select({ number: s.projects.number }).from(s.projects).where(eq(s.projects.quotationId, q.id));
  if (existing) throw ruleViolation(`Project ${existing.number} already exists for this quotation`);
  if (!(await userHasPerm(tx, actor.orgId, input.projectManagerId, 'project.manage'))) throw badRequest('Selected user cannot manage projects');
  const [v] = await tx.select().from(s.quotationVersions).where(and(eq(s.quotationVersions.quotationId, q.id), eq(s.quotationVersions.versionNo, q.currentVersionNo)));
  if (!v || v.status !== 'accepted') throw ruleViolation('The accepted quotation version could not be found');
  const [opp] = await tx.select().from(s.opportunities).where(eq(s.opportunities.id, q.opportunityId));

  const cfg = await getSetting(tx, actor.orgId, 'project');
  let cursor = input.startTarget;
  const plan = cfg.phases.map((ph, i) => {
    const start = cursor;
    const end = addDaysIso(start, Math.max(ph.days - 1, 0));
    cursor = addDaysIso(end, 1);
    return { phaseKey: ph.key, name: ph.name, sequence: i + 1, plannedStart: start, plannedEnd: end };
  });
  const computedEnd = plan.at(-1)?.plannedEnd ?? input.startTarget;
  const number = await nextNumber(tx, actor.orgId, 'project');
  const [project] = await tx.insert(s.projects).values({
    orgId: actor.orgId, number, name: input.name ?? `${opp.name}`, opportunityId: opp.id, accountId: q.accountId, siteId: q.siteId, leadId: q.leadId,
    quotationId: q.id, quotationVersionId: v.id, partnerId: proposal.partnerId, partnerProposalId: proposal.id, projectManagerId: input.projectManagerId,
    status: 'draft', currentPhase: plan[0]?.phaseKey ?? null, startTarget: input.startTarget, targetCompletion: input.targetCompletion ?? computedEnd,
    contractValue: v.grandTotal, contractNet: v.grandTotal - v.taxTotal, partnerContractValue: proposal.amount, health: 'on_track',
    createdBy: actor.userId, updatedBy: actor.userId,
  } as any).returning();
  if (plan.length) await tx.insert(s.projectMilestones).values(plan.map((m) => ({ projectId: project.id, ...m, status: 'pending', ownerId: input.projectManagerId })));

  const schedule = (v.paymentSchedule ?? []) as PaymentMilestoneInput[];
  const amounts = milestoneAmounts(v.grandTotal, schedule);
  if (schedule.length) {
    await tx.insert(s.paymentSchedules).values(schedule.map((m, i) => ({
      orgId: actor.orgId, projectId: project.id, milestoneKey: `m${i + 1}`, name: m.name, sequence: i + 1, percentageBps: m.percentageBps,
      amountDue: amounts[i], amountReceived: 0, dueDate: addDaysIso(input.startTarget, m.dueDays ?? 0), status: 'pending',
    })));
  }
  await audit(tx, actor, { action: 'project.create', recordType: 'project', recordId: project.id, after: { number, quotation: q.number, version: v.versionNo, partnerId: proposal.partnerId, contractValue: v.grandTotal, partnerContractValue: proposal.amount } });
  await logActivity(tx, actor, { recordType: 'opportunity', recordId: opp.id, type: 'system', subject: `Project ${number} created` });
  await closeTasksFor(tx, actor, 'partner_proposal', proposal.id);
  await emit(tx, actor, 'project.created', { recordType: 'project', recordId: project.id, payload: { number, projectManagerId: input.projectManagerId, partnerId: proposal.partnerId, accountId: q.accountId } });
  return project;
}

// ---------------------------------------------------------------------------
// Milestones and tasks
// ---------------------------------------------------------------------------

export async function updateMilestone(tx: Executor, actor: Actor, milestoneId: string, input: z.infer<typeof milestoneUpdate>) {
  const [m] = await tx.select().from(s.projectMilestones).where(eq(s.projectMilestones.id, milestoneId));
  if (!m) throw notFound('Milestone');
  const p = await getVisible<Project>(tx, actor, 'project', m.projectId, { raw: true });
  assertProjectManager(actor, p); assertActive(p);
  const { version, ...rest } = input;
  const values: Record<string, unknown> = defined(rest as any);
  const slipping = values.plannedEnd && m.plannedEnd && String(values.plannedEnd) > m.plannedEnd;
  if ((slipping || values.status === 'blocked') && !String(values.delayReason ?? '').trim()) throw ruleViolation('A delay reason is required when a milestone slips or is blocked');
  if (values.status === 'in_progress' && !m.actualStart) values.actualStart = isoDate();
  if (values.status === 'completed') {
    values.actualEnd = isoDate();
    if (!m.actualStart) values.actualStart = values.actualEnd;
    if (m.plannedEnd && isoDate() > m.plannedEnd && !String(values.delayReason ?? m.delayReason ?? '').trim()) throw ruleViolation('This milestone is late; record the delay reason');
  }
  const updated = await updateVersioned(tx, s.projectMilestones, m.id, version, values, actor);
  const d = diff(m, updated);
  if (d.changed.length) await audit(tx, actor, { action: 'project.milestone_update', recordType: 'project', recordId: p.id, before: { milestone: m.name, ...d.before }, after: d.after, reason: (values.delayReason as string) ?? null });
  if (values.status === 'in_progress' || values.status === 'completed') {
    const next = values.status === 'completed' ? (await tx.select().from(s.projectMilestones).where(and(eq(s.projectMilestones.projectId, p.id), notInArray(s.projectMilestones.status, ['completed', 'skipped']))).orderBy(asc(s.projectMilestones.sequence)))[0] : m;
    await tx.update(s.projects).set({ currentPhase: next?.phaseKey ?? p.currentPhase, updatedAt: new Date() }).where(eq(s.projects.id, p.id));
  }
  await recomputeHealth(tx, p.id);
  return updated;
}

async function assertNoCycle(tx: Executor, projectId: string, taskId: string | null, dependsOn: string[]) {
  if (!dependsOn.length) return;
  const tasks = await tx.select({ id: s.projectTasks.id, dependsOn: s.projectTasks.dependsOn }).from(s.projectTasks).where(eq(s.projectTasks.projectId, projectId));
  const byId = new Map(tasks.map((t) => [t.id, (t.dependsOn as string[] | null) ?? []]));
  for (const d of dependsOn) if (!byId.has(d)) throw badRequest('Dependencies must be tasks of the same project');
  if (!taskId) return;
  byId.set(taskId, dependsOn);
  const seen = new Set<string>();
  const visit = (id: string): boolean => {
    if (id === taskId && seen.size) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return (byId.get(id) ?? []).some(visit);
  };
  if (dependsOn.some((d) => { seen.clear(); seen.add(taskId); return visit(d) || (byId.get(d) ?? []).includes(taskId); })) throw ruleViolation('This dependency would create a cycle');
}

export async function createProjectTask(tx: Executor, actor: Actor, projectId: string, input: z.infer<typeof projectTaskCreate>) {
  const p = await getVisible<Project>(tx, actor, 'project', projectId, { raw: true });
  assertProjectManager(actor, p); assertActive(p);
  await assertNoCycle(tx, projectId, null, input.dependsOn);
  if (input.milestoneId) {
    const [m] = await tx.select().from(s.projectMilestones).where(eq(s.projectMilestones.id, input.milestoneId));
    if (!m || m.projectId !== projectId) throw badRequest('Milestone does not belong to this project');
  }
  const [t] = await tx.insert(s.projectTasks).values({ projectId, ...defined(input as any), dependsOn: input.dependsOn, status: 'open', createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  await audit(tx, actor, { action: 'project.task_create', recordType: 'project', recordId: projectId, after: { taskId: t.id, title: t.title, ownerId: t.ownerId, dueDate: t.dueDate } });
  if (t.ownerId !== actor.userId) await notify(tx, actor, { userIds: [t.ownerId], type: 'task_assigned', title: `Project task assigned: ${t.title}`, recordType: 'project', recordId: projectId });
  return t;
}

export async function updateProjectTask(tx: Executor, actor: Actor, taskId: string, input: z.infer<typeof projectTaskUpdate>) {
  const [t] = await tx.select().from(s.projectTasks).where(eq(s.projectTasks.id, taskId));
  if (!t) throw notFound('Task');
  const p = await getVisible<Project>(tx, actor, 'project', t.projectId, { raw: true });
  const isOwner = t.ownerId === actor.userId;
  if (!isOwner) assertProjectManager(actor, p);
  assertActive(p);
  const { version, ...rest } = input;
  const values: Record<string, unknown> = defined(rest as any);
  if (!isOwner || has(actor, 'project.manage')) { /* full edit */ } else {
    for (const k of Object.keys(values)) if (!['status', 'delayReason'].includes(k)) delete values[k];
  }
  if (values.dependsOn) await assertNoCycle(tx, p.id, t.id, values.dependsOn as string[]);
  if (values.status === 'blocked' && !String(values.delayReason ?? '').trim()) throw ruleViolation('A reason is required when a task is blocked');
  if (values.status === 'done') {
    const deps = ((values.dependsOn as string[]) ?? (t.dependsOn as string[] | null) ?? []);
    if (deps.length) {
      const open = await tx.select({ title: s.projectTasks.title }).from(s.projectTasks).where(and(inArray(s.projectTasks.id, deps), notInArray(s.projectTasks.status, ['done', 'cancelled'])));
      if (open.length) throw ruleViolation('Complete the tasks this depends on first', open.map((o) => o.title));
    }
    values.completedAt = new Date();
  }
  const updated = await updateVersioned(tx, s.projectTasks, t.id, version, values, actor);
  const d = diff(t, updated);
  if (d.changed.length) await audit(tx, actor, { action: 'project.task_update', recordType: 'project', recordId: p.id, before: { taskId: t.id, ...d.before }, after: d.after });
  return updated;
}

// ---------------------------------------------------------------------------
// Materials, issues
// ---------------------------------------------------------------------------

function canHandleMaterials(actor: Actor, p: Project) {
  if (actor.kind === 'internal') return has(actor, 'material.manage');
  return actor.kind === 'partner' && actor.partnerRole === 'admin' && !!p.partnerId && actor.partnerIds.includes(p.partnerId);
}

export async function createMaterial(tx: Executor, actor: Actor, input: z.infer<typeof materialCreate>) {
  const p = await getVisible<Project>(tx, actor, 'project', input.projectId, { raw: true });
  if (!(actor.kind === 'internal' && has(actor, 'material.manage'))) throw forbidden();
  assertActive(p);
  const [m] = await tx.insert(s.materialRecords).values({ ...defined(input as any), qty: String(input.qty), status: 'planned', createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  await audit(tx, actor, { action: 'material.create', recordType: 'project', recordId: p.id, after: { materialId: m.id, item: m.item, qty: m.qty } });
  return m;
}

export async function updateMaterial(tx: Executor, actor: Actor, id: string, input: z.infer<typeof materialUpdate>) {
  const [m] = await tx.select().from(s.materialRecords).where(eq(s.materialRecords.id, id));
  if (!m) throw notFound('Material');
  const p = await getVisible<Project>(tx, actor, 'project', m.projectId, { raw: true });
  if (!canHandleMaterials(actor, p)) throw forbidden();
  if (actor.kind === 'partner' && !['received', 'short', 'damaged'].includes(input.status)) throw forbidden('Partners can only record receipt, shortage or damage');
  if (input.status === 'verified' && actor.kind !== 'internal') throw forbidden();
  if (['received', 'short', 'damaged'].includes(input.status) && (input.receivedQty == null || !input.receivedDate)) throw ruleViolation('Record the received quantity and date');
  if (['short', 'damaged'].includes(input.status) && !input.remarks?.trim()) throw ruleViolation('Describe the shortage or damage');
  const { version, ...rest } = input;
  const values: Record<string, unknown> = { ...defined(rest as any) };
  if (values.receivedQty != null) values.receivedQty = String(values.receivedQty);
  if (['received', 'short', 'damaged'].includes(input.status)) values.receivedBy = actor.userId;
  const updated = await updateVersioned(tx, s.materialRecords, m.id, version, values, actor);
  await audit(tx, actor, { action: 'material.update', recordType: 'project', recordId: p.id, before: { materialId: m.id, status: m.status }, after: { status: input.status, receivedQty: input.receivedQty }, reason: input.remarks });
  if (['short', 'damaged'].includes(input.status)) await createIssue(tx, actor, { projectId: p.id, workOrderId: m.workOrderId, title: `Material ${input.status}: ${m.item}`, description: input.remarks ?? null, severity: 'high', isBlocker: false, ownerId: p.projectManagerId });
  return updated;
}

export async function createIssue(tx: Executor, actor: Actor, input: z.infer<typeof issueCreate>) {
  const p = await getVisible<Project>(tx, actor, 'project', input.projectId, { raw: true });
  if (!hasAny(actor, 'issue.manage', 'material.manage', 'workorder.execute')) throw forbidden();
  assertActive(p);
  if (input.workOrderId) {
    const [w] = await tx.select().from(s.workOrders).where(eq(s.workOrders.id, input.workOrderId));
    if (!w || w.projectId !== p.id) throw badRequest('Work order does not belong to this project');
  }
  const number = await nextNumber(tx, actor.orgId, 'issue');
  const [i] = await tx.insert(s.projectIssues).values({ orgId: actor.orgId, number, ...defined(input as any), ownerId: input.ownerId ?? p.projectManagerId, status: 'open', raisedBy: actor.userId, createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  await audit(tx, actor, { action: 'issue.create', recordType: 'project_issue', recordId: i.id, after: { number, projectId: p.id, severity: i.severity, isBlocker: i.isBlocker } });
  await notify(tx, actor, { userIds: [i.ownerId, p.projectManagerId].filter((x): x is string => !!x && x !== actor.userId), type: 'issue', title: `${i.isBlocker ? 'Blocker' : 'Issue'} ${number} on ${p.number}: ${i.title}`, recordType: 'project_issue', recordId: i.id, severity: i.isBlocker || i.severity === 'critical' ? 'danger' : 'warning' });
  await recomputeHealth(tx, p.id);
  return i;
}

export async function updateIssue(tx: Executor, actor: Actor, id: string, input: z.infer<typeof issueUpdate>) {
  const i = await getVisible<typeof s.projectIssues.$inferSelect>(tx, actor, 'project_issue', id, { raw: true });
  const [p] = await tx.select().from(s.projects).where(eq(s.projects.id, i.projectId));
  const internalManager = actor.kind === 'internal' && hasAny(actor, 'issue.manage', 'project.manage');
  if (!internalManager && i.raisedBy !== actor.userId) throw forbidden();
  if (input.status === 'closed' && !internalManager) throw forbidden('Only AIEC can close an issue');
  if (['resolved', 'closed'].includes(input.status) && !(input.resolution ?? i.resolution)?.trim()) throw ruleViolation('Record the resolution');
  const { version, ...rest } = input;
  const updated = await updateVersioned(tx, s.projectIssues, id, version, { ...defined(rest as any), resolvedAt: input.status === 'resolved' ? new Date() : i.resolvedAt }, actor);
  await audit(tx, actor, { action: 'issue.update', recordType: 'project_issue', recordId: id, before: { status: i.status }, after: { status: input.status, resolution: input.resolution } });
  await recomputeHealth(tx, p.id);
  return updated;
}

// ---------------------------------------------------------------------------
// Change requests / variations (approval-controlled)
// ---------------------------------------------------------------------------

export async function createChangeRequest(tx: Executor, actor: Actor, input: z.infer<typeof changeRequestCreate>) {
  requirePerm(actor, 'project.change_request');
  const p = await getVisible<Project>(tx, actor, 'project', input.projectId, { raw: true });
  assertActive(p);
  if (input.type === 'change' && input.amountDelta !== 0) throw ruleViolation('A commercial change must be raised as a variation');
  const number = await nextNumber(tx, actor.orgId, 'change_request');
  const [cr] = await tx.insert(s.changeRequests).values({ orgId: actor.orgId, number, ...input, status: 'pending_approval', createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  const routing = await getSetting(tx, actor.orgId, 'approval_routing');
  const ar = await requestApproval(tx, actor, {
    type: 'variation', recordType: 'change_request', recordId: cr.id, amount: input.amountDelta,
    title: `${input.type === 'variation' ? 'Variation' : 'Change'} ${number} on ${p.number}: ${input.title}`,
    summary: `${input.amountDelta ? `Value change ${formatINR(input.amountDelta)}. ` : ''}${input.scheduleDeltaDays ? `Schedule change ${input.scheduleDeltaDays} day(s). ` : ''}${input.description.slice(0, 300)}`,
    levels: routing.variation,
  });
  await tx.update(s.changeRequests).set({ approvalRequestId: ar.id }).where(eq(s.changeRequests.id, cr.id));
  await audit(tx, actor, { action: 'change_request.create', recordType: 'change_request', recordId: cr.id, after: { number, projectId: p.id, amountDelta: input.amountDelta, scheduleDeltaDays: input.scheduleDeltaDays } });
  return { ...cr, approvalRequestId: ar.id };
}

registerApprovalHandler('variation', {
  async onApproved(tx, actor, req) {
    const [cr] = await tx.select().from(s.changeRequests).where(eq(s.changeRequests.id, req.recordId));
    const [p] = await tx.select().from(s.projects).where(eq(s.projects.id, cr.projectId));
    await tx.update(s.changeRequests).set({ status: 'approved', updatedAt: new Date() }).where(eq(s.changeRequests.id, cr.id));
    const values: Record<string, unknown> = {};
    if (cr.amountDelta) {
      const taxBps = (await getSetting(tx, actor.orgId, 'tax')).defaultGstBps;
      const net = Math.round(cr.amountDelta / (1 + taxBps / 10000));
      values.contractValue = p.contractValue + cr.amountDelta;
      values.contractNet = p.contractNet + net;
      if (cr.amountDelta > 0) {
        const [{ n }] = await tx.select({ n: sql<number>`coalesce(max(sequence), 0)::int` }).from(s.paymentSchedules).where(eq(s.paymentSchedules.projectId, p.id));
        await tx.insert(s.paymentSchedules).values({ orgId: p.orgId, projectId: p.id, milestoneKey: `var_${cr.number}`, name: `Variation ${cr.number}`, sequence: n + 1, percentageBps: 0, amountDue: cr.amountDelta, amountReceived: 0, dueDate: isoDate(), status: 'pending' });
      }
    }
    if (cr.scheduleDeltaDays && p.targetCompletion) values.targetCompletion = addDaysIso(p.targetCompletion, cr.scheduleDeltaDays);
    if (Object.keys(values).length) await updateVersioned(tx, s.projects, p.id, undefined, values, actor);
    await audit(tx, actor, { action: 'project.variation_applied', recordType: 'project', recordId: p.id, before: { contractValue: p.contractValue, targetCompletion: p.targetCompletion }, after: values, reason: `${cr.number} approved via ${req.number}` });
    await logActivity(tx, actor, { recordType: 'project', recordId: p.id, type: 'system', subject: `${cr.number} approved`, body: cr.title });
  },
  async onRejected(tx, actor, req, comment) {
    await tx.update(s.changeRequests).set({ status: 'rejected', updatedAt: new Date() }).where(eq(s.changeRequests.id, req.recordId));
    await audit(tx, actor, { action: 'change_request.rejected', recordType: 'change_request', recordId: req.recordId, reason: comment });
  },
});

// ---------------------------------------------------------------------------
// Health, lifecycle gates and closure
// ---------------------------------------------------------------------------

export async function recomputeHealth(tx: Executor, projectId: string) {
  const r = (await tx.execute(sql`select
      (select count(*) from project_issues where project_id = ${projectId} and is_blocker and status in ('open','in_progress'))::int blockers,
      (select count(*) from project_milestones where project_id = ${projectId} and status not in ('completed','skipped') and planned_end < ${isoDate()})::int overdue,
      (select count(*) from defects where project_id = ${projectId} and severity = 'critical' and status not in ('verified','closed'))::int critical,
      (select count(*) from work_orders where project_id = ${projectId} and status = 'blocked')::int blocked`)).rows[0] as any;
  const health = r.blockers > 0 || r.blocked > 0 ? 'blocked' : r.overdue > 1 || r.critical > 0 ? 'delayed' : r.overdue === 1 ? 'at_risk' : 'on_track';
  await tx.update(s.projects).set({ health }).where(eq(s.projects.id, projectId));
  return health;
}

/** Everything that must be true before closure, evaluated from records (never from flags users can set). */
export async function closureChecklist(tx: Executor, orgId: string, p: Project) {
  const cfg = (await getSetting(tx, orgId, 'project')).closure;
  const items: { key: string; label: string; ok: boolean; detail?: string }[] = [];
  const insp = await tx.select({ t: s.inspections.inspectionType }).from(s.inspections).where(and(eq(s.inspections.projectId, p.id), eq(s.inspections.status, 'passed')));
  const passed = new Set(insp.map((i) => i.t));
  for (const t of cfg.requiredInspectionTypes) items.push({ key: `inspection_${t}`, label: `${t.replace(/_/g, ' ')} inspection passed`, ok: passed.has(t) });
  const [{ c: openDefects }] = await tx.select({ c: sql<number>`count(*)::int` }).from(s.defects).where(and(eq(s.defects.projectId, p.id), notInArray(s.defects.status, ['closed'])));
  items.push({ key: 'defects', label: 'All defects closed', ok: openDefects === 0, detail: openDefects ? `${openDefects} open` : undefined });
  const [{ c: openWo }] = await tx.select({ c: sql<number>`count(*)::int` }).from(s.workOrders).where(and(eq(s.workOrders.projectId, p.id), notInArray(s.workOrders.status, ['approved', 'completed'])));
  items.push({ key: 'work_orders', label: 'All work orders approved', ok: openWo === 0, detail: openWo ? `${openWo} open` : undefined });
  const [{ c: openIssues }] = await tx.select({ c: sql<number>`count(*)::int` }).from(s.projectIssues).where(and(eq(s.projectIssues.projectId, p.id), inArray(s.projectIssues.status, ['open', 'in_progress'])));
  items.push({ key: 'issues', label: 'No open project issues', ok: openIssues === 0, detail: openIssues ? `${openIssues} open` : undefined });
  const [ho] = await tx.select().from(s.handoverRecords).where(eq(s.handoverRecords.projectId, p.id));
  items.push({ key: 'handover', label: 'Customer acceptance of handover recorded', ok: !!ho?.customerAccepted });
  const docs = await tx.select({ c: s.documents.category }).from(s.documents).where(and(eq(s.documents.recordType, 'project'), eq(s.documents.recordId, p.id), eq(s.documents.isLatest, true)));
  const cats = new Set(docs.map((d) => d.c));
  for (const c of cfg.requiredHandoverDocCategories) items.push({ key: `doc_${c}`, label: `${c.replace(/_/g, ' ')} uploaded`, ok: cats.has(c) });
  const [pay] = (await tx.execute(sql`select coalesce(sum(amount_due),0)::bigint due, coalesce(sum(amount_received),0)::bigint received from payment_schedules where project_id = ${p.id} and status <> 'reversed'`)).rows as any[];
  const outstanding = Number(pay.due) - Number(pay.received);
  items.push({ key: 'payments', label: cfg.requireFinalPaymentReview ? 'Outstanding balance reviewed by finance (approval step)' : 'Payments collected', ok: cfg.requireFinalPaymentReview ? true : outstanding <= 0, detail: outstanding > 0 ? `${formatINR(outstanding)} outstanding` : 'Fully collected' });
  return { items, ready: items.every((i) => i.ok), outstanding };
}

export async function requestClosure(tx: Executor, actor: Actor, projectId: string, note: string) {
  const p = await getVisible<Project>(tx, actor, 'project', projectId, { raw: true });
  assertProjectManager(actor, p);
  if (p.status !== 'completed') throw ruleViolation('Only completed projects can be closed');
  const check = await closureChecklist(tx, actor.orgId, p);
  if (!check.ready) throw ruleViolation('Closure requirements are not met', check.items.filter((i) => !i.ok).map((i) => `${i.label}${i.detail ? ` (${i.detail})` : ''}`));
  const routing = await getSetting(tx, actor.orgId, 'approval_routing');
  return requestApproval(tx, actor, {
    type: 'project_closure', recordType: 'project', recordId: p.id, amount: check.outstanding,
    title: `Close project ${p.number}`, summary: `${note}${check.outstanding > 0 ? ` — ${formatINR(check.outstanding)} outstanding` : ' — fully collected'}`,
    levels: routing.project_closure, reasons: check.items,
  });
}

registerApprovalHandler('project_closure', {
  async onApproved(tx, actor, req, comment) {
    const [p] = await tx.select().from(s.projects).where(eq(s.projects.id, req.recordId));
    const check = await closureChecklist(tx, p.orgId, p);
    if (!check.ready) throw ruleViolation('Closure requirements are no longer met', check.items.filter((i) => !i.ok).map((i) => i.label));
    await applyTransition(tx, actor, 'project', p, 'close', { system: true, authorized: true, comment: comment ?? `Approved via ${req.number}`, extra: { closedAt: new Date(), closedBy: actor.userId } });
    await emit(tx, actor, 'project.closed', { recordType: 'project', recordId: p.id, payload: { number: p.number, projectManagerId: p.projectManagerId, partnerId: p.partnerId, accountId: p.accountId } });
  },
  async onRejected(tx, actor, req, comment) {
    await logActivity(tx, actor, { recordType: 'project', recordId: req.recordId, type: 'approval', subject: 'Closure not approved', body: comment });
  },
});

export async function resumeProject(tx: Executor, actor: Actor, id: string, comment: string, version?: number) {
  const p = await getVisible<Project>(tx, actor, 'project', id, { raw: true });
  assertProjectManager(actor, p);
  if (p.status !== 'on_hold') throw ruleViolation('Project is not on hold');
  if (!comment?.trim()) throw ruleViolation('A comment is required');
  const to = p.previousStatus ?? 'planning';
  const updated = await updateVersioned(tx, s.projects, id, version, { status: to, holdReason: null, previousStatus: null }, actor);
  await audit(tx, actor, { action: 'project.resume', recordType: 'project', recordId: id, before: { status: 'on_hold' }, after: { status: to }, reason: comment });
  await logActivity(tx, actor, { recordType: 'project', recordId: id, type: 'status_change', subject: `On Hold → ${to.replace(/_/g, ' ')}`, body: comment });
  return updated;
}

const count = async (tx: Executor, q: any) => Number(((await tx.execute(q)).rows[0] as any).c);
const pmGuard = async (_tx: Executor, actor: Actor, row: Project) => assertProjectManager(actor, row);

onTransition('project', 'confirm', { guard: pmGuard });
onTransition('project', 'start_planning', { guard: pmGuard });
onTransition('project', 'site_readiness', { guard: pmGuard });
onTransition('project', 'procurement', { guard: pmGuard });
onTransition('project', 'ready_for_installation', {
  guard: async (tx, actor, row) => {
    await pmGuard(tx, actor, row);
    const n = await count(tx, sql`select count(*) c from material_records where project_id = ${row.id} and status not in ('received','verified')`);
    if (n > 0) throw ruleViolation(`${n} material record(s) not yet received`);
  },
});
onTransition('project', 'start_installation', {
  guard: async (tx, actor, row) => {
    await pmGuard(tx, actor, row);
    const n = await count(tx, sql`select count(*) c from work_orders where project_id = ${row.id} and status <> 'not_started'`);
    if (n === 0) throw ruleViolation('Create and assign at least one installation work order first');
  },
  extra: (row) => ({ actualStart: row.actualStart ?? isoDate() }),
});
onTransition('project', 'request_qa', {
  guard: async (tx, actor, row) => {
    await pmGuard(tx, actor, row);
    const n = await count(tx, sql`select count(*) c from work_orders where project_id = ${row.id} and status not in ('approved','completed')`);
    if (n > 0) throw ruleViolation(`${n} work order(s) are not yet approved`);
  },
});
onTransition('project', 'qa_cleared', {
  guard: async (tx, actor, row) => {
    await pmGuard(tx, actor, row);
    const required = (await getSetting(tx, row.orgId, 'project')).closure.requiredInspectionTypes;
    for (const t of required) {
      const n = await count(tx, sql`select count(*) c from inspections where project_id = ${row.id} and inspection_type = ${t} and status = 'passed'`);
      if (n === 0) throw ruleViolation(`A passed ${t.replace(/_/g, ' ')} inspection is required`);
    }
    const d = await count(tx, sql`select count(*) c from defects where project_id = ${row.id} and status not in ('verified','closed')`);
    if (d > 0) throw ruleViolation(`${d} defect(s) are still open`);
  },
});
onTransition('project', 'complete', {
  guard: async (tx, actor, row) => {
    await pmGuard(tx, actor, row);
    const [ho] = await tx.select().from(s.handoverRecords).where(eq(s.handoverRecords.projectId, row.id));
    if (!ho?.customerAccepted) throw ruleViolation('Customer acceptance of the handover must be recorded first');
  },
  extra: () => ({ actualCompletion: isoDate(), completedAt: new Date() }),
});
onTransition('project', 'hold', { guard: pmGuard, extra: (row, b) => ({ previousStatus: row.status, holdReason: b.reason }) });
onTransition('project', 'cancel', { extra: (_r, b) => ({ cancelReason: b.reason }) });
