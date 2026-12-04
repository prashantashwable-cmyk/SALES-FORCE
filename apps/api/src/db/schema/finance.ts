import { sql } from 'drizzle-orm';
import { date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid, boolean } from 'drizzle-orm/pg-core';
import { audited, money, pk, ts, versioned } from './_common';
import { documents } from './core';
import { accounts } from './crm';
import { partnerAgreements, partners } from './partners';
import { projects } from './projects';

export const paymentSchedules = pgTable('payment_schedules', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  milestoneKey: text('milestone_key').notNull(),
  name: text('name').notNull(),
  sequence: integer('sequence').notNull(),
  percentageBps: integer('percentage_bps').notNull(),
  amountDue: money('amount_due').notNull(),
  amountReceived: money('amount_received').notNull().default(0), // verified, net of reversals (maintained by finance service)
  dueDate: date('due_date', { mode: 'string' }),
  status: text('status').notNull().default('pending'),
  disputeReason: text('dispute_reason'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('payment_schedule_uq').on(t.projectId, t.milestoneKey), index('payment_schedule_status_idx').on(t.orgId, t.status, t.dueDate)]);

export const invoices = pgTable('invoices', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  paymentScheduleId: uuid('payment_schedule_id').references(() => paymentSchedules.id),
  issueDate: date('issue_date', { mode: 'string' }).notNull(),
  dueDate: date('due_date', { mode: 'string' }),
  taxable: money('taxable').notNull(),
  tax: money('tax').notNull(),
  total: money('total').notNull(),
  amountPaid: money('amount_paid').notNull().default(0),
  status: text('status').notNull().default('issued'), // issued | partially_paid | paid | cancelled
  cancelReason: text('cancel_reason'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('invoices_number_uq').on(t.orgId, t.number), index('invoices_project_idx').on(t.projectId)]);

/**
 * Received payments. Posted financial rows are never deleted (trigger) — reversals are new
 * rows with negative amounts referencing the original. Duplicate transaction references are
 * rejected by a unique index.
 */
export const payments = pgTable('payments', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  invoiceId: uuid('invoice_id').references(() => invoices.id),
  paymentScheduleId: uuid('payment_schedule_id').references(() => paymentSchedules.id),
  amount: money('amount').notNull(),
  paymentDate: date('payment_date', { mode: 'string' }).notNull(),
  method: text('method').notNull(), // bank_transfer | upi | cheque | cash | card | gateway
  transactionRef: text('transaction_ref').notNull(),
  bankRef: text('bank_ref'),
  receiptDocumentId: uuid('receipt_document_id').references(() => documents.id),
  status: text('status').notNull().default('pending_verification'),
  source: text('source').notNull().default('manual'), // manual | gateway_webhook
  verifiedBy: uuid('verified_by'),
  verifiedAt: ts('verified_at'),
  verificationNote: text('verification_note'),
  rejectionReason: text('rejection_reason'),
  reversalOfId: uuid('reversal_of_id'),
  reversedById: uuid('reversed_by_id'),
  reconciled: boolean('reconciled').notNull().default(false),
  notes: text('notes'),
  ...audited(),
  ...versioned(),
}, (t) => [
  uniqueIndex('payments_number_uq').on(t.orgId, t.number),
  uniqueIndex('payments_txn_ref_uq').on(t.orgId, t.method, sql`lower(${t.transactionRef})`).where(sql`${t.reversalOfId} is null and ${t.status} <> 'rejected'`),
  index('payments_project_idx').on(t.projectId, t.status),
]);

/** Verified payment amounts allocated to schedule milestones (negative rows for reversals). Append-only. */
export const paymentAllocations = pgTable('payment_allocations', {
  id: pk(),
  paymentId: uuid('payment_id').notNull().references(() => payments.id),
  paymentScheduleId: uuid('payment_schedule_id').notNull().references(() => paymentSchedules.id),
  invoiceId: uuid('invoice_id').references(() => invoices.id),
  amount: money('amount').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
}, (t) => [index('payment_allocations_payment_idx').on(t.paymentId), index('payment_allocations_schedule_idx').on(t.paymentScheduleId)]);

export const paymentReconciliations = pgTable('payment_reconciliations', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  paymentId: uuid('payment_id').references(() => payments.id),
  payoutId: uuid('payout_id'),
  statementRef: text('statement_ref').notNull(),
  bankDate: date('bank_date', { mode: 'string' }).notNull(),
  bankAmount: money('bank_amount').notNull(),
  status: text('status').notNull(), // matched | mismatch
  difference: money('difference').notNull().default(0),
  notes: text('notes'),
  matchedBy: uuid('matched_by').notNull(),
  matchedAt: ts('matched_at').notNull().defaultNow(),
}, (t) => [index('payment_recon_payment_idx').on(t.paymentId), index('payment_recon_payout_idx').on(t.payoutId)]);

