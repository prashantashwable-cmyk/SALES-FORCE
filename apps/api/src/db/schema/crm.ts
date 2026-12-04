import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { audited, money, pk, softDelete, ts, versioned } from './_common';
import { documents, organizations, users } from './core';

// ---------------------------------------------------------------------------
// Accounts, contacts, sites
// ---------------------------------------------------------------------------

export const accounts = pgTable('accounts', {
  id: pk(),
  orgId: uuid('org_id').notNull().references(() => organizations.id),
  number: text('number').notNull(),
  name: text('name').notNull(),
  category: text('category').notNull(), // picklist customer_category
  phone: text('phone'),
  email: text('email'),
  gstin: text('gstin'),
  billingAddress: text('billing_address'),
  city: text('city'),
  state: text('state'),
  pincode: text('pincode'),
  ownerId: uuid('owner_id').references(() => users.id),
  notes: text('notes'),
  ...audited(),
  ...versioned(),
  ...softDelete(),
}, (t) => [
  uniqueIndex('accounts_number_uq').on(t.orgId, t.number),
  index('accounts_owner_idx').on(t.ownerId),
  index('accounts_name_idx').on(sql`lower(${t.name})`),
  index('accounts_phone_idx').on(t.phone),
]);

export const contacts = pgTable('contacts', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  name: text('name').notNull(),
  designation: text('designation'),
  mobile: text('mobile'),
  email: text('email'),
  isPrimary: boolean('is_primary').notNull().default(false),
  /** When set, this contact can sign in to the customer portal as this user. */
  userId: uuid('user_id').references(() => users.id),
  ...audited(),
  ...versioned(),
  ...softDelete(),
}, (t) => [index('contacts_account_idx').on(t.accountId), index('contacts_user_idx').on(t.userId), index('contacts_mobile_idx').on(t.mobile)]);

export const sites = pgTable('sites', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  name: text('name').notNull(),
  address: text('address').notNull(),
  city: text('city'),
  state: text('state'),
  pincode: text('pincode'),
  latitude: numeric('latitude', { precision: 9, scale: 6 }),
  longitude: numeric('longitude', { precision: 9, scale: 6 }),
  buildingType: text('building_type'),
  floors: integer('floors'),
  ...audited(),
  ...versioned(),
  ...softDelete(),
}, (t) => [index('sites_account_idx').on(t.accountId)]);

// ---------------------------------------------------------------------------
// Leads & opportunities
// ---------------------------------------------------------------------------

export const leads = pgTable('leads', {
  id: pk(),
  orgId: uuid('org_id').notNull().references(() => organizations.id),
  number: text('number').notNull(),
  status: text('status').notNull().default('new'),
  customerName: text('customer_name').notNull(),
  mobile: text('mobile').notNull(),
  altMobile: text('alt_mobile'),
  email: text('email'),
  customerType: text('customer_type').notNull(),
  buildingName: text('building_name'),
  siteAddress: text('site_address'),
  city: text('city'),
  state: text('state'),
  pincode: text('pincode'),
  latitude: numeric('latitude', { precision: 9, scale: 6 }),
  longitude: numeric('longitude', { precision: 9, scale: 6 }),
  source: text('source').notNull(),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  elevatorCategory: text('elevator_category'),
  floors: integer('floors'),
  liftsRequired: integer('lifts_required'),
  estimatedBudget: money('estimated_budget'),
  expectedPurchaseDate: date('expected_purchase_date', { mode: 'string' }),
  requirements: text('requirements'),
  notes: text('notes'),
  nextAction: text('next_action'),
  nextFollowUpAt: ts('next_follow_up_at'),
  priority: text('priority').notNull().default('medium'),
  lostReason: text('lost_reason'),
  holdReason: text('hold_reason'),
  accountId: uuid('account_id').references(() => accounts.id),
  contactId: uuid('contact_id').references(() => contacts.id),
  siteId: uuid('site_id').references(() => sites.id),
  opportunityId: uuid('opportunity_id'),
  possibleDuplicateOf: uuid('possible_duplicate_of'),
  duplicateReviewStatus: text('duplicate_review_status'), // pending | not_duplicate | merged
  lastActivityAt: ts('last_activity_at'),
  firstContactedAt: ts('first_contacted_at'),
  assignedAt: ts('assigned_at'),
  qualifiedAt: ts('qualified_at'),
  closedAt: ts('closed_at'),
  ...audited(),
  ...versioned(),
  ...softDelete(),
}, (t) => [
  uniqueIndex('leads_number_uq').on(t.orgId, t.number),
  index('leads_owner_status_idx').on(t.ownerId, t.status),
  index('leads_status_idx').on(t.orgId, t.status),
  index('leads_mobile_idx').on(t.mobile),
  index('leads_followup_idx').on(t.nextFollowUpAt),
]);

