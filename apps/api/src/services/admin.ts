/**
 * Administration: users, roles and permissions, business settings, picklists, workflow
 * rules, notification templates, audit log, integrations and system health.
 * Every change is permission-checked here and written to the audit log.
 */
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import {
  PERMISSIONS, ROLES, SETTING_KEYS, SETTING_LABELS, SETTING_SCHEMAS, type SettingKey,
  notificationTemplateUpsert, picklistUpsert, userCreate, userUpdate, workflowRuleUpdate,
} from '@aiec/shared';
import { schema as s, type Executor } from '../db';
import { config } from '../config';
import { requirePerm, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { AppError, badRequest, conflict, forbidden, notFound, ruleViolation } from '../lib/errors';
import { getSetting, setSetting } from '../lib/settings';
import { updateVersioned } from '../lib/transition';
import { hashPassword, passwordProblems } from '../auth/crypto';
import { channelConfigured } from '../integrations/messaging';

const escapeLike = (v: string) => v.replace(/[%_\\]/g, (c) => `\\${c}`);

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export async function listUsers(tx: Executor, actor: Actor, q: { search?: string; type?: string; status?: string; role?: string }) {
  requirePerm(actor, 'admin.users');
  const conds: SQL[] = [eq(s.users.orgId, actor.orgId), isNull(s.users.deletedAt)];
  if (q.type) conds.push(eq(s.users.userType, q.type));
  if (q.status) conds.push(eq(s.users.status, q.status));
  if (q.search?.trim()) conds.push(or(ilike(s.users.name, `%${escapeLike(q.search.trim())}%`), ilike(s.users.email, `%${escapeLike(q.search.trim())}%`))!);
  if (q.role) conds.push(sql`${s.users.id} in (select ura.user_id from user_role_assignments ura join roles r on r.id = ura.role_id where r.key = ${q.role})`);
  const users = await tx.select({
    id: s.users.id, name: s.users.name, email: s.users.email, phone: s.users.phone, title: s.users.title, userType: s.users.userType, status: s.users.status,
    managerId: s.users.managerId, lastLoginAt: s.users.lastLoginAt, lockedUntil: s.users.lockedUntil, version: s.users.version, createdAt: s.users.createdAt,
  }).from(s.users).where(and(...conds)).orderBy(asc(s.users.name)).limit(500);
  const ids = users.map((u) => u.id);
  const roleRows = ids.length ? await tx.select({ userId: s.userRoleAssignments.userId, key: s.roles.key, name: s.roles.name }).from(s.userRoleAssignments)
    .innerJoin(s.roles, eq(s.roles.id, s.userRoleAssignments.roleId)).where(inArray(s.userRoleAssignments.userId, ids)) : [];
  const partnerRows = ids.length ? await tx.select({ userId: s.partnerUserAssignments.userId, partner: s.partners.companyName, role: s.partnerUserAssignments.partnerRole })
    .from(s.partnerUserAssignments).innerJoin(s.partners, eq(s.partners.id, s.partnerUserAssignments.partnerId)).where(and(inArray(s.partnerUserAssignments.userId, ids), eq(s.partnerUserAssignments.active, true))) : [];
  return users.map((u) => ({
    ...u,
    roles: roleRows.filter((r) => r.userId === u.id).map((r) => ({ key: r.key, name: r.name })),
    partner: partnerRows.find((p) => p.userId === u.id) ?? null,
    locked: !!(u.lockedUntil && u.lockedUntil > new Date()),
  }));
}

async function resolveRoles(tx: Executor, orgId: string, keys: string[], kind: string) {
  const rows = await tx.select().from(s.roles).where(and(eq(s.roles.orgId, orgId), inArray(s.roles.key, keys)));
  const missing = keys.filter((k) => !rows.some((r) => r.key === k));
  if (missing.length) throw badRequest(`Unknown role(s): ${missing.join(', ')}`);
  const wrong = rows.filter((r) => r.kind !== kind);
  if (wrong.length) throw badRequest(`Role(s) ${wrong.map((r) => r.name).join(', ')} cannot be given to ${kind} users`);
  return rows;
}

/** Create an internal staff user. Partner and customer users are created from their partner / account records. */
export async function createUser(tx: Executor, actor: Actor, input: z.infer<typeof userCreate>) {
  requirePerm(actor, 'admin.users');
  const roles = await resolveRoles(tx, actor.orgId, input.roleKeys, 'internal');
  if (roles.some((r) => r.key === 'super_admin') && !actor.roles.includes('super_admin')) throw forbidden('Only a Super Admin can grant Super Admin');
  if (input.password) { const p = passwordProblems(input.password); if (p) throw badRequest(p); }
  const [dup] = await tx.select({ id: s.users.id }).from(s.users).where(and(eq(s.users.orgId, actor.orgId), sql`lower(${s.users.email}) = ${input.email.toLowerCase()}`));
  if (dup) throw conflict('A user with this email already exists');
  const [u] = await tx.insert(s.users).values({
    orgId: actor.orgId, email: input.email, name: input.name, phone: input.phone ?? null, title: input.title ?? null, userType: 'internal', status: 'active',
    managerId: input.managerId ?? null, passwordHash: input.password ? await hashPassword(input.password) : null, createdBy: actor.userId, updatedBy: actor.userId,
  }).returning();
  for (const r of roles) await tx.insert(s.userRoleAssignments).values({ userId: u.id, roleId: r.id, assignedBy: actor.userId });
  await audit(tx, actor, { action: 'user.create', recordType: 'user', recordId: u.id, after: { email: u.email, name: u.name, roles: input.roleKeys } });
  return { id: u.id, email: u.email, signIn: input.password ? 'Password set by administrator' : 'User signs in with a one-time code and then sets a password' };
}

export async function updateUser(tx: Executor, actor: Actor, id: string, input: z.infer<typeof userUpdate>) {
  requirePerm(actor, 'admin.users');
  const [u] = await tx.select().from(s.users).where(and(eq(s.users.id, id), eq(s.users.orgId, actor.orgId), isNull(s.users.deletedAt)));
  if (!u) throw notFound('User');
  if (id === actor.userId && input.status === 'disabled') throw ruleViolation('You cannot disable your own account');
  const before = await tx.select({ key: s.roles.key }).from(s.userRoleAssignments).innerJoin(s.roles, eq(s.roles.id, s.userRoleAssignments.roleId)).where(eq(s.userRoleAssignments.userId, id));
  const beforeKeys = before.map((r) => r.key);
  if (beforeKeys.includes('super_admin') && !actor.roles.includes('super_admin')) throw forbidden('Only a Super Admin can change a Super Admin');
  const { version, roleKeys, ...rest } = input;
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rest)) if (v !== undefined) patch[k] = v;
  if (input.managerId === id) throw badRequest('A user cannot be their own manager');
  const updated = await updateVersioned(tx, s.users, id, version, patch, actor);
  if (roleKeys) {
    if (u.userType !== 'internal') throw ruleViolation('Partner and customer roles are managed from their partner or account');
    const roles = await resolveRoles(tx, actor.orgId, roleKeys, 'internal');
    if (roles.some((r) => r.key === 'super_admin') !== beforeKeys.includes('super_admin') && !actor.roles.includes('super_admin')) throw forbidden('Only a Super Admin can grant or remove Super Admin');
    if (beforeKeys.includes('super_admin') && !roleKeys.includes('super_admin')) await assertAnotherSuperAdmin(tx, actor.orgId, id);
    await tx.delete(s.userRoleAssignments).where(eq(s.userRoleAssignments.userId, id));
    for (const r of roles) await tx.insert(s.userRoleAssignments).values({ userId: id, roleId: r.id, assignedBy: actor.userId });
  }
  if (input.status === 'disabled') {
    if (beforeKeys.includes('super_admin')) await assertAnotherSuperAdmin(tx, actor.orgId, id);
    await tx.update(s.sessions).set({ revokedAt: new Date() }).where(and(eq(s.sessions.userId, id), isNull(s.sessions.revokedAt)));
  }
  await audit(tx, actor, { action: 'user.update', recordType: 'user', recordId: id, before: { status: u.status, roles: beforeKeys, managerId: u.managerId }, after: { ...patch, roles: roleKeys } });
  return { ...updated, passwordHash: undefined };
}

