import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, jsonb, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { audited, money, pk, softDelete, ts, versioned } from './_common';
import { documents, organizations, users } from './core';
import { opportunities, quotations } from './crm';

export const partnerTiers = pgTable('partner_tiers', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  key: text('key').notNull(),
  name: text('name').notNull(),
  rank: integer('rank').notNull(),
  /** Measurable eligibility criteria used by the tier evaluation. */
  minCompletedProjects: integer('min_completed_projects').notNull().default(0),
  minOnTimeBps: integer('min_on_time_bps').notNull().default(0),
  minInspectionPassBps: integer('min_inspection_pass_bps').notNull().default(0),
  maxComplaintBps: integer('max_complaint_bps'),
  description: text('description'),
  ...audited(),
}, (t) => [uniqueIndex('partner_tiers_uq').on(t.orgId, t.key)]);

export const partners = pgTable('partners', {
  id: pk(),
  orgId: uuid('org_id').notNull().references(() => organizations.id),
  number: text('number').notNull(),
  companyName: text('company_name').notNull(),
  registeredAddress: text('registered_address').notNull(),
  city: text('city'),
  state: text('state'),
  pincode: text('pincode'),
  gstin: text('gstin'),
  pan: text('pan'),
  contactPerson: text('contact_person').notNull(),
  phone: text('phone').notNull(),
  email: text('email').notNull(),
  authorizedRepresentatives: jsonb('authorized_representatives'), // [{ name, designation, phone }]
  elevatorCategories: text('elevator_categories').array().notNull().default(sql`'{}'::text[]`),
  installationCapacityPerMonth: integer('installation_capacity_per_month'),
  maintenanceCapacityUnits: integer('maintenance_capacity_units'),
  experienceYears: integer('experience_years'),
  experienceSummary: text('experience_summary'),
  insuranceInfo: text('insurance_info'),
  /** Restricted: only users with partner.view_bank (or the partner's own admin) receive these fields. */
  bankAccountName: text('bank_account_name'),
  bankAccountNumber: text('bank_account_number'),
  bankIfsc: text('bank_ifsc'),
  status: text('status').notNull().default('application_submitted'),
  tierId: uuid('tier_id').references(() => partnerTiers.id),
  verifiedAt: ts('verified_at'),
  verifiedBy: uuid('verified_by'),
  suspendedReason: text('suspended_reason'),
  relationshipManagerId: uuid('relationship_manager_id').references(() => users.id),
  ...audited(),
  ...versioned(),
  ...softDelete(),
}, (t) => [uniqueIndex('partners_number_uq').on(t.orgId, t.number), index('partners_status_idx').on(t.orgId, t.status)]);

