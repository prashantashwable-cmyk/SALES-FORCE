import { and, eq, inArray, isNull } from 'drizzle-orm';
import { schema as s, type Executor } from '../db';
import type { Actor } from '../lib/actor';
import { nextNumber } from '../lib/numbering';
import { addHours, render } from '../lib/util';

export interface EmitInput {
  recordType?: string;
  recordId?: string;
  payload?: Record<string, unknown>;
  dedupeKey?: string;
}

export interface RuleCondition { field: string; op: 'eq' | 'ne' | 'in' | 'gte' | 'lte' | 'exists'; value?: unknown }
export type RuleAction =
  | { type: 'create_task'; title: string; description?: string; assignTo: string; dueInHours?: number; priority?: string; completionCriteria?: string; dedupe?: boolean }
  | { type: 'notify'; to: string; title: string; body?: string; channels?: string[]; severity?: string }
  | { type: 'escalate'; to: string; title: string; body?: string; channels?: string[] };

// ---------------------------------------------------------------------------
// Recipients
// ---------------------------------------------------------------------------

export async function usersWithRole(tx: Executor, orgId: string, roleKey: string): Promise<string[]> {
  const rows = await tx.select({ id: s.users.id }).from(s.users)
    .innerJoin(s.userRoleAssignments, eq(s.userRoleAssignments.userId, s.users.id))
    .innerJoin(s.roles, eq(s.roles.id, s.userRoleAssignments.roleId))
    .where(and(eq(s.users.orgId, orgId), eq(s.roles.key, roleKey), eq(s.users.status, 'active'), isNull(s.users.deletedAt)));
  return [...new Set(rows.map((r) => r.id))];
}

async function partnerAdmins(tx: Executor, partnerId: string): Promise<string[]> {
  const rows = await tx.select({ id: s.partnerUserAssignments.userId }).from(s.partnerUserAssignments)
    .innerJoin(s.users, eq(s.users.id, s.partnerUserAssignments.userId))
    .where(and(eq(s.partnerUserAssignments.partnerId, partnerId), eq(s.partnerUserAssignments.partnerRole, 'admin'), eq(s.partnerUserAssignments.active, true), eq(s.users.status, 'active')));
  return rows.map((r) => r.id);
}

/**
 * Resolve an assignment target:
 *   owner | manager | field:<payloadField> | role:<roleKey> | user:<uuid> | partner_admins | customer_contacts
 */