export const opportunities = pgTable('opportunities', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  name: text('name').notNull(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  leadId: uuid('lead_id').references(() => leads.id),
  siteId: uuid('site_id').references(() => sites.id),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  stage: text('stage').notNull().default('qualification'), // qualification | survey | quotation | negotiation | partner_selection | closed_won | closed_lost
  amount: money('amount'),
  expectedCloseDate: date('expected_close_date', { mode: 'string' }),
  probability: integer('probability'),
  elevatorCategory: text('elevator_category'),
  liftsRequired: integer('lifts_required'),
  acceptedQuotationId: uuid('accepted_quotation_id'),
  selectedPartnerId: uuid('selected_partner_id'),
  lostReason: text('lost_reason'),
  closedAt: ts('closed_at'),
  ...audited(),
  ...versioned(),
  ...softDelete(),
}, (t) => [uniqueIndex('opps_number_uq').on(t.orgId, t.number), index('opps_account_idx').on(t.accountId), index('opps_owner_idx').on(t.ownerId)]);

// ---------------------------------------------------------------------------
// Site surveys
// ---------------------------------------------------------------------------

export const surveys = pgTable('surveys', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  leadId: uuid('lead_id').references(() => leads.id),
  opportunityId: uuid('opportunity_id').references(() => opportunities.id),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  siteId: uuid('site_id').notNull().references(() => sites.id),
  surveyorId: uuid('surveyor_id').references(() => users.id),
  requestedBy: uuid('requested_by'),
  scheduledAt: ts('scheduled_at'),
  status: text('status').notNull().default('scheduled'),
  startedAt: ts('started_at'),
  submittedAt: ts('submitted_at'),
  /** Configurable report fields (building type, lift location, shaft, pit/overhead, electrical, access…). */
  report: jsonb('report'),
  readinessStatus: text('readiness_status'), // ready | ready_with_conditions | not_ready (surveyor assessment — NOT a technical certification)
  observations: text('observations'),
  latitude: numeric('latitude', { precision: 9, scale: 6 }),
  longitude: numeric('longitude', { precision: 9, scale: 6 }),
  submissionAttestation: text('submission_attestation'),
  reviewedBy: uuid('reviewed_by'),
  reviewedAt: ts('reviewed_at'),
  reviewComment: text('review_comment'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('surveys_number_uq').on(t.orgId, t.number), index('surveys_surveyor_idx').on(t.surveyorId, t.status), index('surveys_opp_idx').on(t.opportunityId)]);