async function assertAnotherSuperAdmin(tx: Executor, orgId: string, exceptUserId: string) {
  const [{ c }] = (await tx.execute(sql`select count(*)::int c from users u join user_role_assignments ura on ura.user_id = u.id join roles r on r.id = ura.role_id
    where u.org_id = ${orgId} and r.key = 'super_admin' and u.status = 'active' and u.deleted_at is null and u.id <> ${exceptUserId}`)).rows as any[];
  if (Number(c) === 0) throw ruleViolation('At least one active Super Admin must remain');
}

export async function unlockUser(tx: Executor, actor: Actor, id: string) {
  requirePerm(actor, 'admin.users');
  const [u] = await tx.select().from(s.users).where(and(eq(s.users.id, id), eq(s.users.orgId, actor.orgId)));
  if (!u) throw notFound('User');
  await tx.update(s.users).set({ failedLoginCount: 0, lockedUntil: null }).where(eq(s.users.id, id));
  await audit(tx, actor, { action: 'user.unlock', recordType: 'user', recordId: id });
}

// ---------------------------------------------------------------------------
// Roles & permission matrix
// ---------------------------------------------------------------------------

export async function permissionMatrix(tx: Executor, actor: Actor) {
  requirePerm(actor, 'admin.roles');
  const roles = await tx.select().from(s.roles).where(eq(s.roles.orgId, actor.orgId)).orderBy(asc(s.roles.kind), asc(s.roles.name));
  const grants = roles.length ? await tx.select().from(s.rolePermissions).where(inArray(s.rolePermissions.roleId, roles.map((r) => r.id))) : [];
  const perms = await tx.select().from(s.permissions).orderBy(asc(s.permissions.module), asc(s.permissions.key));
  const counts = (await tx.execute(sql`select ura.role_id, count(*)::int c from user_role_assignments ura join users u on u.id = ura.user_id where u.org_id = ${actor.orgId} and u.status = 'active' group by ura.role_id`)).rows as any[];
  return {
    permissions: perms,
    roles: roles.map((r) => ({ ...r, userCount: Number(counts.find((c) => c.role_id === r.id)?.c ?? 0), permissions: grants.filter((g) => g.roleId === r.id).map((g) => g.permissionKey) })),
  };
}

