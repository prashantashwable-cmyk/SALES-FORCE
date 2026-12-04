import { and, asc, desc, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { commissionDelta, computeCommission, formatINR, type CommissionRuleInput } from '@aiec/shared';
import type { commissionRuleCreate, payoutCreate } from '@aiec/shared';
import { schema as s, type Executor } from '../db';
import { has, requirePerm, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { badRequest, forbidden, notFound, ruleViolation } from '../lib/errors';
import { nextNumber } from '../lib/numbering';
import { getVisible } from '../lib/records';
import { getSetting } from '../lib/settings';
import { applyTransition, updateVersioned } from '../lib/transition';
import { isoDate } from '../lib/util';
import { notify } from '../workflow/engine';
import { registerApprovalHandler, requestApproval } from './approvals';

type Rule = typeof s.commissionRules.$inferSelect;
type Statement = typeof s.commissionStatements.$inferSelect;
type Payout = typeof s.partnerPayouts.$inferSelect;

// ---------------------------------------------------------------------------
// Rules (draft → approval → active → retired; terms immutable once active)
// ---------------------------------------------------------------------------

export async function createRule(tx: Executor, actor: Actor, input: z.infer<typeof commissionRuleCreate>) {
  requirePerm(actor, 'commission.rules');
  if (input.partnerAgreementId) {
    const [ag] = await tx.select().from(s.partnerAgreements).where(eq(s.partnerAgreements.id, input.partnerAgreementId));
    if (!ag || (input.partnerId && ag.partnerId !== input.partnerId)) throw badRequest('Agreement does not belong to the selected partner');
  }
  if (input.effectiveTo && input.effectiveTo < input.effectiveFrom) throw badRequest('End date must be after the start date');
  const [r] = await tx.insert(s.commissionRules).values({ orgId: actor.orgId, ...input, milestoneRates: (input.milestoneRates ?? null) as any, status: 'draft', createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  await audit(tx, actor, { action: 'commission_rule.create', recordType: 'commission_rule', recordId: r.id, after: input });
  return r;
}

export async function requestRuleActivation(tx: Executor, actor: Actor, id: string) {
  requirePerm(actor, 'commission.rules');
  const r = await getVisible<Rule>(tx, actor, 'commission_rule', id, { raw: true });
  if (r.status !== 'draft') throw ruleViolation('Only draft rules can be submitted');
  await tx.update(s.commissionRules).set({ status: 'pending_approval', updatedAt: new Date() }).where(eq(s.commissionRules.id, id));
  const routing = await getSetting(tx, actor.orgId, 'approval_routing');
  const terms = r.type === 'percentage' ? `${(r.rateBps ?? 0) / 100}% of ${r.basis.replace('_', ' ')}` : r.type === 'fixed' ? `${formatINR(r.fixedAmount ?? 0)} fixed` : 'milestone rates';
  return requestApproval(tx, actor, { type: 'commission_rule', recordType: 'commission_rule', recordId: id, title: `Activate commission rule “${r.name}”`, summary: `${terms}, effective ${r.effectiveFrom}`, levels: routing.commission_rule, reasons: { rule: r } });
}

registerApprovalHandler('commission_rule', {
  async onApproved(tx, actor, req) {
    await tx.update(s.commissionRules).set({ status: 'active', approvedBy: actor.userId, approvedAt: new Date(), updatedAt: new Date() }).where(eq(s.commissionRules.id, req.recordId));
    await audit(tx, actor, { action: 'commission_rule.activated', recordType: 'commission_rule', recordId: req.recordId, reason: `Approved via ${req.number}` });
  },
  async onRejected(tx, actor, req, comment) {
    await tx.update(s.commissionRules).set({ status: 'draft', updatedAt: new Date() }).where(eq(s.commissionRules.id, req.recordId));
    await audit(tx, actor, { action: 'commission_rule.rejected', recordType: 'commission_rule', recordId: req.recordId, reason: comment });
  },
});

export async function retireRule(tx: Executor, actor: Actor, id: string, effectiveTo: string, reason: string) {
  requirePerm(actor, 'commission.rules');
  const r = await getVisible<Rule>(tx, actor, 'commission_rule', id, { raw: true });
  if (r.status !== 'active') throw ruleViolation('Only active rules can be retired');
  if (!reason?.trim()) throw ruleViolation('A reason is required');
  await tx.update(s.commissionRules).set({ status: 'retired', effectiveTo, updatedAt: new Date(), updatedBy: actor.userId }).where(eq(s.commissionRules.id, id));
  await audit(tx, actor, { action: 'commission_rule.retired', recordType: 'commission_rule', recordId: id, after: { effectiveTo }, reason });
}

/** Most specific active rule: project > agreement > partner > organisation default. */
export async function resolveRule(tx: Executor, orgId: string, project: typeof s.projects.$inferSelect, onDate = isoDate()) {
  const rules = await tx.select().from(s.commissionRules).where(and(
    eq(s.commissionRules.orgId, orgId), sql`${s.commissionRules.status} in ('active','retired')`,
    lte(s.commissionRules.effectiveFrom, onDate), or(isNull(s.commissionRules.effectiveTo), gte(s.commissionRules.effectiveTo, onDate)),
  ));
  const agreements = project.partnerId ? await tx.select({ id: s.partnerAgreements.id }).from(s.partnerAgreements).where(and(eq(s.partnerAgreements.partnerId, project.partnerId), eq(s.partnerAgreements.status, 'active'))) : [];
  const agIds = new Set(agreements.map((a) => a.id));
  const rank = (r: Rule) => (r.projectId === project.id ? 4 : r.projectId ? -1 : r.partnerAgreementId && agIds.has(r.partnerAgreementId) ? 3 : r.partnerAgreementId ? -1
    : r.partnerId === project.partnerId ? 2 : r.partnerId ? -1 : 1);
  return rules.map((r) => ({ r, k: rank(r) })).filter((x) => x.k > 0).sort((a, b) => b.k - a.k || (b.r.effectiveFrom > a.r.effectiveFrom ? 1 : -1))[0]?.r ?? null;
}

// ---------------------------------------------------------------------------
// Ledger: cumulative recognition from verified collections, deltas posted immutably
// ---------------------------------------------------------------------------

export async function commissionState(tx: Executor, projectId: string) {
  const [p] = await tx.select().from(s.projects).where(eq(s.projects.id, projectId));
  const schedules = await tx.select().from(s.paymentSchedules).where(eq(s.paymentSchedules.projectId, projectId));
  return {
    project: p,
    state: {
      contractValue: p.contractValue, contractNet: p.contractNet,
      collected: schedules.reduce((a, x) => a + x.amountReceived, 0),
      milestones: schedules.map((x) => ({ key: x.name, amountDue: x.amountDue, collected: x.amountReceived })),
    },
  };
}

export async function recalcCommission(tx: Executor, actor: Actor, projectId: string, trigger: { type: string; id: string }) {
  const { project, state } = await commissionState(tx, projectId);
  if (!project.partnerId) return null;
  const rule = project.commissionRuleId
    ? (await tx.select().from(s.commissionRules).where(eq(s.commissionRules.id, project.commissionRuleId)))[0]
    : await resolveRule(tx, project.orgId, project, project.startTarget ?? isoDate());
  if (!rule) {
    await notify(tx, actor, { role: 'finance_manager', type: 'commission', title: `No active commission rule applies to ${project.number}`, body: 'Configure and activate a rule; commission will be recognised on the next recalculation.', recordType: 'project', recordId: project.id, severity: 'warning' });
    return null;
  }
  if (!project.commissionRuleId) await tx.update(s.projects).set({ commissionRuleId: rule.id }).where(eq(s.projects.id, project.id));
  const comp = computeCommission(rule as unknown as CommissionRuleInput, state);
  const [already] = (await tx.execute(sql`select coalesce(sum(amount),0)::bigint amount, coalesce(sum(tax_amount),0)::bigint tax from commission_ledger where project_id = ${projectId} and entry_type in ('accrual','reversal')`)).rows as any[];
  const delta = commissionDelta(comp, { amount: Number(already.amount), tax: Number(already.tax) });
  if (delta.amount === 0 && delta.tax === 0) return null;
  const [entry] = await tx.insert(s.commissionLedger).values({
    orgId: project.orgId, projectId, partnerId: project.partnerId, ruleId: rule.id, entryType: delta.amount >= 0 ? 'accrual' : 'reversal',
    triggerType: trigger.type, triggerId: trigger.id, basisAmount: comp.eligibleBasis, rateBps: rule.rateBps ?? null, amount: delta.amount, taxAmount: delta.tax,
    calcSnapshot: { rule: { id: rule.id, name: rule.name, type: rule.type, basis: rule.basis, rateBps: rule.rateBps, fixedAmount: rule.fixedAmount }, state, computation: comp, previouslyRecorded: already } as any,
    status: 'open', createdBy: actor.userId,
  }).returning();
  await audit(tx, actor, { action: `commission.${entry.entryType}`, recordType: 'project', recordId: projectId, after: { ledgerId: entry.id, amount: delta.amount, tax: delta.tax, trigger } });
  return entry;
}

export async function postAdjustment(tx: Executor, actor: Actor, projectId: string, amount: number, reason: string) {
  requirePerm(actor, 'commission.review');
  const [p] = await tx.select().from(s.projects).where(eq(s.projects.id, projectId));
  if (!p || p.orgId !== actor.orgId || !p.partnerId) throw notFound('Project');
  if (!p.commissionRuleId) throw ruleViolation('No commission has been recognised on this project yet; adjustments apply to an existing commission rule');
  const [e] = await tx.insert(s.commissionLedger).values({
    orgId: actor.orgId, projectId, partnerId: p.partnerId, ruleId: p.commissionRuleId, entryType: 'adjustment', triggerType: 'manual', triggerId: actor.userId,
    basisAmount: 0, amount, taxAmount: 0, calcSnapshot: { reason } as any, status: 'open', note: reason, createdBy: actor.userId,
  }).returning();
  await audit(tx, actor, { action: 'commission.adjustment', recordType: 'project', recordId: projectId, after: { ledgerId: e.id, amount }, reason });
  return e;
}

export async function projectCommission(tx: Executor, actor: Actor, projectId: string) {
  await getVisible(tx, actor, 'project', projectId, { raw: true });
  if (!(has(actor, 'commission.read') || has(actor, 'partner_portal.finance'))) throw forbidden();
  const entries = await tx.select().from(s.commissionLedger).where(eq(s.commissionLedger.projectId, projectId)).orderBy(asc(s.commissionLedger.createdAt));
  const total = entries.reduce((a, e) => a + e.amount, 0);
  const tax = entries.reduce((a, e) => a + e.taxAmount, 0);
  const { state } = await commissionState(tx, projectId);
  return { entries: actor.kind === 'internal' ? entries : entries.map((e) => ({ ...e, calcSnapshot: undefined })), total, tax, state: actor.kind === 'internal' ? state : undefined };
}

// ---------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------

export async function createStatement(tx: Executor, actor: Actor, partnerId: string, periodStart: string, periodEnd: string) {
  requirePerm(actor, 'commission.review');
  if (periodEnd < periodStart) throw badRequest('Period end must be after the start');
  await getVisible(tx, actor, 'partner', partnerId, { raw: true });
  const open = await tx.select().from(s.commissionLedger).where(and(eq(s.commissionLedger.partnerId, partnerId), eq(s.commissionLedger.status, 'open'), isNull(s.commissionLedger.statementId), lte(s.commissionLedger.createdAt, new Date(`${periodEnd}T23:59:59+05:30`))));
  if (!open.length) throw ruleViolation('No unbilled commission entries for this partner and period');
  const totalAmount = open.reduce((a, e) => a + e.amount, 0);
  const totalTax = open.reduce((a, e) => a + e.taxAmount, 0);
  const number = await nextNumber(tx, actor.orgId, 'commission_statement');
  const [st] = await tx.insert(s.commissionStatements).values({ orgId: actor.orgId, number, partnerId, periodStart, periodEnd, totalAmount, totalTax, totalPayable: totalAmount + totalTax, status: 'draft', createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  for (const e of open) await tx.update(s.commissionLedger).set({ statementId: st.id, status: 'billed', updatedAt: new Date() }).where(eq(s.commissionLedger.id, e.id));
  await audit(tx, actor, { action: 'commission_statement.create', recordType: 'commission_statement', recordId: st.id, after: { number, entries: open.length, totalAmount, totalTax } });
  return st;
}

export async function submitStatement(tx: Executor, actor: Actor, id: string, version?: number) {
  requirePerm(actor, 'commission.review');
  const st = await getVisible<Statement>(tx, actor, 'commission_statement', id, { raw: true });
  const updated = await applyTransition(tx, actor, 'commission_statement', { ...st, version: version ?? st.version }, 'submit_review', { system: true, extra: { reviewedBy: actor.userId, reviewedAt: new Date() } });
  const routing = await getSetting(tx, actor.orgId, 'approval_routing');
  const [partner] = await tx.select().from(s.partners).where(eq(s.partners.id, st.partnerId));
  await requestApproval(tx, actor, { type: 'commission', recordType: 'commission_statement', recordId: id, amount: st.totalPayable, title: `Commission statement ${st.number} · ${partner.companyName}`, summary: `${st.periodStart} to ${st.periodEnd}: ${formatINR(st.totalAmount)} + tax ${formatINR(st.totalTax)}`, levels: routing.commission });
  await notify(tx, actor, { partnerId: st.partnerId, type: 'commission', title: `Commission statement ${st.number} issued for review`, recordType: 'commission_statement', recordId: id });
  return updated;
}

registerApprovalHandler('commission', {
  async onApproved(tx, actor, req) {
    const [st] = await tx.select().from(s.commissionStatements).where(eq(s.commissionStatements.id, req.recordId));
    if (st.status !== 'under_review') throw ruleViolation(`Statement is ${st.status}; it cannot be approved now`);
    const a = await applyTransition(tx, actor, 'commission_statement', st, 'approved', { system: true, authorized: true, comment: `Approved via ${req.number}`, extra: { approvedBy: actor.userId, approvedAt: new Date() } });
    await applyTransition(tx, actor, 'commission_statement', a, 'make_payable', { system: true, authorized: true });
  },
  async onRejected(tx, actor, req, comment) {
    const [st] = await tx.select().from(s.commissionStatements).where(eq(s.commissionStatements.id, req.recordId));
    await applyTransition(tx, actor, 'commission_statement', st, 'cancel', { system: true, authorized: true, reason: comment ?? `Rejected via ${req.number}` });
    await tx.update(s.commissionLedger).set({ statementId: null, status: 'open', updatedAt: new Date() }).where(eq(s.commissionLedger.statementId, st.id));
  },
});

export async function disputeStatement(tx: Executor, actor: Actor, id: string, reason: string, version?: number) {
  const st = await getVisible<Statement>(tx, actor, 'commission_statement', id, { raw: true });
  if (actor.kind === 'partner' ? !(actor.partnerRole === 'admin' && has(actor, 'partner_portal.finance')) : !has(actor, 'commission.review')) throw forbidden();
  const updated = await applyTransition(tx, actor, 'commission_statement', { ...st, version: version ?? st.version }, 'dispute', { system: true, authorized: true, reason, extra: { disputeReason: reason } });
  await notify(tx, actor, { role: 'finance_manager', type: 'commission', title: `Commission statement ${st.number} disputed`, body: reason, recordType: 'commission_statement', recordId: id, severity: 'warning' });
  return updated;
}

export async function resolveDispute(tx: Executor, actor: Actor, id: string, comment: string, cancel: boolean, version?: number) {
  requirePerm(actor, 'commission.review');
  const st = await getVisible<Statement>(tx, actor, 'commission_statement', id, { raw: true });
  if (cancel) {
    const updated = await applyTransition(tx, actor, 'commission_statement', { ...st, version: version ?? st.version }, 'cancel', { system: true, reason: comment });
    await tx.update(s.commissionLedger).set({ statementId: null, status: 'open', updatedAt: new Date() }).where(eq(s.commissionLedger.statementId, id));
    return updated;
  }
  const updated = await applyTransition(tx, actor, 'commission_statement', { ...st, version: version ?? st.version }, 'resolve', { system: true, comment });
  const routing = await getSetting(tx, actor.orgId, 'approval_routing');
  await requestApproval(tx, actor, { type: 'commission', recordType: 'commission_statement', recordId: id, amount: st.totalPayable, title: `Commission statement ${st.number} (after dispute)`, summary: comment, levels: routing.commission });
  return updated;
}

// ---------------------------------------------------------------------------
// Partner payouts / settlements
// ---------------------------------------------------------------------------

export async function createPayout(tx: Executor, actor: Actor, input: z.infer<typeof payoutCreate>) {
  requirePerm(actor, 'payout.manage');
  await getVisible(tx, actor, 'partner', input.partnerId, { raw: true });
  if (input.commissionDeducted > input.grossAmount) throw badRequest('Commission deducted cannot exceed the gross amount');
  if (input.statementId) {
    const st = await getVisible<Statement>(tx, actor, 'commission_statement', input.statementId, { raw: true });
    if (st.partnerId !== input.partnerId) throw badRequest('Statement belongs to another partner');
    if (st.status !== 'payable') throw ruleViolation('The statement must be approved and payable before settlement');
  }
  if (input.projectId) {
    const [p] = await tx.select().from(s.projects).where(eq(s.projects.id, input.projectId));
    if (!p || p.partnerId !== input.partnerId) throw badRequest('Project is not assigned to this partner');
  }
  const number = await nextNumber(tx, actor.orgId, 'payout');
  const [po] = await tx.insert(s.partnerPayouts).values({ orgId: actor.orgId, number, ...input, netAmount: input.grossAmount - input.commissionDeducted, status: 'pending', createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  await audit(tx, actor, { action: 'payout.create', recordType: 'partner_payout', recordId: po.id, after: { number, direction: po.direction, gross: po.grossAmount, commissionDeducted: po.commissionDeducted, net: po.netAmount } });
  return po;
}

export async function markPayoutPaid(tx: Executor, actor: Actor, id: string, paymentRef: string, paidAt: string, version?: number) {
  requirePerm(actor, 'payout.manage');
  const po = await getVisible<Payout>(tx, actor, 'partner_payout', id, { raw: true });
  if (po.status !== 'pending') throw ruleViolation('Only pending settlements can be marked paid');
  if (paidAt > isoDate()) throw ruleViolation('Payment date cannot be in the future');
  // Business dates are recorded at the start of the day in India Standard Time.
  const updated = await updateVersioned(tx, s.partnerPayouts, id, version, { status: 'paid', paymentRef, paidAt: new Date(`${paidAt}T00:00:00+05:30`) }, actor);
  await audit(tx, actor, { action: 'payout.paid', recordType: 'partner_payout', recordId: id, after: { paymentRef, paidAt } });
  await notify(tx, actor, { partnerId: po.partnerId, type: 'payout', title: `Settlement ${po.number} recorded as ${po.direction === 'to_partner' ? 'paid to you' : 'received from you'} (${formatINR(po.netAmount)})`, recordType: 'partner_payout', recordId: id });
  return updated;
}

/** Bank reconciliation of a settlement by someone other than the person who recorded payment; closes the statement. */
export async function reconcilePayout(tx: Executor, actor: Actor, id: string, statementRef: string, bankDate: string, bankAmount: number, notes?: string | null) {
  requirePerm(actor, 'payment.reconcile');
  const po = await getVisible<Payout>(tx, actor, 'partner_payout', id, { raw: true });
  if (po.status !== 'paid') throw ruleViolation('Mark the settlement paid before reconciling');
  if (po.updatedBy === actor.userId) throw forbidden('Reconciliation must be done by someone other than the person who recorded the payment');
  const difference = bankAmount - po.netAmount;
  const status = difference === 0 ? 'matched' : 'mismatch';
  const [rec] = await tx.insert(s.paymentReconciliations).values({ orgId: actor.orgId, payoutId: id, statementRef, bankDate, bankAmount, status, difference, notes: notes ?? null, matchedBy: actor.userId, matchedAt: new Date() }).returning();
  await audit(tx, actor, { action: `payout.reconcile_${status}`, recordType: 'partner_payout', recordId: id, after: { statementRef, bankAmount, difference } });
  if (status !== 'matched') return { reconciliation: rec, payout: po };
  const updated = await updateVersioned(tx, s.partnerPayouts, id, undefined, { status: 'reconciled', reconciledAt: new Date() }, actor);
  if (po.statementId) {
    const [st] = await tx.select().from(s.commissionStatements).where(eq(s.commissionStatements.id, po.statementId));
    if (st?.status === 'payable') {
      await applyTransition(tx, actor, 'commission_statement', st, 'mark_paid', { system: true, authorized: true, comment: `Settled by ${po.number}`, extra: { paidAt: new Date() } });
      await tx.update(s.commissionLedger).set({ status: 'settled', updatedAt: new Date() }).where(eq(s.commissionLedger.statementId, st.id));
    }
  }
  return { reconciliation: rec, payout: updated };
}

export async function statementDetail(tx: Executor, actor: Actor, id: string) {
  const st = await getVisible<Statement>(tx, actor, 'commission_statement', id);
  const entries = await tx.select({ e: s.commissionLedger, projectNumber: s.projects.number, projectName: s.projects.name }).from(s.commissionLedger)
    .innerJoin(s.projects, eq(s.projects.id, s.commissionLedger.projectId)).where(eq(s.commissionLedger.statementId, id)).orderBy(asc(s.commissionLedger.createdAt));
  const payouts = await tx.select().from(s.partnerPayouts).where(eq(s.partnerPayouts.statementId, id)).orderBy(desc(s.partnerPayouts.createdAt));
  return { statement: st, entries: entries.map((r) => ({ ...r.e, calcSnapshot: actor.kind === 'internal' ? r.e.calcSnapshot : undefined, projectNumber: r.projectNumber, projectName: r.projectName })), payouts };
}