export const surveyMeasurements = pgTable('survey_measurements', {
  id: pk(),
  surveyId: uuid('survey_id').notNull().references(() => surveys.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  label: text('label').notNull(),
  value: numeric('value', { precision: 12, scale: 3 }),
  unit: text('unit'),
  notes: text('notes'),
}, (t) => [uniqueIndex('survey_measure_uq').on(t.surveyId, t.key)]);

export const surveyEvidence = pgTable('survey_evidence', {
  id: pk(),
  surveyId: uuid('survey_id').notNull().references(() => surveys.id),
  documentId: uuid('document_id').notNull().references(() => documents.id),
  category: text('category').notNull(),
  caption: text('caption'),
  capturedAt: ts('captured_at'),
  latitude: numeric('latitude', { precision: 9, scale: 6 }),
  longitude: numeric('longitude', { precision: 9, scale: 6 }),
  userId: uuid('user_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('survey_evidence_idx').on(t.surveyId), uniqueIndex('survey_evidence_doc_uq').on(t.documentId)]);

// ---------------------------------------------------------------------------
// Catalogue & quotations
// ---------------------------------------------------------------------------

export const productCatalog = pgTable('product_catalog', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  sku: text('sku').notNull(),
  name: text('name').notNull(),
  category: text('category').notNull(), // elevator | material | installation | transport | service | other
  elevatorCategory: text('elevator_category'),
  description: text('description'),
  unit: text('unit').notNull().default('nos'),
  unitPrice: money('unit_price').notNull(),
  unitCost: money('unit_cost'),
  taxRateBps: integer('tax_rate_bps').notNull(),
  hsnSac: text('hsn_sac'),
  active: boolean('active').notNull().default(true),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('product_sku_uq').on(t.orgId, t.sku)]);

export const productConfigurations = pgTable('product_configurations', {
  id: pk(),
  productId: uuid('product_id').notNull().references(() => productCatalog.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  label: text('label').notNull(),
  options: jsonb('options').notNull(), // [{ value, label, priceDelta }]
  required: boolean('required').notNull().default(false),
}, (t) => [uniqueIndex('product_config_uq').on(t.productId, t.key)]);

export const quotations = pgTable('quotations', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  title: text('title').notNull(),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  leadId: uuid('lead_id').references(() => leads.id),
  siteId: uuid('site_id').references(() => sites.id),
  surveyId: uuid('survey_id').references(() => surveys.id),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  partnerProposalId: uuid('partner_proposal_id'),
  status: text('status').notNull().default('draft'),
  currentVersionNo: integer('current_version_no').notNull().default(1),
  validUntil: date('valid_until', { mode: 'string' }),
  grandTotal: money('grand_total').notNull().default(0), // denormalised from current version for lists/dashboards
  sentAt: ts('sent_at'),
  viewedAt: ts('viewed_at'),
  decidedAt: ts('decided_at'),
  decisionBy: uuid('decision_by'),
  decisionNote: text('decision_note'),
  supersededById: uuid('superseded_by_id'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('quotations_number_uq').on(t.orgId, t.number), index('quotations_opp_idx').on(t.opportunityId), index('quotations_status_idx').on(t.orgId, t.status)]);

/** Every revision is a new immutable version once submitted. */
export const quotationVersions = pgTable('quotation_versions', {
  id: pk(),
  quotationId: uuid('quotation_id').notNull().references(() => quotations.id),
  versionNo: integer('version_no').notNull(),
  status: text('status').notNull().default('draft'), // draft | submitted | approved | sent | superseded | accepted | rejected
  specs: jsonb('specs').notNull(), // elevator category, floors, stops, capacity, door config, operation, finish…
  terms: jsonb('terms').notNull(), // delivery, exclusions, warranty, commercial conditions
  paymentSchedule: jsonb('payment_schedule').notNull(), // [{ name, percentageBps, dueDays }]
  headerDiscount: money('header_discount').notNull().default(0),
  discountMode: text('discount_mode').notNull().default('before_tax'),
  subtotal: money('subtotal').notNull().default(0),
  discountTotal: money('discount_total').notNull().default(0),
  taxTotal: money('tax_total').notNull().default(0),
  grandTotal: money('grand_total').notNull().default(0),
  costTotal: money('cost_total').notNull().default(0),
  marginBps: integer('margin_bps'),
  approvalExceptions: jsonb('approval_exceptions'),
  changeSummary: text('change_summary'),
  lockedAt: ts('locked_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('quotation_version_uq').on(t.quotationId, t.versionNo)]);

export const quotationItems = pgTable('quotation_items', {
  id: pk(),
  versionId: uuid('version_id').notNull().references(() => quotationVersions.id, { onDelete: 'cascade' }),
  productId: uuid('product_id').references(() => productCatalog.id),
  description: text('description').notNull(),
  category: text('category'),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  unit: text('unit'),
  unitPrice: money('unit_price').notNull(),
  unitCost: money('unit_cost'),
  lineDiscount: money('line_discount').notNull().default(0),
  taxRateBps: integer('tax_rate_bps').notNull(),
  taxable: money('taxable').notNull(),
  tax: money('tax').notNull(),
  total: money('total').notNull(),
  sort: integer('sort').notNull().default(0),
}, (t) => [index('quotation_items_version_idx').on(t.versionId)]);