/** Partner and customer roles are confined by row scope regardless; these permissions must never be granted to them. */
const INTERNAL_ONLY_PREFIXES = ['admin.', 'dashboard.', 'reports.', 'lead.', 'account.', 'opportunity.', 'quotation.', 'partner.', 'proposal.', 'project.', 'finance.', 'invoice.', 'payment.', 'refund.', 'commission.', 'payout.', 'approvals.', 'catalog.', 'survey.', 'inspection.', 'asset.', 'contract.'];

export async function updateRolePermissions(tx: Executor, actor: Actor, roleId: string, permissions: string[], reason: string) {
  requirePerm(actor, 'admin.roles');
  const [role] = await tx.select().from(s.roles).where(and(eq(s.roles.id, roleId), eq(s.roles.orgId, actor.orgId)));
  if (!role) throw notFound('Role');
  if (role.key === 'super_admin') throw ruleViolation('Super Admin always holds every permission and cannot be edited');
  const known = new Set(Object.keys(PERMISSIONS));
  const unknown = permissions.filter((p) => !known.has(p));
  if (unknown.length) throw badRequest(`Unknown permission(s): ${unknown.join(', ')}`);
  if (role.kind !== 'internal') {
    const bad = permissions.filter((p) => INTERNAL_ONLY_PREFIXES.some((x) => p.startsWith(x)));
    if (bad.length) throw ruleViolation(`These permissions cannot be given to ${role.kind} roles: ${bad.join(', ')}`);
  }
  const before = (await tx.select().from(s.rolePermissions).where(eq(s.rolePermissions.roleId, roleId))).map((r) => r.permissionKey);
  await tx.delete(s.rolePermissions).where(eq(s.rolePermissions.roleId, roleId));
  const uniq = [...new Set(permissions)];
  if (uniq.length) await tx.insert(s.rolePermissions).values(uniq.map((p) => ({ roleId, permissionKey: p })));
  await audit(tx, actor, {
    action: 'role.permissions_update', recordType: 'role', recordId: roleId, reason,
    before: { role: role.key, permissions: before }, after: { added: uniq.filter((p) => !before.includes(p)), removed: before.filter((p) => !uniq.includes(p)) },
  });
  return { ok: true, count: uniq.length };
}

