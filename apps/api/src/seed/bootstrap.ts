import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq, sql } from 'drizzle-orm';
import { DEFAULT_PICKLISTS, DEFAULT_ROLE_PERMISSIONS, DEFAULT_SETTINGS, PERMISSIONS, ROLES, type RoleKey } from '@aiec/shared';
import { closeDb, getDb, schema as s, type Executor } from '../db';
import { runMigrations } from '../db/migrate';
import { hashPassword, passwordProblems } from '../auth/crypto';
import { DEFAULT_SEQUENCES } from '../lib/numbering';
import { DEFAULT_RULES } from '../workflow/default-rules';

export const DEFAULT_TIERS = [
  { key: 'bronze', name: 'Bronze', rank: 1, minCompletedProjects: 0, minOnTimeBps: 0, minInspectionPassBps: 0, maxComplaintBps: null, description: 'Newly activated partner' },
  { key: 'silver', name: 'Silver', rank: 2, minCompletedProjects: 3, minOnTimeBps: 7000, minInspectionPassBps: 8000, maxComplaintBps: 3000, description: 'Consistent delivery on initial projects' },
  { key: 'gold', name: 'Gold', rank: 3, minCompletedProjects: 10, minOnTimeBps: 8500, minInspectionPassBps: 9000, maxComplaintBps: 2000, description: 'Strong quality and schedule record' },
  { key: 'platinum', name: 'Platinum', rank: 4, minCompletedProjects: 25, minOnTimeBps: 9200, minInspectionPassBps: 9500, maxComplaintBps: 1000, description: 'Top-performing partner' },
  { key: 'suspended', name: 'Suspended', rank: 0, minCompletedProjects: 0, minOnTimeBps: 0, minInspectionPassBps: 0, maxComplaintBps: null, description: 'Not eligible for new work' },
];

const item = (key: string, label: string, guidance?: string, mandatory = true) => ({ key, label, mandatory, guidance: guidance ?? null });

/** Starting checklists. They are internal quality checklists, not statutory certification. */
export const DEFAULT_INSPECTION_TEMPLATES = [
  { name: 'Material receipt inspection', inspectionType: 'material_receipt', items: [
    item('qty', 'Quantities match the dispatch note'), item('damage', 'No transit damage to machine, controller, doors, rails'),
    item('serials', 'Serial numbers recorded for machine and controller'), item('docs', 'Manufacturer documents received', undefined, false) ] },
  { name: 'Rail and structure stage check', inspectionType: 'installation_stage', items: [
    item('plumb', 'Guide rails plumb within the manufacturer tolerance', 'Record measured deviation in the notes'), item('brackets', 'Rail brackets fixed and torqued'),
    item('pit', 'Pit depth, buffers and pit ladder as per drawing'), item('headroom', 'Headroom as per drawing') ] },
  { name: 'Internal quality inspection', inspectionType: 'internal_quality', items: [
    item('doors', 'Landing and car doors operate smoothly; interlocks functional'), item('levelling', 'Floor levelling within tolerance at every stop'),
    item('ard', 'Automatic rescue device operates on power failure', undefined, false), item('alarm', 'Emergency alarm and intercom working'),
    item('wiring', 'Wiring dressed and labelled; earthing continuity checked'), item('noise', 'Ride quality and noise acceptable') ] },
  { name: 'Final inspection (pre-handover)', inspectionType: 'final', items: [
    item('all_internal', 'Internal quality inspection passed and defects closed'), item('safety_devices', 'Safety gear, overspeed governor and limit switches tested'),
    item('load', 'Load test performed and readings recorded'), item('signage', 'Capacity plate and safety signage installed'),
    item('docs', 'Operation manual and drawings ready for handover') ] },
  { name: 'Customer walkthrough', inspectionType: 'customer_walkthrough', items: [
    item('demo', 'Operation demonstrated to customer representative'), item('rescue', 'Emergency rescue procedure explained'),
    item('snags', 'Customer snag list recorded', undefined, false) ] },
];

export interface BootstrapOptions {
  orgName: string;
  adminEmail: string;
  adminName: string;
  adminPassword?: string;
  dataMode?: 'live' | 'sample';
}

