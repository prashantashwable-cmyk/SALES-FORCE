import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import type { z } from 'zod';
import { approvalChain, evaluateQuotationApprovals, findTransition, priceQuotation, type PaymentMilestoneInput } from '@aiec/shared';
import type { quotationCreate, quotationDraftUpdate } from '@aiec/shared';
import { schema as s, type Executor } from '../db';
import { has, hasAny, hasRole, requirePerm, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { logActivity } from '../lib/activity';
import { badRequest, forbidden, ruleViolation } from '../lib/errors';
import { nextNumber } from '../lib/numbering';
import { getVisible } from '../lib/records';
import { getSetting } from '../lib/settings';
import { applyTransition, updateVersioned } from '../lib/transition';
import { addDaysIso, isoDate } from '../lib/util';
import { closeTasksFor, emit } from '../workflow/engine';
import { cancelPendingApprovals, registerApprovalHandler, requestApproval } from './approvals';
import { advanceLead, setOpportunityStage } from './crm';
import { uploadDocument } from './documents';
import { renderQuotationPdf } from './pdf';

type Quotation = typeof s.quotations.$inferSelect;
type Version = typeof s.quotationVersions.$inferSelect;
type ItemInput = z.infer<typeof quotationCreate>['items'][number];

async function priceAndStore(tx: Executor, actor: Actor, versionId: string, items: ItemInput[], headerDiscount: number) {
  const tax = await getSetting(tx, actor.orgId, 'tax');
  const result = priceQuotation({
    items: items.map((i) => ({ qty: i.qty, unitPrice: i.unitPrice, unitCost: i.unitCost ?? 0, lineDiscount: i.lineDiscount ?? 0, taxRateBps: i.taxRateBps })),
    headerDiscount, rules: { discountMode: tax.discountMode },
  });
  await tx.delete(s.quotationItems).where(eq(s.quotationItems.versionId, versionId));
  if (items.length) {
    await tx.insert(s.quotationItems).values(items.map((i, idx) => ({
      versionId, productId: i.productId ?? null, description: i.description, category: i.category ?? null, qty: String(i.qty), unit: i.unit ?? null,
      unitPrice: i.unitPrice, unitCost: i.unitCost ?? null, lineDiscount: i.lineDiscount ?? 0, taxRateBps: i.taxRateBps,
      taxable: result.lines[idx].taxable, tax: result.lines[idx].tax, total: result.lines[idx].total, sort: idx,
    })));
  }
  return { result, discountMode: tax.discountMode };
}

/** Fill unit cost from the catalogue when the client did not send one (sales users never see cost). */
async function withCatalogCosts(tx: Executor, actor: Actor, items: ItemInput[]): Promise<ItemInput[]> {
  const ids = items.map((i) => i.productId).filter(Boolean) as string[];
  if (!ids.length) return items;
  const products = await tx.select().from(s.productCatalog).where(and(inArray(s.productCatalog.id, ids), eq(s.productCatalog.orgId, actor.orgId)));
  const byId = new Map(products.map((p) => [p.id, p]));
  return items.map((i) => {
    const p = i.productId ? byId.get(i.productId) : undefined;
    if (i.productId && !p) throw badRequest('Unknown catalogue product');
    if (!p) return i;
    return { ...i, unitCost: has(actor, 'quotation.view_cost') && i.unitCost != null ? i.unitCost : p.unitCost ?? undefined };
  });
}

function validateSchedule(ms: PaymentMilestoneInput[]) {
  const total = ms.reduce((a, m) => a + m.percentageBps, 0);
  if (total !== 10000) throw ruleViolation('Payment schedule must total 100%');
}

export async function createQuotation(tx: Executor, actor: Actor, input: z.infer<typeof quotationCreate>) {
  requirePerm(actor, 'quotation.create');
  const opp = await getVisible<typeof s.opportunities.$inferSelect>(tx, actor, 'opportunity', input.opportunityId, { raw: true });
  if (['closed_won', 'closed_lost'].includes(opp.stage)) throw ruleViolation('Cannot quote on a closed opportunity');
  if (input.surveyId) {
    const [sv] = await tx.select().from(s.surveys).where(eq(s.surveys.id, input.surveyId));
    if (!sv || sv.opportunityId !== opp.id) throw badRequest('Survey does not belong to this opportunity');
  }
  const qs = await getSetting(tx, actor.orgId, 'quotation');
  const schedule = input.paymentSchedule ?? qs.defaultPaymentSchedule;
  validateSchedule(schedule);
  const number = await nextNumber(tx, actor.orgId, 'quotation');
  const [q] = await tx.insert(s.quotations).values({
    orgId: actor.orgId, number, title: input.title, opportunityId: opp.id, accountId: opp.accountId, leadId: opp.leadId, siteId: input.siteId ?? opp.siteId,
    surveyId: input.surveyId ?? null, ownerId: opp.ownerId, status: 'draft', currentVersionNo: 1, validUntil: input.validUntil ?? addDaysIso(isoDate(), qs.validityDays),
    createdBy: actor.userId, updatedBy: actor.userId,
  }).returning();
  const [v] = await tx.insert(s.quotationVersions).values({
    quotationId: q.id, versionNo: 1, status: 'draft', specs: input.specs as any, terms: (input.terms ?? qs.defaultTerms) as any, paymentSchedule: schedule as any,
    headerDiscount: input.headerDiscount ?? 0, createdBy: actor.userId,
  }).returning();
  const items = await withCatalogCosts(tx, actor, input.items);
  const { result, discountMode } = await priceAndStore(tx, actor, v.id, items, input.headerDiscount ?? 0);
  await tx.update(s.quotationVersions).set({ discountMode, subtotal: result.subtotal, discountTotal: result.discount, taxTotal: result.taxTotal, grandTotal: result.grandTotal, costTotal: result.costTotal, marginBps: result.marginBps }).where(eq(s.quotationVersions.id, v.id));
  await tx.update(s.quotations).set({ grandTotal: result.grandTotal }).where(eq(s.quotations.id, q.id));
  await advanceLead(tx, actor, opp.leadId, 'quotation_started');
  await setOpportunityStage(tx, opp.id, 'quotation');
  await audit(tx, actor, { action: 'quotation.create', recordType: 'quotation', recordId: q.id, after: { number, grandTotal: result.grandTotal, items: items.length } });
  return { ...q, grandTotal: result.grandTotal };
}

async function currentVersion(tx: Executor, q: Quotation): Promise<Version> {
  const [v] = await tx.select().from(s.quotationVersions).where(and(eq(s.quotationVersions.quotationId, q.id), eq(s.quotationVersions.versionNo, q.currentVersionNo)));
  return v;
}

export async function updateDraft(tx: Executor, actor: Actor, id: string, input: z.infer<typeof quotationDraftUpdate>) {
  requirePerm(actor, 'quotation.edit', 'quotation.create');
  const q = await getVisible<Quotation>(tx, actor, 'quotation', id, { raw: true });
  if (q.status !== 'draft') throw ruleViolation('Only draft quotations can be edited. Create a revision instead.');
  const v = await currentVersion(tx, q);
  if (v.lockedAt) throw ruleViolation('This version is locked; create a revision');
  if (input.paymentSchedule) validateSchedule(input.paymentSchedule);
  await updateVersioned(tx, s.quotations, id, input.version, { title: input.title ?? q.title, validUntil: input.validUntil ?? q.validUntil, surveyId: input.surveyId ?? q.surveyId }, actor);
  const headerDiscount = input.headerDiscount ?? v.headerDiscount;
  await tx.update(s.quotationVersions).set({
    specs: (input.specs ?? v.specs) as any, terms: (input.terms ?? v.terms) as any, paymentSchedule: (input.paymentSchedule ?? v.paymentSchedule) as any, headerDiscount, updatedAt: new Date(),
  }).where(eq(s.quotationVersions.id, v.id));
  let items: ItemInput[];
  if (input.items) items = await withCatalogCosts(tx, actor, input.items);
  else {
    const existing = await tx.select().from(s.quotationItems).where(eq(s.quotationItems.versionId, v.id)).orderBy(asc(s.quotationItems.sort));
    items = existing.map((e) => ({ productId: e.productId, description: e.description, category: e.category, qty: Number(e.qty), unit: e.unit, unitPrice: e.unitPrice, unitCost: e.unitCost, lineDiscount: e.lineDiscount, taxRateBps: e.taxRateBps }));
  }
  const { result, discountMode } = await priceAndStore(tx, actor, v.id, items, headerDiscount);
  await tx.update(s.quotationVersions).set({ discountMode, subtotal: result.subtotal, discountTotal: result.discount, taxTotal: result.taxTotal, grandTotal: result.grandTotal, costTotal: result.costTotal, marginBps: result.marginBps }).where(eq(s.quotationVersions.id, v.id));
  await tx.update(s.quotations).set({ grandTotal: result.grandTotal }).where(eq(s.quotations.id, id));
  await audit(tx, actor, { action: 'quotation.update_draft', recordType: 'quotation', recordId: id, before: { grandTotal: v.grandTotal, headerDiscount: v.headerDiscount }, after: { grandTotal: result.grandTotal, headerDiscount } });
  return getFullQuotation(tx, actor, id);
}

export async function submitQuotation(tx: Executor, actor: Actor, id: string, version?: number) {
  requirePerm(actor, 'quotation.submit');
  const q = await getVisible<Quotation>(tx, actor, 'quotation', id, { raw: true });
  const v = await currentVersion(tx, q);
  const items = await tx.select().from(s.quotationItems).where(eq(s.quotationItems.versionId, v.id));
  if (!items.length) throw ruleViolation('Add at least one line item before submitting');
  const cfg = await getSetting(tx, actor.orgId, 'quotation_approvals');
  const result = priceQuotation({ items: items.map((i) => ({ qty: Number(i.qty), unitPrice: i.unitPrice, unitCost: i.unitCost ?? 0, lineDiscount: i.lineDiscount, taxRateBps: i.taxRateBps })), headerDiscount: v.headerDiscount, rules: { discountMode: v.discountMode as any } });
  const exceptions = evaluateQuotationApprovals(result, v.paymentSchedule as PaymentMilestoneInput[], cfg);
  await tx.update(s.quotationVersions).set({ status: 'submitted', lockedAt: new Date(), approvalExceptions: exceptions as any }).where(eq(s.quotationVersions.id, v.id));
  const updated = await applyTransition(tx, actor, 'quotation', { ...q, version: version ?? q.version }, 'submit', { system: true });
  await emit(tx, actor, 'quotation.submitted', { recordType: 'quotation', recordId: id, payload: { number: q.number, versionNo: v.versionNo, ownerId: q.ownerId } });
  return { quotation: updated, exceptions };
}

/** Reviewer completes review: approve within limits, or route exceptions through the approval chain. */
export async function reviewQuotation(tx: Executor, actor: Actor, id: string, comment: string | null, version?: number) {
  requirePerm(actor, 'quotation.review');
  const q = await getVisible<Quotation>(tx, actor, 'quotation', id, { raw: true });
  if (q.status !== 'under_review') throw ruleViolation('Quotation is not under review');
  const v = await currentVersion(tx, q);
  if (v.createdBy === actor.userId && !hasRole(actor, 'super_admin')) throw forbidden('You cannot review a quotation version you prepared');
  const exceptions = (v.approvalExceptions as any[]) ?? [];
  await closeTasksFor(tx, actor, 'quotation', id, `quotation_submitted:${id}`);
  if (exceptions.length) {
    const levels = approvalChain(exceptions);
    const updated = await updateVersioned<Quotation>(tx, s.quotations, id, version ?? q.version, { status: 'approval_pending' }, actor);
    await requestApproval(tx, actor, {
      type: 'quotation', recordType: 'quotation', recordId: id, title: `Quotation ${q.number} v${v.versionNo}`,
      summary: exceptions.map((e) => e.message).join('; '), amount: v.grandTotal, levels, reasons: exceptions,
    });
    await audit(tx, actor, { action: 'quotation.review', recordType: 'quotation', recordId: id, after: { routedForApproval: levels.map((l) => l.role), exceptions: exceptions.map((e) => e.code) }, reason: comment });
    return updated;
  }
  await tx.update(s.quotationVersions).set({ status: 'approved' }).where(eq(s.quotationVersions.id, v.id));
  return applyTransition(tx, actor, 'quotation', { ...q, version: version ?? q.version }, 'review', { system: true, comment });
}

/** Return to draft by creating a new editable version (the reviewed version is preserved). */
async function reopenAsRevision(tx: Executor, actor: Actor, q: Quotation, oldStatus: string, changeSummary: string) {
  const v = await currentVersion(tx, q);
  await tx.update(s.quotationVersions).set({ status: oldStatus }).where(eq(s.quotationVersions.id, v.id));
  const items = await tx.select().from(s.quotationItems).where(eq(s.quotationItems.versionId, v.id)).orderBy(asc(s.quotationItems.sort));
  const [nv] = await tx.insert(s.quotationVersions).values({
    quotationId: q.id, versionNo: v.versionNo + 1, status: 'draft', specs: v.specs as any, terms: v.terms as any, paymentSchedule: v.paymentSchedule as any,
    headerDiscount: v.headerDiscount, discountMode: v.discountMode, subtotal: v.subtotal, discountTotal: v.discountTotal, taxTotal: v.taxTotal, grandTotal: v.grandTotal,
    costTotal: v.costTotal, marginBps: v.marginBps, changeSummary, createdBy: actor.userId,
  }).returning();
  if (items.length) await tx.insert(s.quotationItems).values(items.map(({ id: _id, versionId: _v, ...rest }) => ({ ...rest, versionId: nv.id })));
  await tx.update(s.quotations).set({ currentVersionNo: nv.versionNo }).where(eq(s.quotations.id, q.id));
  return nv;
}

export async function requestQuotationChanges(tx: Executor, actor: Actor, id: string, reason: string, version?: number) {
  requirePerm(actor, 'quotation.review');
  const q = await getVisible<Quotation>(tx, actor, 'quotation', id, { raw: true });
  if (!['under_review', 'approval_pending'].includes(q.status)) throw ruleViolation('Quotation is not under review');
  await cancelPendingApprovals(tx, actor, 'quotation', id, `Changes requested: ${reason}`);
  await closeTasksFor(tx, actor, 'quotation', id);
  const updated = await applyTransition(tx, actor, 'quotation', { ...q, version: version ?? q.version }, 'request_changes', { system: true, reason });
  await reopenAsRevision(tx, actor, updated, 'changes_requested', `Changes requested: ${reason}`);
  return updated;
}

registerApprovalHandler('quotation', {
  onApproved: async (tx, actor, req) => {
    const [q] = await tx.select().from(s.quotations).where(eq(s.quotations.id, req.recordId));
    if (q.status !== 'approval_pending') return;
    const v = await currentVersion(tx, q);
    await tx.update(s.quotationVersions).set({ status: 'approved' }).where(eq(s.quotationVersions.id, v.id));
    await updateVersioned(tx, s.quotations, q.id, undefined, { status: 'approved' }, actor);
    await audit(tx, actor, { action: 'quotation.approved', recordType: 'quotation', recordId: q.id, before: { status: 'approval_pending' }, after: { status: 'approved' }, reason: `Approved via ${req.number}` });
    await logActivity(tx, actor, { recordType: 'quotation', recordId: q.id, type: 'status_change', subject: 'Approval Pending → Approved', body: `All approval levels of ${req.number} approved` });
  },
  onRejected: async (tx, actor, req, comment) => {
    const [q] = await tx.select().from(s.quotations).where(eq(s.quotations.id, req.recordId));
    if (q.status !== 'approval_pending') return;
    const updated = await applyTransition(tx, actor, 'quotation', q, 'request_changes', { system: true, authorized: true, reason: `Approval ${req.number} rejected: ${comment}` });
    await reopenAsRevision(tx, actor, updated, 'approval_rejected', `Approval rejected: ${comment}`);
  },
});

export async function sendQuotation(tx: Executor, actor: Actor, id: string, version?: number) {
  requirePerm(actor, 'quotation.send');
  const q = await getVisible<Quotation>(tx, actor, 'quotation', id, { raw: true });
  if (!has(actor, 'quotation.read_all') && q.ownerId !== actor.userId) throw forbidden();
  if (q.status !== 'approved') throw ruleViolation('Only approved quotations can be sent');
  if (q.validUntil && q.validUntil < isoDate()) throw ruleViolation('Quotation validity has lapsed; create a revision with a new validity date');
  const v = await currentVersion(tx, q);
  const pdf = await buildPdf(tx, actor, q, v);
  await uploadDocument(tx, actor, { recordType: 'quotation', recordId: id, category: 'quotation', filename: `${q.number}-v${v.versionNo}.pdf`, mimeType: 'application/pdf', buffer: pdf, visibility: 'customer' });
  await tx.update(s.quotationVersions).set({ status: 'sent' }).where(eq(s.quotationVersions.id, v.id));
  const updated = await applyTransition(tx, actor, 'quotation', { ...q, version: version ?? q.version }, 'send', { system: true, extra: { sentAt: new Date() } });
  await advanceLead(tx, actor, q.leadId, 'quotation_sent');
  await setOpportunityStage(tx, q.opportunityId, 'negotiation', { amount: v.grandTotal });
  await emit(tx, actor, 'quotation.sent', { recordType: 'quotation', recordId: id, payload: { number: q.number, accountId: q.accountId, ownerId: q.ownerId } });
  return updated;
}

export async function buildPdf(tx: Executor, actor: Actor, q: Quotation, v: Version) {
  const items = await tx.select().from(s.quotationItems).where(eq(s.quotationItems.versionId, v.id)).orderBy(asc(s.quotationItems.sort));
  const [account] = await tx.select().from(s.accounts).where(eq(s.accounts.id, q.accountId));
  const site = q.siteId ? (await tx.select().from(s.sites).where(eq(s.sites.id, q.siteId)))[0] : null;
  const [org] = await tx.select().from(s.organizations).where(eq(s.organizations.id, actor.orgId));
  return renderQuotationPdf({ quotation: q, version: v, items, account, site, org });
}

export async function markViewed(tx: Executor, actor: Actor, id: string) {
  const q = await getVisible<Quotation>(tx, actor, 'quotation', id, { raw: true });
  if (actor.kind === 'customer' && q.status === 'sent') {
    await applyTransition(tx, actor, 'quotation', q, 'viewed', { system: true, authorized: true, extra: { viewedAt: new Date() } });
  }
}

/** Revise: new version from the current one; previous version is retained as superseded. */
export async function reviseQuotation(tx: Executor, actor: Actor, id: string, changeSummary: string, version?: number) {
  requirePerm(actor, 'quotation.create');
  const q = await getVisible<Quotation>(tx, actor, 'quotation', id, { raw: true });
  if (!['approved', 'sent', 'viewed', 'negotiation', 'expired'].includes(q.status)) throw ruleViolation(`A ${q.status} quotation cannot be revised`);
  await cancelPendingApprovals(tx, actor, 'quotation', id, 'Revised');
  const nv = await reopenAsRevision(tx, actor, q, 'superseded', changeSummary);
  const qs = await getSetting(tx, actor.orgId, 'quotation');
  const updated = await updateVersioned<Quotation>(tx, s.quotations, id, version ?? q.version, { status: 'draft', validUntil: addDaysIso(isoDate(), qs.validityDays) }, actor);
  await audit(tx, actor, { action: 'quotation.revise', recordType: 'quotation', recordId: id, before: { status: q.status, version: nv.versionNo - 1 }, after: { status: 'draft', version: nv.versionNo }, reason: changeSummary });
  await logActivity(tx, actor, { recordType: 'quotation', recordId: id, type: 'system', subject: `Revision v${nv.versionNo} created`, body: changeSummary });
  return updated;
}

export async function recordDecision(tx: Executor, actor: Actor, id: string, decision: 'accepted' | 'rejected', note: string | null | undefined, acceptedBy: string | null | undefined, version?: number) {
  const q = await getVisible<Quotation>(tx, actor, 'quotation', id, { raw: true });
  if (actor.kind === 'customer') requirePerm(actor, 'portal.customer');
  else {
    requirePerm(actor, 'quotation.record_decision');
    if (!has(actor, 'quotation.read_all') && q.ownerId !== actor.userId) throw forbidden();
  }
  const action = decision === 'accepted' ? 'accept' : 'reject';
  const t = findTransition('quotation', action)!;
  if (!t.from.includes(q.status)) throw ruleViolation(`A ${q.status} quotation cannot be ${decision}`);
  if (decision === 'rejected' && !note?.trim()) throw ruleViolation('A reason is required to reject a quotation');
  if (decision === 'accepted' && q.validUntil && q.validUntil < isoDate()) throw ruleViolation('This quotation has expired and can no longer be accepted');
  const v = await currentVersion(tx, q);
  const who = actor.kind === 'customer' ? `${actor.name} (customer portal)` : `${acceptedBy ?? 'customer'} (recorded by ${actor.name})`;
  await tx.update(s.quotationVersions).set({ status: decision }).where(eq(s.quotationVersions.id, v.id));
  const updated = await applyTransition(tx, actor, 'quotation', { ...q, version: version ?? q.version }, action, {
    system: true, authorized: true, reason: note ?? null, extra: { decidedAt: new Date(), decisionBy: actor.userId, decisionNote: `${who}${note ? `: ${note}` : ''}` },
  });
  if (decision === 'accepted') {
    // Other open quotations on the same opportunity are superseded.
    const others = await tx.select().from(s.quotations).where(and(eq(s.quotations.opportunityId, q.opportunityId), ne(s.quotations.id, q.id), inArray(s.quotations.status, ['draft', 'under_review', 'approval_pending', 'approved', 'sent', 'viewed', 'negotiation'])));
    for (const o of others) {
      await cancelPendingApprovals(tx, actor, 'quotation', o.id, `Superseded by accepted ${q.number}`);
      await updateVersioned(tx, s.quotations, o.id, undefined, { status: 'superseded', supersededById: q.id }, actor);
    }
    await setOpportunityStage(tx, q.opportunityId, 'partner_selection', { acceptedQuotationId: q.id, amount: v.grandTotal });
    await advanceLead(tx, actor, q.leadId, 'won', { closedAt: new Date() });
    await emit(tx, actor, 'quotation.accepted', { recordType: 'quotation', recordId: id, payload: { number: q.number, ownerId: q.ownerId, accountId: q.accountId, grandTotal: v.grandTotal } });
  } else {
    await advanceLead(tx, actor, q.leadId, 'start_negotiation');
    await emit(tx, actor, 'quotation.rejected', { recordType: 'quotation', recordId: id, payload: { number: q.number, ownerId: q.ownerId, reason: note } });
  }
  return updated;
}

export async function getFullQuotation(tx: Executor, actor: Actor, id: string) {
  const q = await getVisible<Quotation>(tx, actor, 'quotation', id);
  const versions = await tx.select().from(s.quotationVersions).where(eq(s.quotationVersions.quotationId, id)).orderBy(asc(s.quotationVersions.versionNo));
  const showCost = actor.kind === 'internal' && has(actor, 'quotation.view_cost');
  const visibleVersions = actor.kind === 'customer' ? versions.filter((v) => ['sent', 'accepted', 'rejected', 'superseded'].includes(v.status) && v.lockedAt) : versions;
  const out = [];
  for (const v of visibleVersions) {
    const items = await tx.select().from(s.quotationItems).where(eq(s.quotationItems.versionId, v.id)).orderBy(asc(s.quotationItems.sort));
    out.push({
      ...v,
      costTotal: showCost ? v.costTotal : undefined, marginBps: showCost ? v.marginBps : undefined,
      approvalExceptions: actor.kind === 'internal' ? v.approvalExceptions : undefined,
      items: items.map((i) => ({ ...i, unitCost: showCost ? i.unitCost : undefined })),
    });
  }
  const current = out.find((v) => v.versionNo === q.currentVersionNo) ?? out[out.length - 1] ?? null;
  return { quotation: q, current, versions: out, canViewCost: showCost, canReview: hasAny(actor, 'quotation.review') };
}