export async function createRole(tx: Executor, actor: Actor, input: { key: string; name: string; description?: string | null; copyFrom?: string | null }) {
  requirePerm(actor, 'admin.roles');
  if (!/^[a-z][a-z0-9_]{2,40}$/.test(input.key)) throw badRequest('Role key: lowercase letters, digits and _ (3–40 characters)');
  if (input.key in ROLES) throw conflict('That key is reserved for a system role');
  const [r] = await tx.insert(s.roles).values({ orgId: actor.orgId, key: input.key, name: input.name, description: input.description ?? null, kind: 'internal', isSystem: false, createdBy: actor.userId, updatedBy: actor.userId }).returning();
  if (input.copyFrom) {
    const [src] = await tx.select().from(s.roles).where(and(eq(s.roles.orgId, actor.orgId), eq(s.roles.key, input.copyFrom)));
    if (!src) throw badRequest('Role to copy from not found');
    if (src.kind !== 'internal' || src.key === 'super_admin') throw badRequest('Copy from an internal role other than Super Admin');
    const perms = await tx.select().from(s.rolePermissions).where(eq(s.rolePermissions.roleId, src.id));
    if (perms.length) await tx.insert(s.rolePermissions).values(perms.map((p) => ({ roleId: r.id, permissionKey: p.permissionKey })));
  }
  await audit(tx, actor, { action: 'role.create', recordType: 'role', recordId: r.id, after: { key: r.key, name: r.name, copyFrom: input.copyFrom ?? null } });
  return r;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function listSettings(tx: Executor, actor: Actor) {
  requirePerm(actor, 'admin.settings');
  const out = [];
  for (const key of SETTING_KEYS) {
    const [row] = await tx.select({ updatedAt: s.settings.updatedAt, updatedBy: s.settings.updatedBy }).from(s.settings).where(and(eq(s.settings.orgId, actor.orgId), eq(s.settings.key, key)));
    out.push({ key, ...SETTING_LABELS[key], value: await getSetting(tx, actor.orgId, key), updatedAt: row?.updatedAt ?? null, updatedBy: row?.updatedBy ?? null, isDefault: !row });
  }
  return out;
}

export async function updateSetting(tx: Executor, actor: Actor, key: string, value: unknown, reason: string) {
  requirePerm(actor, key === 'approval_routing' ? 'admin.workflows' : 'admin.settings');
  if (!(SETTING_KEYS as string[]).includes(key)) throw notFound('Setting');
  const parsed = SETTING_SCHEMAS[key as SettingKey].safeParse(value);
  if (!parsed.success) throw new AppError(400, 'validation', 'The setting is not valid', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  await setSetting(tx, actor, key as SettingKey, parsed.data as never, reason);
  return { key, value: parsed.data };
}

export async function settingHistory(tx: Executor, actor: Actor, key: string) {
  requirePerm(actor, 'admin.settings');
  return tx.select().from(s.settingsHistory).where(and(eq(s.settingsHistory.orgId, actor.orgId), eq(s.settingsHistory.key, key))).orderBy(desc(s.settingsHistory.changedAt)).limit(100);
}

// ---------------------------------------------------------------------------
// Picklists
// ---------------------------------------------------------------------------

export async function listPicklists(tx: Executor, actor: Actor) {
  requirePerm(actor, 'admin.settings');
  const rows = await tx.select().from(s.picklistValues).where(eq(s.picklistValues.orgId, actor.orgId)).orderBy(asc(s.picklistValues.list), asc(s.picklistValues.sort), asc(s.picklistValues.label));
  return rows;
}

export async function upsertPicklist(tx: Executor, actor: Actor, input: z.infer<typeof picklistUpsert>) {
  requirePerm(actor, 'admin.settings');
  const [existing] = await tx.select().from(s.picklistValues).where(and(eq(s.picklistValues.orgId, actor.orgId), eq(s.picklistValues.list, input.list), eq(s.picklistValues.value, input.value)));
  // Values are never deleted (records refer to them); they are deactivated instead.
  const [row] = existing
    ? await tx.update(s.picklistValues).set({ label: input.label, sort: input.sort, active: input.active, updatedBy: actor.userId, updatedAt: new Date() }).where(eq(s.picklistValues.id, existing.id)).returning()
    : await tx.insert(s.picklistValues).values({ orgId: actor.orgId, list: input.list, value: input.value, label: input.label, sort: input.sort, active: input.active, createdBy: actor.userId, updatedBy: actor.userId }).returning();
  await audit(tx, actor, { action: existing ? 'picklist.update' : 'picklist.create', recordType: 'picklist', recordId: row.id, before: existing ? { label: existing.label, active: existing.active } : null, after: { list: row.list, value: row.value, label: row.label, active: row.active } });
  return row;
}

// ---------------------------------------------------------------------------
// Workflow rules & notification templates
// ---------------------------------------------------------------------------

export async function listWorkflowRules(tx: Executor, actor: Actor) {
  requirePerm(actor, 'admin.workflows');
  const rules = await tx.select().from(s.workflowRules).where(eq(s.workflowRules.orgId, actor.orgId)).orderBy(asc(s.workflowRules.trigger), asc(s.workflowRules.name));
  const stats = (await tx.execute(sql`select event, count(*) filter (where status = 'processed')::int processed, count(*) filter (where status = 'failed')::int failed, max(created_at) last_at
    from workflow_events where org_id = ${actor.orgId} and created_at > now() - interval '30 days' group by event`)).rows as any[];
  return rules.map((r) => ({ ...r, last30Days: stats.find((x) => x.event === r.trigger) ?? null }));
}

const ACTION_TYPES = new Set(['create_task', 'notify', 'escalate']);
export async function updateWorkflowRule(tx: Executor, actor: Actor, id: string, input: z.infer<typeof workflowRuleUpdate>) {
  requirePerm(actor, 'admin.workflows');
  const [r] = await tx.select().from(s.workflowRules).where(and(eq(s.workflowRules.id, id), eq(s.workflowRules.orgId, actor.orgId)));
  if (!r) throw notFound('Workflow rule');
  if (input.actions) {
    for (const a of input.actions) if (!ACTION_TYPES.has(String(a.type))) throw badRequest(`Unsupported action type "${String(a.type)}"`);
  }
  const { version, ...rest } = input;
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rest)) if (v !== undefined) patch[k] = v;
  const updated = await updateVersioned(tx, s.workflowRules, id, version, patch, actor);
  await audit(tx, actor, { action: 'workflow_rule.update', recordType: 'workflow_rule', recordId: id, before: { enabled: r.enabled, slaHours: r.slaHours, conditions: r.conditions, actions: r.actions }, after: patch });
  return updated;
}

