import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { formatINR } from '@aiec/shared';
import type { invoiceCreate, paymentRecord, reconciliationInput } from '@aiec/shared';
import { schema as s, type Executor } from '../db';
import { has, requirePerm, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { logActivity } from '../lib/activity';
import { badRequest, forbidden, notFound, ruleViolation } from '../lib/errors';
import { nextNumber } from '../lib/numbering';
import { getVisible } from '../lib/records';
import { getSetting } from '../lib/settings';
import { applyTransition, updateVersioned } from '../lib/transition';
import { addDaysIso } from '../lib/util';
import { closeTasksFor, emit } from '../workflow/engine';
import { registerApprovalHandler, requestApproval } from './approvals';
import { recalcCommission } from './commission';

type Payment = typeof s.payments.$inferSelect;
type Schedule = typeof s.paymentSchedules.$inferSelect;
type Project = typeof s.projects.$inferSelect;

async function scheduleStatus(sc: Schedule, received: number) {
  if (sc.status === 'disputed') return 'disputed';
  if (received >= sc.amountDue && sc.amountDue > 0) return 'paid';
  if (received > 0) return 'partially_paid';
  return sc.dueDate && sc.dueDate < new Date().toISOString().slice(0, 10) ? 'overdue' : sc.status === 'pending' ? 'pending' : 'due';
}

/** Apply a (possibly negative) allocation to a milestone and keep its status consistent. */
async function applyAllocation(tx: Executor, actor: Actor, paymentId: string, sc: Schedule, amount: number, invoiceId: string | null) {
  await tx.insert(s.paymentAllocations).values({ paymentId, paymentScheduleId: sc.id, invoiceId, amount, createdBy: actor.userId });
  const received = sc.amountReceived + amount;
  if (received < 0) throw ruleViolation('Allocation would make the milestone balance negative');
  await tx.update(s.paymentSchedules).set({ amountReceived: received, status: await scheduleStatus(sc, received), updatedAt: new Date() }).where(eq(s.paymentSchedules.id, sc.id));
  const [inv] = await tx.select().from(s.invoices).where(and(eq(s.invoices.paymentScheduleId, sc.id), ne(s.invoices.status, 'cancelled')));
  if (inv) {
    const paid = inv.amountPaid + amount;
    await tx.update(s.invoices).set({ amountPaid: paid, status: paid >= inv.total ? 'paid' : paid > 0 ? 'partially_paid' : 'issued', updatedAt: new Date() }).where(eq(s.invoices.id, inv.id));
  }
}

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

export async function createInvoice(tx: Executor, actor: Actor, input: z.infer<typeof invoiceCreate>) {
  requirePerm(actor, 'invoice.manage');
  const [sc] = await tx.select().from(s.paymentSchedules).where(and(eq(s.paymentSchedules.id, input.paymentScheduleId), eq(s.paymentSchedules.orgId, actor.orgId)));
  if (!sc) throw notFound('Payment milestone');
  const p = await getVisible<Project>(tx, actor, 'project', sc.projectId, { raw: true });
  const [existing] = await tx.select({ number: s.invoices.number }).from(s.invoices).where(and(eq(s.invoices.paymentScheduleId, sc.id), ne(s.invoices.status, 'cancelled')));
  if (existing) throw ruleViolation(`Invoice ${existing.number} already exists for this milestone`);
  const total = sc.amountDue;
  const tax = p.contractValue > 0 ? Math.round((total * (p.contractValue - p.contractNet)) / p.contractValue) : 0;
  const number = await nextNumber(tx, actor.orgId, 'invoice');
  const [inv] = await tx.insert(s.invoices).values({
    orgId: actor.orgId, number, projectId: p.id, accountId: p.accountId, paymentScheduleId: sc.id, issueDate: input.issueDate,
    dueDate: input.dueDate ?? sc.dueDate ?? addDaysIso(input.issueDate, 15), taxable: total - tax, tax, total, amountPaid: sc.amountReceived,
    status: sc.amountReceived >= total ? 'paid' : sc.amountReceived > 0 ? 'partially_paid' : 'issued', createdBy: actor.userId, updatedBy: actor.userId,
  } as any).returning();
  if (sc.status === 'pending') await tx.update(s.paymentSchedules).set({ status: 'due', dueDate: inv.dueDate }).where(eq(s.paymentSchedules.id, sc.id));
  await audit(tx, actor, { action: 'invoice.issue', recordType: 'invoice', recordId: inv.id, after: { number, total, tax, milestone: sc.name } });
  return inv;
}

export async function cancelInvoice(tx: Executor, actor: Actor, id: string, reason: string) {
  requirePerm(actor, 'invoice.manage');
  const inv = await getVisible<typeof s.invoices.$inferSelect>(tx, actor, 'invoice', id, { raw: true });
  if (inv.amountPaid > 0) throw ruleViolation('An invoice with payments cannot be cancelled; issue a credit through a refund');
  if (!reason?.trim()) throw ruleViolation('A reason is required');
  const updated = await updateVersioned(tx, s.invoices, id, undefined, { status: 'cancelled', cancelReason: reason }, actor);
  await audit(tx, actor, { action: 'invoice.cancel', recordType: 'invoice', recordId: id, before: { status: inv.status }, after: { status: 'cancelled' }, reason });
  return updated;
}

// ---------------------------------------------------------------------------
// Payments: recorded → verified by a different person → allocated
// ---------------------------------------------------------------------------

export async function recordPayment(tx: Executor, actor: Actor, input: z.infer<typeof paymentRecord>) {
  requirePerm(actor, 'payment.record');
  if (actor.kind !== 'internal') throw forbidden();
  const p = await getVisible<Project>(tx, actor, 'project', input.projectId, { raw: true });
  if (p.status === 'cancelled') throw ruleViolation('Project is cancelled');
  if (input.paymentScheduleId) {
    const [sc] = await tx.select().from(s.paymentSchedules).where(eq(s.paymentSchedules.id, input.paymentScheduleId));
    if (!sc || sc.projectId !== p.id) throw badRequest('Milestone does not belong to this project');
  }
  if (input.invoiceId) {
    const [inv] = await tx.select().from(s.invoices).where(eq(s.invoices.id, input.invoiceId));
    if (!inv || inv.projectId !== p.id) throw badRequest('Invoice does not belong to this project');
  }
  if (input.receiptDocumentId) {
    const [d] = await tx.select().from(s.documents).where(eq(s.documents.id, input.receiptDocumentId));
    if (!d || d.recordType !== 'project' || d.recordId !== p.id) throw badRequest('Upload the receipt to this project first');
  }
  if (input.paymentDate > new Date().toISOString().slice(0, 10)) throw ruleViolation('Payment date cannot be in the future');
  const number = await nextNumber(tx, actor.orgId, 'payment');
  const [pay] = await tx.insert(s.payments).values({
    orgId: actor.orgId, number, projectId: p.id, accountId: p.accountId, invoiceId: input.invoiceId ?? null, paymentScheduleId: input.paymentScheduleId ?? null,
    amount: input.amount, paymentDate: input.paymentDate, method: input.method, transactionRef: input.transactionRef.trim(), bankRef: input.bankRef ?? null,
    receiptDocumentId: input.receiptDocumentId ?? null, status: 'pending_verification', source: 'manual', reconciled: false, notes: input.notes ?? null,
    createdBy: actor.userId, updatedBy: actor.userId,
  } as any).returning();
  await audit(tx, actor, { action: 'payment.record', recordType: 'payment', recordId: pay.id, after: { number, amount: pay.amount, method: pay.method, transactionRef: pay.transactionRef, projectId: p.id } });
  await logActivity(tx, actor, { recordType: 'project', recordId: p.id, type: 'system', subject: `Payment ${number} recorded (${formatINR(pay.amount)}) – pending verification` });
  await emit(tx, actor, 'payment.recorded', { recordType: 'payment', recordId: pay.id, payload: { number, amountFormatted: formatINR(pay.amount), projectId: p.id } });
  return pay;
}

/** Default allocation: the payment's milestone first, then the earliest outstanding milestones. */
async function defaultAllocations(tx: Executor, pay: Payment) {
  const schedules = await tx.select().from(s.paymentSchedules).where(and(eq(s.paymentSchedules.projectId, pay.projectId), ne(s.paymentSchedules.status, 'reversed'))).orderBy(asc(s.paymentSchedules.sequence));
  const ordered = [...schedules.filter((x) => x.id === pay.paymentScheduleId), ...schedules.filter((x) => x.id !== pay.paymentScheduleId)];
  let left = pay.amount;
  const out: { paymentScheduleId: string; amount: number }[] = [];
  for (const sc of ordered) {
    if (left <= 0) break;
    const open = sc.amountDue - sc.amountReceived;
    if (open <= 0) continue;
    const a = Math.min(open, left);
    out.push({ paymentScheduleId: sc.id, amount: a });
    left -= a;
  }
  if (left > 0) throw ruleViolation(`Payment exceeds the project’s outstanding balance by ${formatINR(left)}. Raise a variation or reject the payment.`);
  return out;
}

export async function verifyPayment(tx: Executor, actor: Actor, id: string, decision: 'verify' | 'reject', note: string | null | undefined, allocations?: { paymentScheduleId: string; amount: number }[], version?: number) {
  requirePerm(actor, 'payment.verify');
  const pay = await getVisible<Payment>(tx, actor, 'payment', id, { raw: true });
  if (pay.createdBy === actor.userId) throw forbidden('A payment must be verified by someone other than the person who recorded it');
  if (decision === 'reject') {
    if (!note?.trim()) throw ruleViolation('A reason is required to reject a payment');
    const updated = await applyTransition(tx, actor, 'payment', { ...pay, version: version ?? pay.version }, 'reject', { system: true, reason: note, extra: { rejectionReason: note, verifiedBy: actor.userId, verifiedAt: new Date() } });
    await closeTasksFor(tx, actor, 'payment', id);
    return updated;
  }
  const allocs = allocations?.length ? allocations : await defaultAllocations(tx, pay);
  const sum = allocs.reduce((a, x) => a + x.amount, 0);
  if (sum !== pay.amount) throw ruleViolation(`Allocations (${formatINR(sum)}) must equal the payment amount (${formatINR(pay.amount)})`);
  const updated = await applyTransition(tx, actor, 'payment', { ...pay, version: version ?? pay.version }, 'verify', { system: true, comment: note, extra: { verifiedBy: actor.userId, verifiedAt: new Date(), verificationNote: note ?? null } });
  for (const a of allocs) {
    const [sc] = await tx.select().from(s.paymentSchedules).where(eq(s.paymentSchedules.id, a.paymentScheduleId)).for('update');
    if (!sc || sc.projectId !== pay.projectId) throw badRequest('Allocation milestone does not belong to this project');
    if (a.amount > sc.amountDue - sc.amountReceived) throw ruleViolation(`Allocation to “${sc.name}” exceeds its outstanding amount`);
    await applyAllocation(tx, actor, pay.id, sc, a.amount, pay.invoiceId);
  }
  await closeTasksFor(tx, actor, 'payment', id);
  await recalcCommission(tx, actor, pay.projectId, { type: 'payment', id: pay.id });
  await emit(tx, actor, 'payment.verified', { recordType: 'payment', recordId: id, payload: { number: pay.number, accountId: pay.accountId, amountFormatted: formatINR(pay.amount) } });
  return updated;
}

export async function reconcilePayment(tx: Executor, actor: Actor, id: string, input: z.infer<typeof reconciliationInput>) {
  requirePerm(actor, 'payment.reconcile');
  const pay = await getVisible<Payment>(tx, actor, 'payment', id, { raw: true });
  if (pay.status !== 'verified') throw ruleViolation('Only verified payments can be reconciled');
  const difference = input.bankAmount - pay.amount;
  const status = difference === 0 ? 'matched' : 'mismatch';
  const [rec] = await tx.insert(s.paymentReconciliations).values({ orgId: actor.orgId, paymentId: id, statementRef: input.statementRef, bankDate: input.bankDate, bankAmount: input.bankAmount, status, difference, notes: input.notes ?? null, matchedBy: actor.userId, matchedAt: new Date() }).returning();
  if (status === 'matched') await tx.update(s.payments).set({ reconciled: true, updatedAt: new Date() }).where(eq(s.payments.id, id));
  await audit(tx, actor, { action: `payment.reconcile_${status}`, recordType: 'payment', recordId: id, after: { statementRef: input.statementRef, bankAmount: input.bankAmount, difference } });
  return rec;
}

// ---------------------------------------------------------------------------
// Refunds & reversals (approval → processed as a negative payment)
// ---------------------------------------------------------------------------

export async function requestRefund(tx: Executor, actor: Actor, paymentId: string, amount: number, reason: string) {
  requirePerm(actor, 'refund.request');
  const pay = await getVisible<Payment>(tx, actor, 'payment', paymentId, { raw: true });
  if (pay.status !== 'verified') throw ruleViolation('Only verified payments can be refunded');
  const [{ c }] = await tx.select({ c: sql<number>`coalesce(sum(amount), 0)::bigint` }).from(s.refunds).where(and(eq(s.refunds.paymentId, paymentId), inArray(s.refunds.status, ['pending_approval', 'approved', 'processed'])));
  const available = pay.amount - Number(c);
  if (amount > available) throw ruleViolation(`Only ${formatINR(available)} of this payment can still be refunded`);
  const number = await nextNumber(tx, actor.orgId, 'refund');
  const [r] = await tx.insert(s.refunds).values({ orgId: actor.orgId, number, paymentId, projectId: pay.projectId, amount, reason, status: 'pending_approval', createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  const routing = await getSetting(tx, actor.orgId, 'approval_routing');
  await requestApproval(tx, actor, { type: 'refund', recordType: 'refund', recordId: r.id, amount, title: `Refund ${number} of ${formatINR(amount)} against ${pay.number}`, summary: reason, levels: routing.refund });
  await audit(tx, actor, { action: 'refund.request', recordType: 'refund', recordId: r.id, after: { number, amount, paymentId }, reason });
  return r;
}

registerApprovalHandler('refund', {
  async onApproved(tx, actor, req) {
    await tx.update(s.refunds).set({ status: 'approved', approvedBy: actor.userId, approvedAt: new Date(), updatedAt: new Date() }).where(eq(s.refunds.id, req.recordId));
    await audit(tx, actor, { action: 'refund.approved', recordType: 'refund', recordId: req.recordId, reason: `Approved via ${req.number}` });
  },
  async onRejected(tx, actor, req, comment) {
    await tx.update(s.refunds).set({ status: 'rejected', updatedAt: new Date() }).where(eq(s.refunds.id, req.recordId));
    await audit(tx, actor, { action: 'refund.rejected', recordType: 'refund', recordId: req.recordId, reason: comment });
  },
});

/** Record that an approved refund was paid out: posts a reversal payment and unwinds allocations (latest first). */
export async function processRefund(tx: Executor, actor: Actor, refundId: string, processedRef: string, version?: number) {
  requirePerm(actor, 'refund.approve');
  const r = await getVisible<typeof s.refunds.$inferSelect>(tx, actor, 'refund', refundId, { raw: true });
  if (r.status !== 'approved') throw ruleViolation('Only approved refunds can be processed');
  const [pay] = await tx.select().from(s.payments).where(eq(s.payments.id, r.paymentId)).for('update');
  const number = await nextNumber(tx, actor.orgId, 'payment');
  const [rev] = await tx.insert(s.payments).values({
    orgId: actor.orgId, number, projectId: pay.projectId, accountId: pay.accountId, invoiceId: pay.invoiceId, paymentScheduleId: pay.paymentScheduleId,
    amount: -r.amount, paymentDate: new Date().toISOString().slice(0, 10), method: pay.method, transactionRef: `REFUND:${r.number}:${processedRef}`,
    status: 'verified', source: 'refund', reversalOfId: pay.id, verifiedBy: actor.userId, verifiedAt: new Date(), verificationNote: r.reason, reconciled: false,
    createdBy: actor.userId, updatedBy: actor.userId,
  } as any).returning();
  const allocs = await tx.select({ a: s.paymentAllocations, seq: s.paymentSchedules.sequence }).from(s.paymentAllocations)
    .innerJoin(s.paymentSchedules, eq(s.paymentSchedules.id, s.paymentAllocations.paymentScheduleId)).where(eq(s.paymentAllocations.paymentId, pay.id));
  const net = new Map<string, { amount: number; seq: number }>();
  for (const x of allocs) net.set(x.a.paymentScheduleId, { amount: (net.get(x.a.paymentScheduleId)?.amount ?? 0) + x.a.amount, seq: x.seq });
  const prior = await tx.select({ a: s.paymentAllocations }).from(s.paymentAllocations).innerJoin(s.payments, eq(s.payments.id, s.paymentAllocations.paymentId)).where(eq(s.payments.reversalOfId, pay.id));
  for (const x of prior) { const e = net.get(x.a.paymentScheduleId); if (e) e.amount += x.a.amount; }
  let left = r.amount;
  for (const [scheduleId, v] of [...net.entries()].sort((a, b) => b[1].seq - a[1].seq)) {
    if (left <= 0) break;
    const take = Math.min(v.amount, left);
    if (take <= 0) continue;
    const [sc] = await tx.select().from(s.paymentSchedules).where(eq(s.paymentSchedules.id, scheduleId)).for('update');
    await applyAllocation(tx, actor, rev.id, sc, -take, pay.invoiceId);
    left -= take;
  }
  if (left > 0) throw ruleViolation('Refund exceeds the amount allocated from this payment');
  await updateVersioned(tx, s.refunds, r.id, version, { status: 'processed', processedRef, processedAt: new Date(), reversalPaymentId: rev.id }, actor);
  const [{ refunded }] = await tx.select({ refunded: sql<number>`coalesce(-sum(amount), 0)::bigint` }).from(s.payments).where(eq(s.payments.reversalOfId, pay.id));
  if (Number(refunded) >= pay.amount) {
    await applyTransition(tx, actor, 'payment', pay, 'reverse', { system: true, authorized: true, reason: `Fully refunded via ${r.number}`, extra: { reversedById: rev.id } });
  }
  await audit(tx, actor, { action: 'refund.processed', recordType: 'refund', recordId: r.id, after: { reversalPayment: number, amount: -r.amount, processedRef } });
  await recalcCommission(tx, actor, pay.projectId, { type: 'refund', id: r.id });
  return rev;
}

export async function projectFinance(tx: Executor, actor: Actor, projectId: string) {
  const p = await getVisible<Project>(tx, actor, 'project', projectId);
  if (actor.kind === 'partner') throw forbidden();
  const [schedules, invoices, payments] = await Promise.all([
    tx.select().from(s.paymentSchedules).where(eq(s.paymentSchedules.projectId, p.id)).orderBy(asc(s.paymentSchedules.sequence)),
    tx.select().from(s.invoices).where(eq(s.invoices.projectId, p.id)),
    tx.select().from(s.payments).where(eq(s.payments.projectId, p.id)),
  ]);
  const active = schedules.filter((x) => x.status !== 'reversed');
  const due = active.reduce((a, x) => a + x.amountDue, 0);
  const collected = active.reduce((a, x) => a + x.amountReceived, 0);
  return {
    project: { id: p.id, number: p.number, contractValue: p.contractValue },
    schedules, invoices,
    payments: actor.kind === 'customer' ? payments.filter((x) => x.status !== 'rejected').map((x) => ({ ...x, notes: undefined, verificationNote: undefined })) : payments,
    totals: { due, collected, outstanding: due - collected, pendingVerification: payments.filter((x) => x.status === 'pending_verification').reduce((a, x) => a + x.amount, 0) },
  };
}