/** Insert catalogue data that may be missing (idempotent); returns the role ids by key. */
export async function syncReferenceData(tx: Executor, orgId: string) {
  await tx.insert(s.permissions).values(Object.entries(PERMISSIONS).map(([key, description]) => ({ key, description, module: key.split('.')[0] }))).onConflictDoNothing();
  const roleIds: Record<string, string> = {};
  for (const [key, r] of Object.entries(ROLES)) {
    await tx.insert(s.roles).values({ orgId, key, name: r.label, kind: r.kind, isSystem: true }).onConflictDoNothing();
    const [row] = await tx.select().from(s.roles).where(and(eq(s.roles.orgId, orgId), eq(s.roles.key, key)));
    roleIds[key] = row.id;
    const [{ c }] = await tx.select({ c: sql<number>`count(*)::int` }).from(s.rolePermissions).where(eq(s.rolePermissions.roleId, row.id));
    // Only seed permissions for roles that have none, so administrator changes are never overwritten.
    if (c === 0) {
      const perms = DEFAULT_ROLE_PERMISSIONS[key as RoleKey] ?? [];
      if (perms.length) await tx.insert(s.rolePermissions).values(perms.map((p) => ({ roleId: row.id, permissionKey: p }))).onConflictDoNothing();
    }
  }
  for (const [list, values] of Object.entries(DEFAULT_PICKLISTS)) {
    await tx.insert(s.picklistValues).values(values.map((v, i) => ({ orgId, list, value: v.value, label: v.label, sort: i }))).onConflictDoNothing();
  }
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await tx.insert(s.settings).values({ orgId, key, value: value as any }).onConflictDoNothing();
  }
  for (const r of DEFAULT_RULES) {
    await tx.insert(s.workflowRules).values({ orgId, key: r.key, name: r.name, description: r.description, trigger: r.trigger, conditions: (r.conditions ?? null) as any, actions: r.actions as any, slaHours: r.slaHours ?? null, escalationRole: r.escalationRole ?? null }).onConflictDoNothing();
  }
  const year = new Date().getFullYear();
  for (const [key, prefix] of Object.entries(DEFAULT_SEQUENCES)) {
    await tx.insert(s.numberingSequences).values({ orgId, key, prefix, nextValue: 1, currentYear: year }).onConflictDoNothing();
  }
  const tiers = await tx.select({ key: s.partnerTiers.key }).from(s.partnerTiers).where(eq(s.partnerTiers.orgId, orgId));
  const haveTier = new Set(tiers.map((t) => t.key));
  const missingTiers = DEFAULT_TIERS.filter((t) => !haveTier.has(t.key));
  if (missingTiers.length) await tx.insert(s.partnerTiers).values(missingTiers.map((t) => ({ orgId, ...t })));
  const templates = await tx.select({ t: s.inspectionTemplates.inspectionType }).from(s.inspectionTemplates).where(eq(s.inspectionTemplates.orgId, orgId));
  const haveTpl = new Set(templates.map((t) => t.t));
  const missingTpl = DEFAULT_INSPECTION_TEMPLATES.filter((t) => !haveTpl.has(t.inspectionType));
  if (missingTpl.length) await tx.insert(s.inspectionTemplates).values(missingTpl.map((t) => ({ orgId, ...t, items: t.items as any })));
  return roleIds;
}

/** Create the organisation and its first Super Admin, or bring reference data up to date. */
export async function bootstrap(opts: BootstrapOptions) {
  const db = getDb();
  return db.transaction(async (tx) => {
    let [org] = await tx.select().from(s.organizations).limit(1);
    const created = !org;
    if (!org) [org] = await tx.insert(s.organizations).values({ name: opts.orgName, dataMode: opts.dataMode ?? 'live' }).returning();
    const roleIds = await syncReferenceData(tx, org.id);
    let generatedPassword: string | null = null;
    const [existingAdmin] = await tx.select().from(s.users).where(and(eq(s.users.orgId, org.id), sql`lower(${s.users.email}) = ${opts.adminEmail.toLowerCase()}`));
    if (!existingAdmin) {
      let password = opts.adminPassword;
      if (!password) { password = randomBytes(12).toString('base64url') + '9a'; generatedPassword = password; }
      const problem = passwordProblems(password);
      if (problem) throw new Error(`Admin password: ${problem}`);
      const [u] = await tx.insert(s.users).values({ orgId: org.id, email: opts.adminEmail.toLowerCase(), name: opts.adminName, userType: 'internal', status: 'active', passwordHash: await hashPassword(password), title: 'System Administrator' }).returning();
      await tx.insert(s.userRoleAssignments).values({ userId: u.id, roleId: roleIds.super_admin });
      await tx.insert(s.auditLogs).values({ orgId: org.id, userId: null, action: 'system.bootstrap', recordType: 'organization', recordId: org.id, after: { adminEmail: u.email } as any });
    }
    return { orgId: org.id, created, roleIds, generatedPassword };
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  (async () => {
    await runMigrations();
    const email = process.env.BOOTSTRAP_ADMIN_EMAIL;
    if (!email) throw new Error('Set BOOTSTRAP_ADMIN_EMAIL (and optionally BOOTSTRAP_ADMIN_PASSWORD, BOOTSTRAP_ORG_NAME)');
    const r = await bootstrap({
      orgName: process.env.BOOTSTRAP_ORG_NAME ?? 'All India Elevators Company', adminEmail: email,
      adminName: process.env.BOOTSTRAP_ADMIN_NAME ?? 'System Administrator', adminPassword: process.env.BOOTSTRAP_ADMIN_PASSWORD || undefined,
    });
    console.log(r.created ? 'Organisation created.' : 'Organisation exists; reference data synchronised.');
    if (r.generatedPassword) console.log(`Super Admin ${email} created with one-time password: ${r.generatedPassword}\nChange it after first sign-in.`);
    await closeDb();
  })().catch(async (e) => { console.error(e.message ?? e); await closeDb(); process.exit(1); });
}