export async function listTemplates(tx: Executor, actor: Actor) {
  requirePerm(actor, 'admin.workflows');
  return tx.select().from(s.notificationTemplates).where(eq(s.notificationTemplates.orgId, actor.orgId)).orderBy(asc(s.notificationTemplates.key), asc(s.notificationTemplates.channel));
}

export async function upsertTemplate(tx: Executor, actor: Actor, input: z.infer<typeof notificationTemplateUpsert>) {
  requirePerm(actor, 'admin.workflows');
  const [existing] = await tx.select().from(s.notificationTemplates).where(and(eq(s.notificationTemplates.orgId, actor.orgId), eq(s.notificationTemplates.key, input.key), eq(s.notificationTemplates.channel, input.channel)));
  const [row] = existing
    ? await tx.update(s.notificationTemplates).set({ subject: input.subject ?? null, body: input.body, active: input.active, updatedBy: actor.userId, updatedAt: new Date(), version: existing.version + 1 }).where(eq(s.notificationTemplates.id, existing.id)).returning()
    : await tx.insert(s.notificationTemplates).values({ orgId: actor.orgId, key: input.key, channel: input.channel, subject: input.subject ?? null, body: input.body, active: input.active, createdBy: actor.userId, updatedBy: actor.userId }).returning();
  await audit(tx, actor, { action: 'notification_template.upsert', recordType: 'notification_template', recordId: row.id, before: existing ? { subject: existing.subject, body: existing.body, active: existing.active } : null, after: { key: row.key, channel: row.channel, subject: row.subject, active: row.active } });
  return row;
}