export const refunds = pgTable('refunds', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  paymentId: uuid('payment_id').notNull().references(() => payments.id),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  amount: money('amount').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('requested'), // requested | approved | processed | rejected
  approvedBy: uuid('approved_by'),
  approvedAt: ts('approved_at'),
  processedRef: text('processed_ref'),
  processedAt: ts('processed_at'),
  reversalPaymentId: uuid('reversal_payment_id'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('refunds_number_uq').on(t.orgId, t.number)]);

/** Commission terms from a partner agreement, or a project-specific exception. Never edited once active: retire and replace. */
export const commissionRules = pgTable('commission_rules', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  name: text('name').notNull(),
  partnerId: uuid('partner_id').references(() => partners.id), // null = default rule
  partnerAgreementId: uuid('partner_agreement_id').references(() => partnerAgreements.id),
  projectId: uuid('project_id').references(() => projects.id), // project-specific exception
  type: text('type').notNull(), // percentage | fixed | milestone
  basis: text('basis').notNull().default('collected_amount'),
  rateBps: integer('rate_bps'),
  fixedAmount: money('fixed_amount'),
  fixedTrigger: text('fixed_trigger'),
  milestoneRates: jsonb('milestone_rates'),
  basisExcludesTax: boolean('basis_excludes_tax').notNull().default(true),
  taxRateBps: integer('tax_rate_bps').notNull().default(0),
  effectiveFrom: date('effective_from', { mode: 'string' }).notNull(),
  effectiveTo: date('effective_to', { mode: 'string' }),
  status: text('status').notNull().default('draft'), // draft | active | retired
  approvedBy: uuid('approved_by'),
  approvedAt: ts('approved_at'),
  ...audited(),
  ...versioned(),
}, (t) => [index('commission_rules_partner_idx').on(t.partnerId, t.status), index('commission_rules_project_idx').on(t.projectId)]);

export const commissionStatements = pgTable('commission_statements', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  periodStart: date('period_start', { mode: 'string' }).notNull(),
  periodEnd: date('period_end', { mode: 'string' }).notNull(),
  totalAmount: money('total_amount').notNull(),
  totalTax: money('total_tax').notNull(),
  totalPayable: money('total_payable').notNull(),
  status: text('status').notNull().default('draft'),
  reviewedBy: uuid('reviewed_by'),
  reviewedAt: ts('reviewed_at'),
  approvedBy: uuid('approved_by'),
  approvedAt: ts('approved_at'),
  disputeReason: text('dispute_reason'),
  paidAt: ts('paid_at'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('commission_statements_number_uq').on(t.orgId, t.number), index('commission_statements_partner_idx').on(t.partnerId, t.status)]);

/**
 * Permanent commission ledger. Amount/basis columns are immutable (trigger); a correction is
 * a new adjustment/reversal row. Status moves along the release process only.
 */
export const commissionLedger = pgTable('commission_ledger', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  ruleId: uuid('rule_id').notNull().references(() => commissionRules.id),
  entryType: text('entry_type').notNull(), // accrual | reversal | adjustment
  triggerType: text('trigger_type').notNull(), // payment_verified | payment_reversed | refund | manual_adjustment | recalculation
  triggerId: uuid('trigger_id'),
  basisAmount: money('basis_amount').notNull(),
  rateBps: integer('rate_bps'),
  amount: money('amount').notNull(),
  taxAmount: money('tax_amount').notNull().default(0),
  calcSnapshot: jsonb('calc_snapshot').notNull(), // full computation inputs + outputs for traceability
  status: text('status').notNull().default('accrued'), // not_eligible | accrued | under_review | approved | payable | paid | reversed | disputed
  statementId: uuid('statement_id').references(() => commissionStatements.id),
  note: text('note'),
  createdAt: ts('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [index('commission_ledger_project_idx').on(t.projectId), index('commission_ledger_partner_idx').on(t.partnerId, t.status), index('commission_ledger_statement_idx').on(t.statementId)]);

/** Settlement with a partner: to_partner (AIEC pays partner net of commission) or from_partner (partner remits commission). */
export const partnerPayouts = pgTable('partner_payouts', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  projectId: uuid('project_id').references(() => projects.id),
  statementId: uuid('statement_id').references(() => commissionStatements.id),
  direction: text('direction').notNull(), // to_partner | from_partner
  grossAmount: money('gross_amount').notNull(),
  commissionDeducted: money('commission_deducted').notNull().default(0),
  netAmount: money('net_amount').notNull(),
  status: text('status').notNull().default('pending'), // pending | paid | reconciled | cancelled
  paymentRef: text('payment_ref'),
  paidAt: ts('paid_at'),
  reconciledAt: ts('reconciled_at'),
  notes: text('notes'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('partner_payouts_number_uq').on(t.orgId, t.number), index('partner_payouts_partner_idx').on(t.partnerId)]);
