import { and, eq, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import Papa from 'papaparse';
import { findTransition, leadCreate, type LeadCreate } from '@aiec/shared';
import type { z } from 'zod';
import { schema as s, type Executor } from '../db';
import { has, hasAny, requirePerm, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { logActivity } from '../lib/activity';
import { badRequest, forbidden, notFound, ruleViolation } from '../lib/errors';
import { onEditCheck, onTransition } from '../lib/hooks';
import { nextNumber } from '../lib/numbering';
import { getVisible, listRecords } from '../lib/records';
import { getSetting } from '../lib/settings';
import { applyTransition, updateVersioned } from '../lib/transition';
import { addHours, defined, diff, normalizePhone } from '../lib/util';
import { closeTasksFor, emit } from '../workflow/engine';
import type { accountCreate, contactCreate, siteCreate, leadQualify, opportunityUpdate } from '@aiec/shared';
import { hashPassword } from '../auth/crypto';
import { randomBytes } from 'node:crypto';

const OPEN_LEAD = ['new', 'contacted', 'qualified', 'survey_required', 'survey_completed', 'quotation_in_progress', 'quotation_sent', 'negotiation', 'on_hold'];

onEditCheck('lead', (a, row) => has(a, 'lead.update_all') || (has(a, 'lead.update_own') && row.ownerId === a.userId));

async function assertAssignableOwner(tx: Executor, actor: Actor, ownerId: string) {
  const [u] = await tx.select({ id: s.users.id, status: s.users.status, userType: s.users.userType }).from(s.users).where(and(eq(s.users.id, ownerId), eq(s.users.orgId, actor.orgId), isNull(s.users.deletedAt)));
  if (!u || u.status !== 'active' || u.userType !== 'internal') throw badRequest('Lead owner must be an active internal user');
  const [p] = await tx.select({ key: s.rolePermissions.permissionKey }).from(s.rolePermissions)
    .innerJoin(s.userRoleAssignments, eq(s.userRoleAssignments.roleId, s.rolePermissions.roleId))
    .where(and(eq(s.userRoleAssignments.userId, ownerId), inArray(s.rolePermissions.permissionKey, ['lead.read_own', 'lead.read_all']))).limit(1);
  if (!p) throw badRequest('Selected owner cannot own leads (no lead access)');
}

/** Find a likely duplicate: same normalised mobile/email among open leads, or an existing account/contact. */
export async function findDuplicate(tx: Executor, orgId: string, mobile: string, email: string | null | undefined, excludeId?: string) {
  const m = normalizePhone(mobile);
  const conds = [sql`right(regexp_replace(${s.leads.mobile}, '\\D', '', 'g'), 10) = ${m}`];
  if (email) conds.push(sql`lower(${s.leads.email}) = ${email.toLowerCase()}`);
  const [lead] = await tx.select({ id: s.leads.id, number: s.leads.number }).from(s.leads)
    .where(and(eq(s.leads.orgId, orgId), isNull(s.leads.deletedAt), inArray(s.leads.status, OPEN_LEAD), or(...conds), excludeId ? ne(s.leads.id, excludeId) : undefined)).limit(1);
  return lead ?? null;
}

/** Safe account match for conversion: exact normalised phone or email on an account or contact. */
export async function matchAccount(tx: Executor, orgId: string, mobile: string, email?: string | null) {
  const m = normalizePhone(mobile);
  const [byContact] = await tx.select({ accountId: s.contacts.accountId }).from(s.contacts)
    .where(and(eq(s.contacts.orgId, orgId), isNull(s.contacts.deletedAt), or(sql`right(regexp_replace(${s.contacts.mobile}, '\\D', '', 'g'), 10) = ${m}`, email ? sql`lower(${s.contacts.email}) = ${email.toLowerCase()}` : sql`false`))).limit(1);
  if (byContact) return byContact.accountId;
  const [byAcc] = await tx.select({ id: s.accounts.id }).from(s.accounts)
    .where(and(eq(s.accounts.orgId, orgId), isNull(s.accounts.deletedAt), or(sql`right(regexp_replace(${s.accounts.phone}, '\\D', '', 'g'), 10) = ${m}`, email ? sql`lower(${s.accounts.email}) = ${email.toLowerCase()}` : sql`false`))).limit(1);
  return byAcc?.id ?? null;
}

function leadPayload(l: typeof s.leads.$inferSelect, extra: Record<string, unknown> = {}) {
  return { number: l.number, customerName: l.customerName, city: l.city, source: l.source, ownerId: l.ownerId, priority: l.priority, ...extra };
}

export async function createLead(tx: Executor, actor: Actor, input: LeadCreate, opts: { skipEvents?: boolean } = {}) {
  requirePerm(actor, 'lead.create');
  let ownerId = input.ownerId ?? actor.userId;
  if (ownerId !== actor.userId && !has(actor, 'lead.assign')) throw forbidden('You can only create leads assigned to yourself');
  await assertAssignableOwner(tx, actor, ownerId);
  const sla = await getSetting(tx, actor.orgId, 'sla');
  const dup = await findDuplicate(tx, actor.orgId, input.mobile, input.email);
  const number = await nextNumber(tx, actor.orgId, 'lead');
  const [lead] = await tx.insert(s.leads).values({
    orgId: actor.orgId, number, status: 'new', ...defined({ ...input, ownerId: undefined, nextFollowUpAt: undefined, latitude: undefined, longitude: undefined }),
    latitude: input.latitude != null ? String(input.latitude) : null, longitude: input.longitude != null ? String(input.longitude) : null,
    ownerId, nextAction: input.nextAction ?? 'First contact with customer',
    nextFollowUpAt: input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : addHours(new Date(), sla.leadFirstContactHours),
    possibleDuplicateOf: dup?.id ?? null, duplicateReviewStatus: dup ? 'pending' : null, assignedAt: new Date(), lastActivityAt: new Date(),
    createdBy: actor.userId, updatedBy: actor.userId,
  } as any).returning();
  await audit(tx, actor, { action: 'lead.create', recordType: 'lead', recordId: lead.id, after: { number, ownerId, source: lead.source, possibleDuplicateOf: dup?.number ?? null } });
  await logActivity(tx, actor, { recordType: 'lead', recordId: lead.id, type: 'system', subject: `Lead created via ${lead.source}`, body: dup ? `Possible duplicate of ${dup.number}` : null });
  if (!opts.skipEvents) {
    await emit(tx, actor, 'lead.assigned', { recordType: 'lead', recordId: lead.id, payload: leadPayload(lead) });
    if (dup) await emit(tx, actor, 'lead.possible_duplicate', { recordType: 'lead', recordId: lead.id, payload: leadPayload(lead, { duplicateOf: dup.number }) });
  }
  return lead;
}

export async function updateLead(tx: Executor, actor: Actor, id: string, input: Partial<LeadCreate> & { version?: number }) {
  const lead = await getVisible<typeof s.leads.$inferSelect>(tx, actor, 'lead', id, { raw: true });
  if (!(has(actor, 'lead.update_all') || (has(actor, 'lead.update_own') && lead.ownerId === actor.userId))) throw forbidden();
  if (['won', 'lost'].includes(lead.status)) throw ruleViolation('Closed leads cannot be edited');
  const { version, ...rest } = input;
  const values: Record<string, unknown> = defined({ ...rest, ownerId: undefined } as any);
  if ('nextFollowUpAt' in rest) values.nextFollowUpAt = rest.nextFollowUpAt ? new Date(rest.nextFollowUpAt) : null;
  if ('latitude' in rest) values.latitude = rest.latitude != null ? String(rest.latitude) : null;
  if ('longitude' in rest) values.longitude = rest.longitude != null ? String(rest.longitude) : null;
  if ('nextAction' in values && !values.nextAction) throw ruleViolation('Every open lead must have a next action');
  values.lastActivityAt = new Date();
  const updated = await updateVersioned<typeof s.leads.$inferSelect>(tx, s.leads, id, version, values, actor);
  const d = diff(lead, updated);
  if (d.changed.length) await audit(tx, actor, { action: 'lead.update', recordType: 'lead', recordId: id, before: d.before, after: d.after });
  return updated;
}

export async function assignLead(tx: Executor, actor: Actor, id: string, ownerId: string, reason?: string | null, version?: number) {
  requirePerm(actor, 'lead.assign');
  const lead = await getVisible<typeof s.leads.$inferSelect>(tx, actor, 'lead', id, { raw: true });
  if (['won', 'lost'].includes(lead.status)) throw ruleViolation('Closed leads cannot be reassigned');
  if (lead.ownerId === ownerId) return lead;
  await assertAssignableOwner(tx, actor, ownerId);
  const updated = await updateVersioned<typeof s.leads.$inferSelect>(tx, s.leads, id, version, { ownerId, assignedAt: new Date() }, actor);
  if (lead.opportunityId) await tx.update(s.opportunities).set({ ownerId, updatedAt: new Date() }).where(eq(s.opportunities.id, lead.opportunityId));
  await closeTasksFor(tx, actor, 'lead', id, `lead_assigned:${id}`);
  await audit(tx, actor, { action: 'lead.assign', recordType: 'lead', recordId: id, before: { ownerId: lead.ownerId }, after: { ownerId }, reason });
  await logActivity(tx, actor, { recordType: 'lead', recordId: id, type: 'assignment', subject: 'Lead reassigned', body: reason ?? null, meta: { from: lead.ownerId, to: ownerId } });
  await emit(tx, actor, 'lead.assigned', { recordType: 'lead', recordId: id, payload: leadPayload(updated) });
  return updated;
}

export async function resolveDuplicate(tx: Executor, actor: Actor, id: string, decision: 'not_duplicate' | 'merged', note?: string) {
  requirePerm(actor, 'lead.assign');
  const lead = await getVisible<typeof s.leads.$inferSelect>(tx, actor, 'lead', id, { raw: true });
  if (lead.duplicateReviewStatus !== 'pending') throw ruleViolation('This lead has no pending duplicate review');
  await tx.update(s.leads).set({ duplicateReviewStatus: decision, updatedAt: new Date(), updatedBy: actor.userId }).where(eq(s.leads.id, id));
  if (decision === 'merged') {
    await applyTransition(tx, actor, 'lead', lead, 'mark_lost', { reason: `Duplicate of existing lead${note ? `: ${note}` : ''}`, authorized: true, extra: { lostReason: 'Duplicate enquiry', closedAt: new Date() } });
  }
  await closeTasksFor(tx, actor, 'lead', id, `lead_duplicate:${id}`);
  await audit(tx, actor, { action: 'lead.duplicate_review', recordType: 'lead', recordId: id, after: { decision }, reason: note });
}

/** Qualify a lead: convert into account (matched safely or created), contact, site and opportunity. */
export async function qualifyLead(tx: Executor, actor: Actor, id: string, input: z.infer<typeof leadQualify>) {
  const lead = await getVisible<typeof s.leads.$inferSelect>(tx, actor, 'lead', id, { raw: true });
  if (!(has(actor, 'lead.update_all') || (has(actor, 'lead.update_own') && lead.ownerId === actor.userId))) throw forbidden();
  const t = findTransition('lead', 'qualify')!;
  if (!t.from.includes(lead.status)) throw ruleViolation(`A ${lead.status} lead cannot be qualified`);
  if (!lead.siteAddress?.trim()) throw ruleViolation('Add the site address before qualifying the lead');
  if (lead.duplicateReviewStatus === 'pending') throw ruleViolation('Resolve the possible-duplicate review before qualifying');
  const created = await convertLead(tx, actor, lead, input);
  const updated = await applyTransition(tx, actor, 'lead', { ...lead, version: input.version ?? lead.version }, 'qualify', { authorized: true });
  return { lead: updated, ...created };
}

async function convertLead(tx: Executor, actor: Actor, lead: typeof s.leads.$inferSelect, input: { accountId?: string | null; accountName?: string | null; contactDesignation?: string | null }) {
  let accountId = input.accountId ?? null;
  let matched = false;
  if (accountId) {
    await getVisible(tx, actor, 'account', accountId, { raw: true });
    matched = true;
  } else {
    accountId = await matchAccount(tx, actor.orgId, lead.mobile, lead.email);
    matched = !!accountId;
  }
  if (!accountId) {
    const number = await nextNumber(tx, actor.orgId, 'account');
    const [acc] = await tx.insert(s.accounts).values({
      orgId: actor.orgId, number, name: input.accountName || lead.buildingName || lead.customerName, category: lead.customerType,
      phone: lead.mobile, email: lead.email, billingAddress: lead.siteAddress, city: lead.city, state: lead.state, pincode: lead.pincode,
      ownerId: lead.ownerId, createdBy: actor.userId, updatedBy: actor.userId,
    }).returning();
    accountId = acc.id;
    await audit(tx, actor, { action: 'account.create', recordType: 'account', recordId: acc.id, after: { number, fromLead: lead.number } });
  }
  // contact: reuse if the same mobile exists on this account
  const m = normalizePhone(lead.mobile);
  let [contact] = await tx.select().from(s.contacts).where(and(eq(s.contacts.accountId, accountId), isNull(s.contacts.deletedAt), sql`right(regexp_replace(${s.contacts.mobile}, '\\D', '', 'g'), 10) = ${m}`)).limit(1);
  if (!contact) {
    const [{ c }] = await tx.select({ c: sql<number>`count(*)::int` }).from(s.contacts).where(eq(s.contacts.accountId, accountId));
    [contact] = await tx.insert(s.contacts).values({ orgId: actor.orgId, accountId, name: lead.customerName, mobile: lead.mobile, email: lead.email, designation: input.contactDesignation ?? null, isPrimary: c === 0, createdBy: actor.userId, updatedBy: actor.userId }).returning();
  }
  const [site] = await tx.insert(s.sites).values({
    orgId: actor.orgId, accountId, name: lead.buildingName || `${lead.customerName} site`, address: lead.siteAddress!, city: lead.city, state: lead.state,
    pincode: lead.pincode, latitude: lead.latitude, longitude: lead.longitude, floors: lead.floors, createdBy: actor.userId, updatedBy: actor.userId,
  }).returning();
  const oppNumber = await nextNumber(tx, actor.orgId, 'opportunity');
  const [opp] = await tx.insert(s.opportunities).values({
    orgId: actor.orgId, number: oppNumber, name: `${lead.buildingName || lead.customerName} – ${lead.liftsRequired ?? 1} lift(s)`, accountId, leadId: lead.id, siteId: site.id,
    ownerId: lead.ownerId, stage: 'qualification', amount: lead.estimatedBudget, expectedCloseDate: lead.expectedPurchaseDate, elevatorCategory: lead.elevatorCategory,
    liftsRequired: lead.liftsRequired, createdBy: actor.userId, updatedBy: actor.userId,
  }).returning();
  await tx.update(s.leads).set({ accountId, contactId: contact.id, siteId: site.id, opportunityId: opp.id, qualifiedAt: new Date(), lastActivityAt: new Date() }).where(eq(s.leads.id, lead.id));
  await audit(tx, actor, { action: 'lead.convert', recordType: 'lead', recordId: lead.id, after: { accountId, matchedExistingAccount: matched, contactId: contact.id, siteId: site.id, opportunity: oppNumber } });
  await logActivity(tx, actor, { recordType: 'lead', recordId: lead.id, type: 'system', subject: `Converted: ${matched ? 'linked to existing' : 'new'} account, opportunity ${oppNumber}` });
  await emit(tx, actor, 'lead.qualified', { recordType: 'lead', recordId: lead.id, payload: leadPayload(lead, { opportunityId: opp.id, opportunityNumber: oppNumber }) });
  const [account] = await tx.select().from(s.accounts).where(eq(s.accounts.id, accountId));
  return { account, contact, site, opportunity: opp, matchedExistingAccount: matched };
}

// Generic transition hooks for leads
onTransition('lead', 'qualify', { guard: async () => { throw ruleViolation('Use the Qualify & Convert action so the account, site and opportunity are created'); } });
onTransition('lead', 'mark_contacted', { extra: (row) => ({ firstContactedAt: row.firstContactedAt ?? new Date(), lastActivityAt: new Date() }) });
onTransition('lead', 'mark_lost', {
  extra: (_row, body) => ({ lostReason: body.reason, closedAt: new Date() }),
  after: async (tx, actor, row, body) => {
    if (row.opportunityId) await tx.update(s.opportunities).set({ stage: 'closed_lost', lostReason: body.reason, closedAt: new Date(), updatedAt: new Date() }).where(eq(s.opportunities.id, row.opportunityId));
    await closeTasksFor(tx, actor, 'lead', row.id);
  },
});
onTransition('lead', 'hold', { extra: (_row, body) => ({ holdReason: body.reason }) });
onTransition('lead', 'resume', { extra: () => ({ holdReason: null, lastActivityAt: new Date() }) });

/** Move a lead along the pipeline as a side-effect of other workflows (system transitions; no-op if not applicable). */
export async function advanceLead(tx: Executor, actor: Actor, leadId: string | null | undefined, action: string, extra?: Record<string, unknown>) {
  if (!leadId) return;
  const [lead] = await tx.select().from(s.leads).where(eq(s.leads.id, leadId));
  if (!lead) return;
  const t = findTransition('lead', action);
  if (!t || !t.from.includes(lead.status)) return;
  await applyTransition(tx, actor, 'lead', lead, action, { system: true, authorized: true, extra });
}

export async function setOpportunityStage(tx: Executor, opportunityId: string, stage: string, extra: Record<string, unknown> = {}) {
  await tx.update(s.opportunities).set({ stage, ...extra, updatedAt: new Date() }).where(eq(s.opportunities.id, opportunityId));
}

// ---------------------------------------------------------------------------
// Import / export
// ---------------------------------------------------------------------------

const IMPORT_COLUMNS: Record<string, keyof LeadCreate | 'owner_email'> = {
  customer_name: 'customerName', mobile: 'mobile', alt_mobile: 'altMobile', email: 'email', customer_type: 'customerType', building_name: 'buildingName',
  site_address: 'siteAddress', city: 'city', state: 'state', pincode: 'pincode', source: 'source', elevator_category: 'elevatorCategory', floors: 'floors',
  lifts_required: 'liftsRequired', estimated_budget_inr: 'estimatedBudget', expected_purchase_date: 'expectedPurchaseDate', requirements: 'requirements',
  priority: 'priority', owner_email: 'owner_email', notes: 'notes',
};

export async function importLeads(tx: Executor, actor: Actor, csv: string, dryRun: boolean) {
  requirePerm(actor, 'lead.import');
  const parsed = Papa.parse<Record<string, string>>(csv.replace(/^﻿/, ''), { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, '_') });
  if (parsed.errors.length) throw badRequest('Could not parse CSV', parsed.errors.slice(0, 5));
  if (parsed.data.length > 2000) throw badRequest('Import at most 2000 rows at a time');
  const lists = await tx.select().from(s.picklistValues).where(and(eq(s.picklistValues.orgId, actor.orgId), inArray(s.picklistValues.list, ['lead_source', 'customer_category'])));
  const sources = new Set(lists.filter((l) => l.list === 'lead_source').map((l) => l.value));
  const categories = new Set(lists.filter((l) => l.list === 'customer_category').map((l) => l.value));
  const users = await tx.select({ id: s.users.id, email: s.users.email }).from(s.users).where(eq(s.users.orgId, actor.orgId));
  const byEmail = new Map(users.map((u) => [u.email.toLowerCase(), u.id]));
  const seenMobiles = new Map<string, number>();
  const report: { row: number; ok: boolean; errors: string[]; warnings: string[]; number?: string }[] = [];
  const valid: { row: number; input: LeadCreate }[] = [];
  parsed.data.forEach((raw, idx) => {
    const row = idx + 2; // header is row 1
    const obj: Record<string, unknown> = {};
    for (const [col, field] of Object.entries(IMPORT_COLUMNS)) if (raw[col] !== undefined) obj[field] = raw[col];
    const errors: string[] = [];
    const warnings: string[] = [];
    if (obj.owner_email) {
      const oid = byEmail.get(String(obj.owner_email).toLowerCase());
      if (!oid) errors.push(`Unknown owner_email ${obj.owner_email}`); else obj.ownerId = oid;
    }
    delete obj.owner_email;
    if (obj.estimatedBudget) obj.estimatedBudget = Math.round(Number(String(obj.estimatedBudget).replace(/[,₹\s]/g, '')) * 100);
    if (!obj.priority) delete obj.priority;
    const res = leadCreate.safeParse(obj);
    if (!res.success) errors.push(...res.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
    else {
      if (!sources.has(res.data.source)) errors.push(`source "${res.data.source}" is not a configured lead source`);
      if (!categories.has(res.data.customerType)) errors.push(`customer_type "${res.data.customerType}" is not a configured category`);
      const m = normalizePhone(res.data.mobile);
      if (seenMobiles.has(m)) warnings.push(`Same mobile as row ${seenMobiles.get(m)} in this file`);
      seenMobiles.set(m, row);
    }
    report.push({ row, ok: errors.length === 0, errors, warnings });
    if (!errors.length && res.success) valid.push({ row, input: res.data });
  });
  for (const v of valid) {
    const dup = await findDuplicate(tx, actor.orgId, v.input.mobile, v.input.email);
    if (dup) report.find((r) => r.row === v.row)!.warnings.push(`Possible duplicate of ${dup.number} (will be flagged for review)`);
  }
  const invalid = report.filter((r) => !r.ok).length;
  if (dryRun || invalid) return { dryRun: true, imported: 0, total: report.length, invalid, report };
  for (const v of valid) {
    const lead = await createLead(tx, actor, v.input);
    report.find((r) => r.row === v.row)!.number = lead.number;
  }
  await audit(tx, actor, { action: 'lead.import', recordType: 'lead', after: { imported: valid.length } });
  return { dryRun: false, imported: valid.length, total: report.length, invalid: 0, report };
}

export async function exportLeadsCsv(tx: Executor, actor: Actor, query: Parameters<typeof listRecords>[3]) {
  requirePerm(actor, 'lead.export');
  const all: any[] = [];
  for (let page = 1; page <= 50; page++) {
    const res = await listRecords(tx, actor, 'lead', { ...query, page, pageSize: 200 });
    all.push(...res.rows.map((r) => ({ ...r, ownerName: res.refs.user?.[r.ownerId] ?? '' })));
    if (res.rows.length < 200) break;
  }
  await audit(tx, actor, { action: 'lead.export', recordType: 'lead', after: { rows: all.length } });
  return Papa.unparse(all.map((l) => ({
    number: l.number, status: l.status, customer_name: l.customerName, mobile: l.mobile, email: l.email ?? '', customer_type: l.customerType, source: l.source,
    city: l.city ?? '', state: l.state ?? '', owner: l.ownerName, priority: l.priority, elevator_category: l.elevatorCategory ?? '', lifts_required: l.liftsRequired ?? '',
    estimated_budget_inr: l.estimatedBudget != null ? (l.estimatedBudget / 100).toFixed(2) : '', next_follow_up_at: l.nextFollowUpAt ? new Date(l.nextFollowUpAt).toISOString() : '',
    lost_reason: l.lostReason ?? '', created_at: new Date(l.createdAt).toISOString(),
  })));
}

// ---------------------------------------------------------------------------
// Accounts, contacts, sites, opportunities
// ---------------------------------------------------------------------------

export async function createAccount(tx: Executor, actor: Actor, input: z.infer<typeof accountCreate>) {
  requirePerm(actor, 'account.create');
  if (input.phone || input.email) {
    const existing = await matchAccount(tx, actor.orgId, input.phone ?? '0000000000', input.email);
    if (existing) throw ruleViolation('An account with this phone or email already exists', { accountId: existing });
  }
  const number = await nextNumber(tx, actor.orgId, 'account');
  const [acc] = await tx.insert(s.accounts).values({ orgId: actor.orgId, number, ...defined(input as any), ownerId: input.ownerId ?? actor.userId, createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  await audit(tx, actor, { action: 'account.create', recordType: 'account', recordId: acc.id, after: { number, name: acc.name } });
  return acc;
}

export async function updateAccount(tx: Executor, actor: Actor, id: string, input: Partial<z.infer<typeof accountCreate>> & { version?: number }) {
  requirePerm(actor, 'account.update');
  const acc = await getVisible(tx, actor, 'account', id, { raw: true });
  if (actor.kind !== 'internal') throw forbidden();
  const { version, ...rest } = input;
  const updated = await updateVersioned(tx, s.accounts, id, version, defined(rest as any), actor);
  const d = diff(acc, updated);
  if (d.changed.length) await audit(tx, actor, { action: 'account.update', recordType: 'account', recordId: id, before: d.before, after: d.after });
  return updated;
}

export async function createContact(tx: Executor, actor: Actor, input: z.infer<typeof contactCreate>) {
  requirePerm(actor, 'account.update', 'account.create');
  await getVisible(tx, actor, 'account', input.accountId, { raw: true });
  if (actor.kind !== 'internal') throw forbidden();
  const [c] = await tx.insert(s.contacts).values({ orgId: actor.orgId, ...defined(input as any), createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  await audit(tx, actor, { action: 'contact.create', recordType: 'account', recordId: input.accountId, after: { contactId: c.id, name: c.name } });
  return c;
}

export async function createSite(tx: Executor, actor: Actor, input: z.infer<typeof siteCreate>) {
  requirePerm(actor, 'account.update', 'account.create');
  await getVisible(tx, actor, 'account', input.accountId, { raw: true });
  if (actor.kind !== 'internal') throw forbidden();
  const [site] = await tx.insert(s.sites).values({
    orgId: actor.orgId, ...defined({ ...input, latitude: undefined, longitude: undefined } as any),
    latitude: input.latitude != null ? String(input.latitude) : null, longitude: input.longitude != null ? String(input.longitude) : null, createdBy: actor.userId, updatedBy: actor.userId,
  } as any).returning();
  await audit(tx, actor, { action: 'site.create', recordType: 'account', recordId: input.accountId, after: { siteId: site.id, name: site.name } });
  return site;
}

export async function updateOpportunity(tx: Executor, actor: Actor, id: string, input: z.infer<typeof opportunityUpdate>) {
  requirePerm(actor, 'opportunity.update');
  const opp = await getVisible(tx, actor, 'opportunity', id, { raw: true });
  if (!has(actor, 'opportunity.read_all') && opp.ownerId !== actor.userId) throw forbidden();
  const { version, ...rest } = input;
  const updated = await updateVersioned(tx, s.opportunities, id, version, defined(rest as any), actor);
  const d = diff(opp, updated);
  if (d.changed.length) await audit(tx, actor, { action: 'opportunity.update', recordType: 'opportunity', recordId: id, before: d.before, after: d.after });
  return updated;
}

/** Give a customer contact a portal login (OTP sign-in; no password is generated or shown). */
export async function createPortalUser(tx: Executor, actor: Actor, contactId: string, email: string, phone?: string | null) {
  requirePerm(actor, 'admin.users', 'account.update');
  const [contact] = await tx.select().from(s.contacts).where(and(eq(s.contacts.id, contactId), eq(s.contacts.orgId, actor.orgId)));
  if (!contact) throw notFound('Contact');
  await getVisible(tx, actor, 'account', contact.accountId, { raw: true });
  if (contact.userId) throw ruleViolation('This contact already has portal access');
  const [role] = await tx.select().from(s.roles).where(and(eq(s.roles.orgId, actor.orgId), eq(s.roles.key, 'customer')));
  const [u] = await tx.insert(s.users).values({
    orgId: actor.orgId, email, phone: phone ?? contact.mobile, name: contact.name, userType: 'customer', status: 'active',
    passwordHash: await hashPassword(randomBytes(24).toString('base64url')), createdBy: actor.userId, updatedBy: actor.userId,
  }).returning();
  await tx.insert(s.userRoleAssignments).values({ userId: u.id, roleId: role.id, assignedBy: actor.userId });
  await tx.update(s.contacts).set({ userId: u.id, updatedAt: new Date() }).where(eq(s.contacts.id, contactId));
  await audit(tx, actor, { action: 'user.create_portal', recordType: 'user', recordId: u.id, after: { contactId, accountId: contact.accountId, email } });
  return { userId: u.id, signIn: 'The customer signs in with a one-time code sent to their email/phone.' };
}

export { hasAny, notInArray };