// ---------------------------------------------------------------------------
// Audit log viewer
// ---------------------------------------------------------------------------

export async function searchAudit(tx: Executor, actor: Actor, q: { userId?: string; recordType?: string; recordId?: string; action?: string; from?: string; to?: string; page?: number }) {
  requirePerm(actor, 'admin.audit');
  const conds: SQL[] = [eq(s.auditLogs.orgId, actor.orgId)];
  if (q.userId) conds.push(eq(s.auditLogs.userId, q.userId));
  if (q.recordType) conds.push(eq(s.auditLogs.recordType, q.recordType));
  if (q.recordId) conds.push(eq(s.auditLogs.recordId, q.recordId));
  if (q.action) conds.push(ilike(s.auditLogs.action, `${escapeLike(q.action)}%`));
  if (q.from) conds.push(gte(s.auditLogs.createdAt, new Date(`${q.from}T00:00:00+05:30`)));
  if (q.to) conds.push(lte(s.auditLogs.createdAt, new Date(`${q.to}T23:59:59.999+05:30`)));
  const page = Math.max(1, q.page ?? 1);
  const rows = await tx.select({ log: s.auditLogs, userName: s.users.name }).from(s.auditLogs).leftJoin(s.users, eq(s.users.id, s.auditLogs.userId))
    .where(and(...conds)).orderBy(desc(s.auditLogs.id)).limit(100).offset((page - 1) * 100);
  return { rows: rows.map((r) => ({ ...r.log, userName: r.userName ?? (r.log.userId ? 'Unknown user' : 'System') })), page };
}

// ---------------------------------------------------------------------------
// Integrations & system health
// ---------------------------------------------------------------------------

/** Integration status is derived from real configuration and the last recorded calls — never assumed. */
export async function integrationStatus(tx: Executor, actor: Actor) {
  requirePerm(actor, 'admin.integrations');
  const i = config.integrations;
  const defs = [
    { key: 'email', label: 'Email (SMTP)', configured: channelConfigured('email'), env: ['SMTP_URL', 'SMTP_FROM'] },
    { key: 'sms', label: 'SMS gateway', configured: channelConfigured('sms'), env: ['SMS_PROVIDER_URL', 'SMS_PROVIDER_TOKEN'] },
    { key: 'whatsapp', label: 'WhatsApp Business API', configured: channelConfigured('whatsapp'), env: ['WHATSAPP_API_URL', 'WHATSAPP_API_TOKEN'] },
    { key: 'payment_gateway', label: 'Payment gateway webhook', configured: !!i.paymentWebhookSecret, env: ['PAYMENT_GATEWAY_WEBHOOK_SECRET'] },
    { key: 'messaging_receipts', label: 'Delivery receipt webhook', configured: !!process.env.MESSAGING_WEBHOOK_SECRET, env: ['MESSAGING_WEBHOOK_SECRET'] },
    { key: 'maps', label: 'Maps / geolocation', configured: false, env: [] as string[], note: 'Not implemented: coordinates are captured from the device; no map provider is connected.' },
    { key: 'accounting', label: 'Accounting export', configured: false, env: [] as string[], note: 'Not implemented: use the finance report CSV exports.' },
  ];
  const out = [];
  for (const d of defs) {
    const [last] = await tx.select().from(s.integrationLogs).where(and(eq(s.integrationLogs.integration, d.key), or(isNull(s.integrationLogs.orgId), eq(s.integrationLogs.orgId, actor.orgId)))).orderBy(desc(s.integrationLogs.createdAt)).limit(1);
    const [lastOk] = await tx.select({ at: s.integrationLogs.createdAt }).from(s.integrationLogs).where(and(eq(s.integrationLogs.integration, d.key), eq(s.integrationLogs.success, true), or(isNull(s.integrationLogs.orgId), eq(s.integrationLogs.orgId, actor.orgId)))).orderBy(desc(s.integrationLogs.createdAt)).limit(1);
    const comms = ['email', 'sms', 'whatsapp'].includes(d.key)
      ? ((await tx.execute(sql`select status, count(*)::int c from communication_logs where org_id = ${actor.orgId} and channel = ${d.key} and created_at > now() - interval '7 days' group by status`)).rows as any[])
      : [];
    out.push({
      ...d,
      status: !d.configured ? 'not_configured' : !last ? 'configured_untested' : last.success ? 'working' : 'failing',
      lastCall: last ? { at: last.createdAt, success: last.success, summary: last.summary, error: last.error } : null,
      lastSuccessAt: lastOk?.at ?? null,
      last7Days: Object.fromEntries(comms.map((c) => [c.status, c.c])),
    });
  }
  return out;
}