/** Links partner-company users (admins, technicians) to their partner company. */
export const partnerUserAssignments = pgTable('partner_user_assignments', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  partnerRole: text('partner_role').notNull(), // admin | technician
  active: boolean('active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.partnerId] }), index('pua_partner_idx').on(t.partnerId)]);

/** Licence/registration documents. Upload ≠ verification: only an authorised reviewer sets status=verified. */
export const partnerDocuments = pgTable('partner_documents', {
  id: pk(),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  documentId: uuid('document_id').references(() => documents.id),
  docType: text('doc_type').notNull(), // picklist partner_document_type
  referenceNumber: text('reference_number'),
  issuedOn: date('issued_on', { mode: 'string' }),
  expiresOn: date('expires_on', { mode: 'string' }),
  required: boolean('required').notNull().default(true),
  status: text('status').notNull().default('pending'), // pending | verified | rejected | expired
  verifiedBy: uuid('verified_by'),
  verifiedAt: ts('verified_at'),
  remarks: text('remarks'),
  ...audited(),
  ...versioned(),
}, (t) => [index('partner_documents_idx').on(t.partnerId), index('partner_documents_expiry_idx').on(t.expiresOn)]);

/** Verification decision history (append-only). */
export const partnerVerifications = pgTable('partner_verifications', {
  id: pk(),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  fromStatus: text('from_status'),
  toStatus: text('to_status').notNull(),
  decision: text('decision').notNull(),
  comment: text('comment'),
  decidedBy: uuid('decided_by').notNull(),
  decidedAt: ts('decided_at').notNull().defaultNow(),
}, (t) => [index('partner_verifications_idx').on(t.partnerId)]);

export const partnerServiceAreas = pgTable('partner_service_areas', {
  id: pk(),
  partnerId: uuid('partner_id').notNull().references(() => partners.id, { onDelete: 'cascade' }),
  state: text('state').notNull(),
  city: text('city'), // null = whole state
  pincodePrefix: text('pincode_prefix'),
}, (t) => [index('partner_service_areas_idx').on(t.partnerId), index('psa_lookup_idx').on(t.state, t.city)]);

export const partnerCapabilities = pgTable('partner_capabilities', {
  id: pk(),
  partnerId: uuid('partner_id').notNull().references(() => partners.id, { onDelete: 'cascade' }),
  elevatorCategory: text('elevator_category').notNull(),
  maxFloors: integer('max_floors'),
  maxCapacityKg: integer('max_capacity_kg'),
  canInstall: boolean('can_install').notNull().default(true),
  canMaintain: boolean('can_maintain').notNull().default(false),
}, (t) => [uniqueIndex('partner_capabilities_uq').on(t.partnerId, t.elevatorCategory)]);

/** Commercial agreement with a partner (commission terms live in commission_rules referencing it). */
export const partnerAgreements = pgTable('partner_agreements', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  agreementNo: text('agreement_no').notNull(),
  title: text('title').notNull(),
  startDate: date('start_date', { mode: 'string' }).notNull(),
  endDate: date('end_date', { mode: 'string' }),
  /** aiec_collects: AIEC collects from customer and pays partner net of commission. partner_collects: partner remits commission to AIEC. */
  collectionMode: text('collection_mode').notNull().default('aiec_collects'),
  status: text('status').notNull().default('draft'), // draft | active | expired | terminated
  documentId: uuid('document_id').references(() => documents.id),
  notes: text('notes'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('partner_agreements_no_uq').on(t.orgId, t.agreementNo), index('partner_agreements_partner_idx').on(t.partnerId)]);

/** Invitation + proposal from a partner for an opportunity. */
export const partnerProposals = pgTable('partner_proposals', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
  quotationId: uuid('quotation_id').references(() => quotations.id),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  status: text('status').notNull().default('invited'),
  invitedBy: uuid('invited_by'),
  invitedAt: ts('invited_at').notNull().defaultNow(),
  responseDueAt: ts('response_due_at'),
  invitationNote: text('invitation_note'),
  amount: money('amount'),
  specs: jsonb('specs'),
  scopeOfWork: text('scope_of_work'),
  exclusions: text('exclusions'),
  deliveryWeeks: integer('delivery_weeks'),
  installationWeeks: integer('installation_weeks'),
  warrantyMonths: integer('warranty_months'),
  paymentMilestones: jsonb('payment_milestones'),
  terms: text('terms'),
  validUntil: date('valid_until', { mode: 'string' }),
  submittedAt: ts('submitted_at'),
  submittedBy: uuid('submitted_by'),
  complianceReview: jsonb('compliance_review'), // { scopeComplete, documentsValid, notes, reviewedBy, reviewedAt }
  decisionNote: text('decision_note'),
  sharedWithCustomer: boolean('shared_with_customer').notNull().default(false),
  customerChoice: boolean('customer_choice').notNull().default(false),
  ...audited(),
  ...versioned(),
}, (t) => [
  uniqueIndex('partner_proposals_number_uq').on(t.orgId, t.number),
  uniqueIndex('partner_proposals_opp_partner_uq').on(t.opportunityId, t.partnerId),
  index('partner_proposals_partner_idx').on(t.partnerId, t.status),
]);