async function resolveTarget(tx: Executor, orgId: string, target: string, payload: Record<string, any>): Promise<{ userIds: string[]; role?: string }> {
  if (target === 'owner') return { userIds: payload.ownerId ? [payload.ownerId] : [] };
  if (target === 'manager') {
    if (!payload.ownerId) return { userIds: [] };
    const [u] = await tx.select({ managerId: s.users.managerId }).from(s.users).where(eq(s.users.id, payload.ownerId));
    return { userIds: u?.managerId ? [u.managerId] : [] };
  }
  if (target.startsWith('field:')) {
    const v = payload[target.slice(6)];
    return { userIds: Array.isArray(v) ? v : v ? [v] : [] };
  }
  if (target.startsWith('role:')) return { userIds: [], role: target.slice(5) };
  if (target.startsWith('user:')) return { userIds: [target.slice(5)] };
  if (target === 'partner_admins') return { userIds: payload.partnerId ? await partnerAdmins(tx, payload.partnerId) : [] };
  if (target === 'customer_contacts') {
    if (!payload.accountId) return { userIds: [] };
    const rows = await tx.select({ userId: s.contacts.userId }).from(s.contacts).where(and(eq(s.contacts.accountId, payload.accountId), isNull(s.contacts.deletedAt)));
    return { userIds: rows.map((r) => r.userId).filter(Boolean) as string[] };
  }
  return { userIds: [] };
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export interface CreateTaskInput {
  title: string;
  description?: string | null;
  recordType?: string | null;
  recordId?: string | null;
  assigneeId?: string | null;
  assigneeRole?: string | null;
  dueAt?: Date | null;
  priority?: string;
  completionCriteria?: string | null;
  sourceRuleKey?: string | null;
  dedupeKey?: string | null;
}

export async function createTask(tx: Executor, actor: Actor, t: CreateTaskInput) {
  if (t.dedupeKey) {
    const [existing] = await tx.select({ id: s.tasks.id }).from(s.tasks)
      .where(and(eq(s.tasks.orgId, actor.orgId), eq(s.tasks.dedupeKey, t.dedupeKey), inArray(s.tasks.status, ['open', 'in_progress'])));
    if (existing) return existing.id;
  }
  const number = await nextNumber(tx, actor.orgId, 'task');
  const [row] = await tx.insert(s.tasks).values({
    orgId: actor.orgId,
    number,
    title: t.title,
    description: t.description ?? null,
    recordType: t.recordType ?? null,
    recordId: t.recordId ?? null,
    assigneeId: t.assigneeId ?? null,
    assigneeRole: t.assigneeId ? null : t.assigneeRole ?? null,
    dueAt: t.dueAt ?? null,
    priority: t.priority ?? 'medium',
    completionCriteria: t.completionCriteria ?? null,
    sourceRuleKey: t.sourceRuleKey ?? null,
    dedupeKey: t.dedupeKey ?? null,
    createdBy: actor.userId,
    updatedBy: actor.userId,
  }).returning({ id: s.tasks.id });
  if (t.assigneeId && t.assigneeId !== actor.userId) {
    await notify(tx, actor, { userIds: [t.assigneeId], type: 'task_assigned', title: `New task: ${t.title}`, body: t.description ?? undefined, recordType: 'task', recordId: row.id });
  }
  return row.id;
}

/** Close open tasks linked to a record (optionally only those created by a given rule/dedupe prefix). */
export async function closeTasksFor(tx: Executor, actor: Actor, recordType: string, recordId: string, dedupePrefix?: string) {
  const open = await tx.select({ id: s.tasks.id, dedupeKey: s.tasks.dedupeKey }).from(s.tasks)
    .where(and(eq(s.tasks.recordType, recordType), eq(s.tasks.recordId, recordId), inArray(s.tasks.status, ['open', 'in_progress'])));
  const ids = open.filter((t) => !dedupePrefix || (t.dedupeKey ?? '').startsWith(dedupePrefix)).map((t) => t.id);
  if (ids.length) {
    await tx.update(s.tasks).set({ status: 'done', completedAt: new Date(), completedBy: actor.userId, updatedAt: new Date(), updatedBy: actor.userId })
      .where(inArray(s.tasks.id, ids));
  }
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export interface NotifyInput {
  userIds?: string[];
  role?: string;
  /** Notify the active administrators of a partner company. */
  partnerId?: string | null;
  type: string;
  title: string;
  body?: string;
  recordType?: string | null;
  recordId?: string | null;
  severity?: string;
  /** External channels are queued; delivery status is only marked delivered by provider confirmation. */
  channels?: string[];
}

export async function notify(tx: Executor, actor: Actor, n: NotifyInput) {
  const ids = new Set(n.userIds ?? []);
  if (n.role) for (const id of await usersWithRole(tx, actor.orgId, n.role)) ids.add(id);
  if (n.partnerId) for (const id of await partnerAdmins(tx, n.partnerId)) ids.add(id);
  if (!ids.size) return 0;
  const recipients = await tx.select({ id: s.users.id, email: s.users.email, phone: s.users.phone }).from(s.users)
    .where(and(inArray(s.users.id, [...ids]), eq(s.users.status, 'active')));
  if (!recipients.length) return 0;
  await tx.insert(s.notifications).values(recipients.map((r) => ({
    orgId: actor.orgId, userId: r.id, type: n.type, title: n.title, body: n.body ?? null,
    recordType: n.recordType ?? null, recordId: n.recordId ?? null, severity: n.severity ?? 'info',
  })));
  const external = (n.channels ?? []).filter((c) => c !== 'in_app');
  for (const channel of external) {
    for (const r of recipients) {
      const to = channel === 'email' ? r.email : r.phone;
      if (!to) continue;
      await tx.insert(s.communicationLogs).values({
        orgId: actor.orgId, recordType: n.recordType ?? null, recordId: n.recordId ?? null, channel, direction: 'outbound',
        recipient: to, recipientUserId: r.id, subject: n.title, body: n.body ?? n.title, templateKey: n.type, status: 'queued',
        nextAttemptAt: new Date(), sentBy: actor.userId,
      });
    }
  }
  return recipients.length;
}

// ---------------------------------------------------------------------------
// Rule evaluation
// ---------------------------------------------------------------------------

function matches(conds: RuleCondition[] | null | undefined, payload: Record<string, any>) {
  if (!conds?.length) return true;
  return conds.every((c) => {
    const v = payload[c.field];
    switch (c.op) {
      case 'eq': return v === c.value;
      case 'ne': return v !== c.value;
      case 'in': return Array.isArray(c.value) && c.value.includes(v);
      case 'gte': return Number(v) >= Number(c.value);
      case 'lte': return Number(v) <= Number(c.value);
      case 'exists': return v !== undefined && v !== null && v !== '';
      default: return false;
    }
  });
}

async function runAction(tx: Executor, actor: Actor, ruleKey: string, action: RuleAction, ev: { recordType?: string; recordId?: string; payload: Record<string, any>; slaHours?: number | null }) {
  const vars = { ...ev.payload, recordType: ev.recordType, recordId: ev.recordId };
  if (action.type === 'create_task') {
    const target = await resolveTarget(tx, actor.orgId, action.assignTo, ev.payload);
    const dueH = action.dueInHours ?? ev.slaHours ?? null;
    const base: CreateTaskInput = {
      title: render(action.title, vars),
      description: action.description ? render(action.description, vars) : null,
      recordType: ev.recordType ?? null,
      recordId: ev.recordId ?? null,
      dueAt: dueH ? addHours(new Date(), dueH) : null,
      priority: action.priority ?? 'medium',
      completionCriteria: action.completionCriteria ? render(action.completionCriteria, vars) : null,
      sourceRuleKey: ruleKey,
      dedupeKey: action.dedupe !== false && ev.recordId ? `${ruleKey}:${ev.recordId}` : null,
    };
    if (target.role) await createTask(tx, actor, { ...base, assigneeRole: target.role });
    for (const uid of target.userIds) await createTask(tx, actor, { ...base, assigneeId: uid, dedupeKey: base.dedupeKey ? `${base.dedupeKey}:${uid}` : null });
  } else {
    const target = await resolveTarget(tx, actor.orgId, action.to, ev.payload);
    await notify(tx, actor, {
      userIds: target.userIds,
      role: target.role,
      type: action.type === 'escalate' ? 'escalation' : ruleKey,
      title: render(action.title, vars),
      body: action.body ? render(action.body, vars) : undefined,
      recordType: ev.recordType,
      recordId: ev.recordId,
      severity: action.type === 'escalate' ? 'warning' : ('severity' in action && action.severity) || 'info',
      channels: action.channels,
    });
  }
}

/**
 * Record a domain event (transactional outbox) and evaluate matching rules in the same
 * transaction. Each rule runs inside a savepoint: a faulty rule is recorded on the event and
 * never rolls back the business change that emitted it.
 */
export async function emit(tx: Executor, actor: Actor, event: string, input: EmitInput = {}) {
  if (input.dedupeKey) {
    const [dup] = await tx.select({ id: s.workflowEvents.id }).from(s.workflowEvents).where(and(eq(s.workflowEvents.orgId, actor.orgId), eq(s.workflowEvents.dedupeKey, input.dedupeKey)));
    if (dup) return null;
  }
  const payload = (input.payload ?? {}) as Record<string, any>;
  const [ev] = await tx.insert(s.workflowEvents).values({
    orgId: actor.orgId, event, recordType: input.recordType ?? null, recordId: input.recordId ?? null,
    payload: payload as any, actorId: actor.userId, dedupeKey: input.dedupeKey ?? null,
  }).returning({ id: s.workflowEvents.id });

  const rules = await tx.select().from(s.workflowRules).where(and(eq(s.workflowRules.orgId, actor.orgId), eq(s.workflowRules.trigger, event), eq(s.workflowRules.enabled, true)));
  const errors: string[] = [];
  for (const rule of rules) {
    if (!matches(rule.conditions as RuleCondition[] | null, payload)) continue;
    try {
      await (tx as any).transaction(async (sp: Executor) => {
        for (const action of rule.actions as RuleAction[]) {
          await runAction(sp, actor, rule.key, action, { recordType: input.recordType, recordId: input.recordId, payload, slaHours: rule.slaHours });
        }
      });
    } catch (e: any) {
      errors.push(`${rule.key}: ${e?.message ?? e}`);
    }
  }
  await tx.update(s.workflowEvents).set({ status: errors.length ? 'failed' : 'processed', processedAt: new Date(), attempts: 1, error: errors.length ? errors.join('; ') : null })
    .where(eq(s.workflowEvents.id, ev.id));
  return ev.id;
}