export async function systemHealth(tx: Executor, actor: Actor) {
  requirePerm(actor, 'admin.system');
  const t = Date.now();
  await tx.execute(sql`select 1`);
  const dbLatencyMs = Date.now() - t;
  const one = async (q: SQL) => ((await tx.execute(q)).rows[0] as any) ?? {};
  const outbox = await one(sql`select count(*) filter (where status = 'pending')::int pending, count(*) filter (where status = 'failed')::int failed,
    min(created_at) filter (where status = 'pending') oldest_pending from workflow_events where org_id = ${actor.orgId}`);
  const msgs = await one(sql`select count(*) filter (where status in ('queued','retrying'))::int queued, count(*) filter (where status = 'failed')::int failed from communication_logs where org_id = ${actor.orgId}`);
  const sched = await one(sql`select max(created_at) last_run, max(created_at) filter (where not success) last_failure from integration_logs where org_id = ${actor.orgId} and integration = 'scheduler'`);
  const size = await one(sql`select pg_database_size(current_database())::bigint bytes`);
  const docs = await one(sql`select count(*)::int files, coalesce(sum(size_bytes),0)::bigint bytes from documents where org_id = ${actor.orgId}`);
  const migrations = await one(sql`select count(*)::int applied, max(created_at) last from drizzle.__drizzle_migrations`);
  const [org] = await tx.select({ dataMode: s.organizations.dataMode, name: s.organizations.name }).from(s.organizations).where(eq(s.organizations.id, actor.orgId));
  const failedEvents = await tx.select({ id: s.workflowEvents.id, event: s.workflowEvents.event, error: s.workflowEvents.error, attempts: s.workflowEvents.attempts, createdAt: s.workflowEvents.createdAt })
    .from(s.workflowEvents).where(and(eq(s.workflowEvents.orgId, actor.orgId), eq(s.workflowEvents.status, 'failed'))).orderBy(desc(s.workflowEvents.createdAt)).limit(20);
  return {
    database: { up: true, latencyMs: dbLatencyMs, sizeBytes: Number(size.bytes ?? 0), migrationsApplied: Number(migrations.applied ?? 0), lastMigrationAt: migrations.last ? new Date(Number(migrations.last)).toISOString() : null },
    workflow: { pendingEvents: outbox.pending ?? 0, failedEvents: outbox.failed ?? 0, oldestPendingAt: outbox.oldest_pending ?? null, recentFailures: failedEvents },
    messaging: { queued: msgs.queued ?? 0, failed: msgs.failed ?? 0 },
    scheduler: { lastRunAt: sched.last_run ?? null, lastFailureAt: sched.last_failure ?? null, inProcessWorker: config.runWorkerInProcess },
    storage: { files: docs.files ?? 0, bytes: Number(docs.bytes ?? 0), dir: config.isProd ? undefined : config.storageDir },
    environment: { nodeEnv: config.nodeEnv, dataMode: org?.dataMode ?? 'live', organization: org?.name },
    backup: { note: 'Backups run outside the application (see docs/BACKUP.md). This screen cannot confirm that a backup has run.' },
  };
}

/** Re-queue failed workflow events after the cause has been fixed. */
export async function retryFailedEvents(tx: Executor, actor: Actor) {
  requirePerm(actor, 'admin.system');
  const r = await tx.update(s.workflowEvents).set({ status: 'pending', error: null }).where(and(eq(s.workflowEvents.orgId, actor.orgId), eq(s.workflowEvents.status, 'failed'))).returning({ id: s.workflowEvents.id });
  await audit(tx, actor, { action: 'workflow.retry_failed', recordType: 'system', recordId: 'workflow_events', after: { count: r.length } });
  return { requeued: r.length };
}
