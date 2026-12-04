import { and, asc, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { randomBytes } from 'node:crypto';
import type { capabilityInput, partnerAgreementCreate, partnerCreate, partnerDocumentCreate, partnerUserCreate, serviceAreaInput } from '@aiec/shared';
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
import { defined, diff, isoDate } from '../lib/util';
import { emit } from '../workflow/engine';
import { hashPassword } from '../auth/crypto';

type Partner = typeof s.partners.$inferSelect;

const PARTNER_SELF_FIELDS = new Set(['registeredAddress', 'city', 'state', 'pincode', 'contactPerson', 'phone', 'email', 'authorizedRepresentatives', 'elevatorCategories',
  'installationCapacityPerMonth', 'maintenanceCapacityUnits', 'experienceYears', 'experienceSummary', 'insuranceInfo', 'bankAccountName', 'bankAccountNumber', 'bankIfsc']);

function isOwnPartnerAdmin(actor: Actor, partnerId: string) {
  return actor.kind === 'partner' && actor.partnerRole === 'admin' && actor.partnerIds.includes(partnerId) && has(actor, 'partner_portal.profile');
}

onEditCheck('partner', (a, row) => a.kind === 'internal' || isOwnPartnerAdmin(a, row.id));

export async function createPartner(tx: Executor, actor: Actor, input: z.infer<typeof partnerCreate>) {
  requirePerm(actor, 'partner.onboard');
  const number = await nextNumber(tx, actor.orgId, 'partner');
  const [p] = await tx.insert(s.partners).values({ orgId: actor.orgId, number, status: 'application_submitted', ...defined(input as any), createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  await tx.insert(s.partnerVerifications).values({ partnerId: p.id, fromStatus: null, toStatus: 'application_submitted', decision: 'application_submitted', comment: 'Application recorded', decidedBy: actor.userId });
  await audit(tx, actor, { action: 'partner.create', recordType: 'partner', recordId: p.id, after: { number, companyName: p.companyName } });
  await emit(tx, actor, 'partner.applied', { recordType: 'partner', recordId: p.id, payload: { number, companyName: p.companyName } });
  return p;
}

export async function updatePartner(tx: Executor, actor: Actor, id: string, input: Partial<z.infer<typeof partnerCreate>> & { version?: number }) {
  const p = await getVisible<Partner>(tx, actor, 'partner', id, { raw: true });
  const { version, ...rest } = input;
  let values = defined(rest as any) as Record<string, unknown>;
  if (actor.kind === 'partner') {
    if (!isOwnPartnerAdmin(actor, id)) throw forbidden();
    values = Object.fromEntries(Object.entries(values).filter(([k]) => PARTNER_SELF_FIELDS.has(k)));
  } else requirePerm(actor, 'partner.onboard');
  if (('bankAccountNumber' in values || 'bankIfsc' in values) && actor.kind === 'internal' && !has(actor, 'partner.view_bank')) throw forbidden('Bank details are restricted');
  const updated = await updateVersioned<Partner>(tx, s.partners, id, version, values, actor);
  const d = diff(p, updated);
  for (const k of ['bankAccountNumber', 'pan']) if (k in d.after) { d.after[k] = '***changed***'; d.before[k] = '***'; }
  if (d.changed.length) await audit(tx, actor, { action: 'partner.update', recordType: 'partner', recordId: id, before: d.before, after: d.after });
  return updated;
}

export async function createPartnerUser(tx: Executor, actor: Actor, partnerId: string, input: z.infer<typeof partnerUserCreate>) {
  if (actor.kind === 'partner') {
    if (!(actor.partnerIds.includes(partnerId) && actor.partnerRole === 'admin' && has(actor, 'partner_portal.users'))) throw forbidden();
  } else requirePerm(actor, 'partner.onboard', 'admin.users');
  await getVisible(tx, actor, 'partner', partnerId, { raw: true });
  const roleKey = input.partnerRole === 'admin' ? 'partner_admin' : 'partner_technician';
  const [role] = await tx.select().from(s.roles).where(and(eq(s.roles.orgId, actor.orgId), eq(s.roles.key, roleKey)));
  const [u] = await tx.insert(s.users).values({
    orgId: actor.orgId, email: input.email, phone: input.phone ?? null, name: input.name, userType: 'partner', status: 'active',
    passwordHash: await hashPassword(randomBytes(24).toString('base64url')), createdBy: actor.userId, updatedBy: actor.userId,
  }).returning();
  await tx.insert(s.userRoleAssignments).values({ userId: u.id, roleId: role.id, assignedBy: actor.userId });
  await tx.insert(s.partnerUserAssignments).values({ userId: u.id, partnerId, partnerRole: input.partnerRole });
  await audit(tx, actor, { action: 'partner.user_create', recordType: 'partner', recordId: partnerId, after: { userId: u.id, email: u.email, partnerRole: input.partnerRole } });
  return { id: u.id, email: u.email, signIn: 'User signs in with a one-time code (OTP) and can then set a password via reset.' };
}

export async function listPartnerUsers(tx: Executor, actor: Actor, partnerId: string) {
  await getVisible(tx, actor, 'partner', partnerId, { raw: true });
  return tx.select({ id: s.users.id, name: s.users.name, email: s.users.email, phone: s.users.phone, status: s.users.status, partnerRole: s.partnerUserAssignments.partnerRole, active: s.partnerUserAssignments.active })
    .from(s.partnerUserAssignments).innerJoin(s.users, eq(s.users.id, s.partnerUserAssignments.userId)).where(eq(s.partnerUserAssignments.partnerId, partnerId)).orderBy(asc(s.users.name));
}

// ---------------------------------------------------------------------------
// Documents & verification
// ---------------------------------------------------------------------------

export async function addPartnerDocument(tx: Executor, actor: Actor, partnerId: string, input: z.infer<typeof partnerDocumentCreate>) {
  await getVisible(tx, actor, 'partner', partnerId, { raw: true });
  if (actor.kind === 'partner' ? !isOwnPartnerAdmin(actor, partnerId) : !has(actor, 'partner.onboard')) throw forbidden();
  if (input.documentId) {
    const [d] = await tx.select().from(s.documents).where(eq(s.documents.id, input.documentId));
    if (!d || d.recordType !== 'partner' || d.recordId !== partnerId) throw badRequest('Uploaded file must be attached to this partner');
  }
  if (input.expiresOn && input.expiresOn < isoDate()) throw ruleViolation('This document has already expired; upload the current one');
  const [row] = await tx.insert(s.partnerDocuments).values({ partnerId, ...defined(input as any), status: 'pending', createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  await audit(tx, actor, { action: 'partner.document_add', recordType: 'partner', recordId: partnerId, after: { partnerDocumentId: row.id, docType: row.docType, expiresOn: row.expiresOn } });
  return row;
}

/** Only an authorised reviewer verifies a document; an upload alone never establishes a licence. */
export async function reviewPartnerDocument(tx: Executor, actor: Actor, partnerDocumentId: string, decision: 'verified' | 'rejected', remarks: string | null | undefined, version?: number) {
  requirePerm(actor, 'partner.verify');
  const [pd] = await tx.select().from(s.partnerDocuments).where(eq(s.partnerDocuments.id, partnerDocumentId));
  if (!pd) throw notFound('Partner document');
  await getVisible(tx, actor, 'partner', pd.partnerId, { raw: true });
  if (decision === 'verified') {
    if (!pd.documentId) throw ruleViolation('A file must be uploaded before the document can be verified');
    if (pd.expiresOn && pd.expiresOn < isoDate()) throw ruleViolation('Expired documents cannot be verified');
  }
  if (decision === 'rejected' && !remarks?.trim()) throw ruleViolation('Remarks are required when rejecting a document');
  const updated = await updateVersioned(tx, s.partnerDocuments, pd.id, version, { status: decision, verifiedBy: actor.userId, verifiedAt: new Date(), remarks: remarks ?? null }, actor);
  await audit(tx, actor, { action: `partner.document_${decision}`, recordType: 'partner', recordId: pd.partnerId, before: { status: pd.status }, after: { partnerDocumentId: pd.id, docType: pd.docType, status: decision }, reason: remarks });
  return updated;
}

export async function setServiceAreas(tx: Executor, actor: Actor, partnerId: string, areas: z.infer<typeof serviceAreaInput>[]) {
  await getVisible(tx, actor, 'partner', partnerId, { raw: true });
  if (actor.kind === 'partner' ? !isOwnPartnerAdmin(actor, partnerId) : !has(actor, 'partner.onboard')) throw forbidden();
  const before = await tx.select().from(s.partnerServiceAreas).where(eq(s.partnerServiceAreas.partnerId, partnerId));
  await tx.delete(s.partnerServiceAreas).where(eq(s.partnerServiceAreas.partnerId, partnerId));
  if (areas.length) await tx.insert(s.partnerServiceAreas).values(areas.map((a) => ({ partnerId, state: a.state, city: a.city ?? null, pincodePrefix: a.pincodePrefix ?? null })));
  await audit(tx, actor, { action: 'partner.service_areas', recordType: 'partner', recordId: partnerId, before: before.map((b) => `${b.state}/${b.city ?? '*'}`), after: areas.map((a) => `${a.state}/${a.city ?? '*'}`) });
}

export async function setCapabilities(tx: Executor, actor: Actor, partnerId: string, caps: z.infer<typeof capabilityInput>[]) {
  await getVisible(tx, actor, 'partner', partnerId, { raw: true });
  if (actor.kind === 'partner' ? !isOwnPartnerAdmin(actor, partnerId) : !has(actor, 'partner.onboard')) throw forbidden();
  await tx.delete(s.partnerCapabilities).where(eq(s.partnerCapabilities.partnerId, partnerId));
  if (caps.length) await tx.insert(s.partnerCapabilities).values(caps.map((c) => ({ partnerId, ...c, maxFloors: c.maxFloors ?? null, maxCapacityKg: c.maxCapacityKg ?? null })));
  await audit(tx, actor, { action: 'partner.capabilities', recordType: 'partner', recordId: partnerId, after: caps });
}

/** Document completeness against configured required types (verified and not expired). */
export async function documentStatus(tx: Executor, orgId: string, partnerId: string) {
  const cfg = await getSetting(tx, orgId, 'partner_eligibility');
  const docs = await tx.select().from(s.partnerDocuments).where(eq(s.partnerDocuments.partnerId, partnerId));
  const today = isoDate();
  const valid = new Set(docs.filter((d) => d.status === 'verified' && (!d.expiresOn || d.expiresOn >= today)).map((d) => d.docType));
  const missing = cfg.requiredDocTypes.filter((t) => !valid.has(t));
  const expired = docs.filter((d) => d.expiresOn && d.expiresOn < today).map((d) => d.docType);
  return { required: cfg.requiredDocTypes, valid: [...valid], missing, expired, completeness: cfg.requiredDocTypes.length ? (cfg.requiredDocTypes.length - missing.length) / cfg.requiredDocTypes.length : 1 };
}

export interface EligibilityQuery { elevatorCategory?: string | null; state?: string | null; city?: string | null; requireMaintenance?: boolean }

/** Whether a partner may receive restricted work (assignments, invitations, selection). */
export async function checkEligibility(tx: Executor, orgId: string, partnerId: string, q: EligibilityQuery = {}) {
  const reasons: string[] = [];
  const [p] = await tx.select().from(s.partners).where(and(eq(s.partners.id, partnerId), eq(s.partners.orgId, orgId), isNull(s.partners.deletedAt)));
  if (!p) return { eligible: false, reasons: ['Partner not found'] };
  if (p.status !== 'active') reasons.push(`Partner status is ${p.status.replace(/_/g, ' ')} (must be active)`);
  const docs = await documentStatus(tx, orgId, partnerId);
  if (docs.missing.length) reasons.push(`Missing or unverified documents: ${docs.missing.join(', ')}`);
  const cfg = await getSetting(tx, orgId, 'partner_eligibility');
  if (cfg.requireServiceArea && (q.state || q.city)) {
    const areas = await tx.select().from(s.partnerServiceAreas).where(eq(s.partnerServiceAreas.partnerId, partnerId));
    const norm = (x?: string | null) => (x ?? '').trim().toLowerCase();
    const covered = areas.some((a) => norm(a.state) === norm(q.state) && (!a.city || norm(a.city) === norm(q.city)));
    if (!covered) reasons.push(`Does not serve ${[q.city, q.state].filter(Boolean).join(', ')}`);
  }
  if (cfg.requireCapability && q.elevatorCategory) {
    const caps = await tx.select().from(s.partnerCapabilities).where(eq(s.partnerCapabilities.partnerId, partnerId));
    const cap = caps.find((c) => c.elevatorCategory === q.elevatorCategory);
    if (!cap) reasons.push(`No verified capability for ${q.elevatorCategory} elevators`);
    else if (q.requireMaintenance && !cap.canMaintain) reasons.push('Not approved for maintenance work');
  }
  return { eligible: reasons.length === 0, reasons, partner: p };
}

async function recordVerification(tx: Executor, actor: Actor, partnerId: string, from: string, to: string, decision: string, comment?: string | null) {
  await tx.insert(s.partnerVerifications).values({ partnerId, fromStatus: from, toStatus: to, decision, comment: comment ?? null, decidedBy: actor.userId });
}

for (const action of ['start_review', 'send_for_verification', 'request_info', 'resubmit', 'reject', 'suspend']) {
  onTransition('partner', action, {
    guard: action === 'send_for_verification'
      ? async (tx, actor, row) => {
        const docs = await tx.select({ c: count() }).from(s.partnerDocuments).where(and(eq(s.partnerDocuments.partnerId, row.id), sql`${s.partnerDocuments.documentId} is not null`));
        if (Number(docs[0].c) === 0) throw ruleViolation('Upload the partner’s registration and licence documents first');
      }
      : action === 'resubmit' ? async (_tx, actor, row) => { if (actor.kind === 'partner' && !isOwnPartnerAdmin(actor, row.id)) throw forbidden(); } : undefined,
    extra: action === 'suspend' ? (_r, b) => ({ suspendedReason: b.reason }) : undefined,
    after: async (tx, actor, row, body, updated) => recordVerification(tx, actor, row.id, row.status, updated.status, action, body.reason ?? body.comment),
  });
}

/** Approve verification — only after every required document is verified by a reviewer. */
export async function approvePartner(tx: Executor, actor: Actor, id: string, comment: string, version?: number) {
  requirePerm(actor, 'partner.verify');
  const p = await getVisible<Partner>(tx, actor, 'partner', id, { raw: true });
  const docs = await documentStatus(tx, actor.orgId, id);
  const problems: string[] = [];
  if (docs.missing.length) problems.push(`Required documents not verified: ${docs.missing.join(', ')}`);
  const cfg = await getSetting(tx, actor.orgId, 'partner_eligibility');
  const [{ c: areaCount }] = await tx.select({ c: count() }).from(s.partnerServiceAreas).where(eq(s.partnerServiceAreas.partnerId, id));
  const [{ c: capCount }] = await tx.select({ c: count() }).from(s.partnerCapabilities).where(eq(s.partnerCapabilities.partnerId, id));
  if (cfg.requireServiceArea && Number(areaCount) === 0) problems.push('Configure at least one service area');
  if (cfg.requireCapability && Number(capCount) === 0) problems.push('Configure at least one elevator capability');
  if (problems.length) throw ruleViolation('Partner cannot be approved yet', problems);
  const updated = await applyTransition(tx, actor, 'partner', { ...p, version: version ?? p.version }, 'approve', { system: true, comment, extra: { verifiedAt: new Date(), verifiedBy: actor.userId } });
  await recordVerification(tx, actor, id, p.status, 'approved', 'approved', comment);
  return updated;
}

export async function activatePartner(tx: Executor, actor: Actor, id: string, comment: string | null, version?: number) {
  requirePerm(actor, 'partner.verify', 'partner.suspend');
  const p = await getVisible<Partner>(tx, actor, 'partner', id, { raw: true });
  const action = p.status === 'suspended' ? 'reactivate' : 'activate';
  if (action === 'reactivate') {
    requirePerm(actor, 'partner.suspend');
    const docs = await documentStatus(tx, actor.orgId, id);
    if (docs.missing.length) throw ruleViolation(`Cannot reactivate: documents not valid (${docs.missing.join(', ')})`);
    if (!comment?.trim()) throw ruleViolation('A comment is required to reactivate');
  }
  const updated = await applyTransition(tx, actor, 'partner', { ...p, version: version ?? p.version }, action, { system: true, comment, extra: action === 'reactivate' ? { suspendedReason: null } : undefined });
  await recordVerification(tx, actor, id, p.status, 'active', action, comment);
  return updated;
}

// ---------------------------------------------------------------------------
// Scorecard & tiers
// ---------------------------------------------------------------------------

export async function partnerScorecard(tx: Executor, orgId: string, partnerId: string) {
  const one = async (q: any) => Number(((await tx.execute(q)).rows[0] as any)?.v ?? 0);
  const projectsCompleted = await one(sql`select count(*) v from projects where partner_id = ${partnerId} and status in ('completed','closed')`);
  const onTime = await one(sql`select count(*) v from projects where partner_id = ${partnerId} and status in ('completed','closed') and actual_completion is not null and target_completion is not null and actual_completion <= target_completion`);
  const passed = await one(sql`select count(*) v from inspections i join projects p on p.id = i.project_id where p.partner_id = ${partnerId} and i.status = 'passed'`);
  const failed = await one(sql`select count(*) v from inspections i join projects p on p.id = i.project_id where p.partner_id = ${partnerId} and i.status = 'failed'`);
  const woSubmitted = await one(sql`select count(*) v from work_orders where partner_id = ${partnerId} and submitted_at is not null`);
  const woRework = await one(sql`select count(distinct a.record_id) v from audit_logs a join work_orders w on w.id::text = a.record_id where w.partner_id = ${partnerId} and a.action = 'work_order.request_rework'`);
  const csat = await one(sql`select coalesce(avg(customer_rating), 0) v from service_cases where assigned_partner_id = ${partnerId} and customer_rating is not null`);
  const responseHrs = await one(sql`select coalesce(avg(extract(epoch from (submitted_at - invited_at)) / 3600), 0) v from partner_proposals where partner_id = ${partnerId} and submitted_at is not null`);
  const cases = await one(sql`select count(*) v from service_cases where assigned_partner_id = ${partnerId} and category <> 'preventive'`);
  const assets = await one(sql`select count(*) v from assets where maintenance_partner_id = ${partnerId} or installation_partner_id = ${partnerId}`);
  const msDone = await one(sql`select count(*) v from project_milestones m join projects p on p.id = m.project_id where p.partner_id = ${partnerId} and m.status = 'completed'`);
  const msOnTime = await one(sql`select count(*) v from project_milestones m join projects p on p.id = m.project_id where p.partner_id = ${partnerId} and m.status = 'completed' and m.actual_end <= m.planned_end`);
  const docs = await documentStatus(tx, orgId, partnerId);
  const ratio = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 10000) : null);
  return {
    projectsCompleted,
    onTimeBps: ratio(onTime, projectsCompleted),
    inspectionPassBps: ratio(passed, passed + failed),
    reworkBps: ratio(woRework, woSubmitted),
    customerSatisfaction: csat ? Math.round(csat * 10) / 10 : null,
    avgResponseHours: responseHrs ? Math.round(responseHrs * 10) / 10 : null,
    complaintBps: ratio(cases, assets),
    documentationBps: Math.round(docs.completeness * 10000),
    milestoneComplianceBps: ratio(msOnTime, msDone),
    sample: { inspections: passed + failed, workOrders: woSubmitted, milestones: msDone },
  };
}

/** Highest tier whose measurable criteria the partner meets (suggestion; assignment is a recorded decision). */
export async function suggestTier(tx: Executor, orgId: string, partnerId: string) {
  const sc = await partnerScorecard(tx, orgId, partnerId);
  const tiers = await tx.select().from(s.partnerTiers).where(eq(s.partnerTiers.orgId, orgId)).orderBy(asc(s.partnerTiers.rank));
  let best = null;
  for (const t of tiers) {
    if (t.key === 'suspended') continue;
    const ok = sc.projectsCompleted >= t.minCompletedProjects
      && (t.minOnTimeBps === 0 || (sc.onTimeBps ?? 0) >= t.minOnTimeBps)
      && (t.minInspectionPassBps === 0 || (sc.inspectionPassBps ?? 0) >= t.minInspectionPassBps)
      && (t.maxComplaintBps == null || (sc.complaintBps ?? 0) <= t.maxComplaintBps);
    if (ok) best = t;
  }
  return { scorecard: sc, suggested: best };
}

export async function assignTier(tx: Executor, actor: Actor, partnerId: string, tierId: string, reason: string) {
  requirePerm(actor, 'partner.manage_tiers');
  const p = await getVisible<Partner>(tx, actor, 'partner', partnerId, { raw: true });
  const [tier] = await tx.select().from(s.partnerTiers).where(and(eq(s.partnerTiers.id, tierId), eq(s.partnerTiers.orgId, actor.orgId)));
  if (!tier) throw notFound('Tier');
  if (!reason?.trim()) throw ruleViolation('A reason is required');
  const { scorecard } = await suggestTier(tx, actor.orgId, partnerId);
  await updateVersioned(tx, s.partners, partnerId, undefined, { tierId }, actor);
  await audit(tx, actor, { action: 'partner.tier_assign', recordType: 'partner', recordId: partnerId, before: { tierId: p.tierId }, after: { tierId, tier: tier.key, scorecard }, reason });
  await logActivity(tx, actor, { recordType: 'partner', recordId: partnerId, type: 'system', subject: `Tier set to ${tier.name}`, body: reason });
}

// ---------------------------------------------------------------------------
// Agreements
// ---------------------------------------------------------------------------

export async function createAgreement(tx: Executor, actor: Actor, partnerId: string, input: z.infer<typeof partnerAgreementCreate>) {
  requirePerm(actor, 'partner.agreements');
  await getVisible(tx, actor, 'partner', partnerId, { raw: true });
  const agreementNo = await nextNumber(tx, actor.orgId, 'agreement');
  const [a] = await tx.insert(s.partnerAgreements).values({ orgId: actor.orgId, partnerId, agreementNo, ...defined(input as any), status: 'draft', createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  await audit(tx, actor, { action: 'partner.agreement_create', recordType: 'partner', recordId: partnerId, after: { agreementNo, collectionMode: a.collectionMode } });
  return a;
}

export async function setAgreementStatus(tx: Executor, actor: Actor, agreementId: string, status: 'active' | 'terminated', reason?: string) {
  requirePerm(actor, 'partner.agreements');
  const a = await getVisible<typeof s.partnerAgreements.$inferSelect>(tx, actor, 'partner_agreement', agreementId, { raw: true });
  if (status === 'active' && a.status !== 'draft') throw ruleViolation('Only draft agreements can be activated');
  if (status === 'terminated' && !reason?.trim()) throw ruleViolation('A reason is required');
  const updated = await updateVersioned(tx, s.partnerAgreements, agreementId, undefined, { status }, actor);
  await audit(tx, actor, { action: `partner.agreement_${status}`, recordType: 'partner', recordId: a.partnerId, before: { status: a.status }, after: { agreementNo: a.agreementNo, status }, reason });
  return updated;
}

export async function partnerProfile(tx: Executor, actor: Actor, id: string) {
  const partner = await getVisible<Partner>(tx, actor, 'partner', id);
  const [documents, verifications, areas, capabilities, agreements] = await Promise.all([
    tx.select().from(s.partnerDocuments).where(eq(s.partnerDocuments.partnerId, id)).orderBy(asc(s.partnerDocuments.docType)),
    actor.kind === 'internal' ? tx.select().from(s.partnerVerifications).where(eq(s.partnerVerifications.partnerId, id)).orderBy(asc(s.partnerVerifications.decidedAt)) : Promise.resolve([]),
    tx.select().from(s.partnerServiceAreas).where(eq(s.partnerServiceAreas.partnerId, id)),
    tx.select().from(s.partnerCapabilities).where(eq(s.partnerCapabilities.partnerId, id)),
    tx.select().from(s.partnerAgreements).where(eq(s.partnerAgreements.partnerId, id)),
  ]);
  const tier = partner.tierId ? (await tx.select().from(s.partnerTiers).where(eq(s.partnerTiers.id, partner.tierId)))[0] : null;
  const docStatus = await documentStatus(tx, actor.orgId, id);
  const scorecard = hasAny(actor, 'partner.read_all', 'partner_portal.profile') ? await partnerScorecard(tx, actor.orgId, id) : null;
  return { partner, tier, documents, verifications, areas, capabilities, agreements, docStatus, scorecard };
}

export { inArray };
