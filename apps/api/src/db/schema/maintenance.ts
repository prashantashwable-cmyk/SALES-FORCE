import { date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid, boolean } from 'drizzle-orm/pg-core';
import { audited, money, pk, ts, versioned } from './_common';
import { users } from './core';
import { accounts, sites } from './crm';
import { partners } from './partners';
import { projects } from './projects';

export const assets = pgTable('assets', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  siteId: uuid('site_id').notNull().references(() => sites.id),
  projectId: uuid('project_id').references(() => projects.id),
  elevatorIdentifier: text('elevator_identifier').notNull(), // e.g. lift no. / serial
  makeModel: text('make_model'),
  elevatorCategory: text('elevator_category'),
  capacityKg: integer('capacity_kg'),
  stops: integer('stops'),
  installationPartnerId: uuid('installation_partner_id').references(() => partners.id),
  maintenancePartnerId: uuid('maintenance_partner_id').references(() => partners.id),
  installedOn: date('installed_on', { mode: 'string' }),
  handoverOn: date('handover_on', { mode: 'string' }),
  warrantyUntil: date('warranty_until', { mode: 'string' }),
  status: text('status').notNull().default('active'), // active | decommissioned
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('assets_number_uq').on(t.orgId, t.number), index('assets_account_idx').on(t.accountId), uniqueIndex('assets_project_identifier_uq').on(t.projectId, t.elevatorIdentifier)]);

export const maintenanceContracts = pgTable('maintenance_contracts', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  assetId: uuid('asset_id').notNull().references(() => assets.id),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  partnerId: uuid('partner_id').references(() => partners.id),
  type: text('type').notNull(), // warranty | amc_comprehensive | amc_non_comprehensive
  startDate: date('start_date', { mode: 'string' }).notNull(),
  endDate: date('end_date', { mode: 'string' }).notNull(),
  renewalNoticeDays: integer('renewal_notice_days').notNull().default(60),
  coverage: text('coverage'),
  visitsPerYear: integer('visits_per_year').notNull().default(12),
  contractValue: money('contract_value').notNull().default(0),
  paymentSchedule: jsonb('payment_schedule'),
  status: text('status').notNull().default('draft'),
  renewalStatus: text('renewal_status'), // not_due | notice_sent | quoted | renewed | lapsed
  renewedFromId: uuid('renewed_from_id'),
  cancelReason: text('cancel_reason'),
  responseSlaHours: integer('response_sla_hours').notNull().default(24),
  resolutionSlaHours: integer('resolution_sla_hours').notNull().default(72),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('maintenance_contracts_number_uq').on(t.orgId, t.number), index('maintenance_contracts_asset_idx').on(t.assetId), index('maintenance_contracts_end_idx').on(t.status, t.endDate)]);

export const serviceCases = pgTable('service_cases', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  assetId: uuid('asset_id').notNull().references(() => assets.id),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  siteId: uuid('site_id').notNull().references(() => sites.id),
  contractId: uuid('contract_id').references(() => maintenanceContracts.id),
  category: text('category').notNull(), // picklist complaint_category
  description: text('description').notNull(),
  priority: text('priority').notNull().default('medium'), // picklist service_priority
  reportedAt: ts('reported_at').notNull().defaultNow(),
  reportedBy: uuid('reported_by'),
  assignedPartnerId: uuid('assigned_partner_id').references(() => partners.id),
  assignedTechnicianId: uuid('assigned_technician_id').references(() => users.id),
  targetResponseAt: ts('target_response_at'),
  targetResolutionAt: ts('target_resolution_at'),
  firstResponseAt: ts('first_response_at'),
  resolvedAt: ts('resolved_at'),
  resolution: text('resolution'),
  status: text('status').notNull().default('new'),
  slaBreached: boolean('sla_breached').notNull().default(false),
  customerRating: integer('customer_rating'),
  customerFeedback: text('customer_feedback'),
  reopenCount: integer('reopen_count').notNull().default(0),
  closedAt: ts('closed_at'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('service_cases_number_uq').on(t.orgId, t.number), index('service_cases_partner_idx').on(t.assignedPartnerId, t.status), index('service_cases_asset_idx').on(t.assetId)]);

export const serviceVisits = pgTable('service_visits', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  contractId: uuid('contract_id').references(() => maintenanceContracts.id),
  assetId: uuid('asset_id').notNull().references(() => assets.id),
  serviceCaseId: uuid('service_case_id').references(() => serviceCases.id),
  partnerId: uuid('partner_id').references(() => partners.id),
  technicianId: uuid('technician_id').references(() => users.id),
  visitType: text('visit_type').notNull(), // preventive | breakdown | inspection
  scheduledDate: date('scheduled_date', { mode: 'string' }).notNull(),
  status: text('status').notNull().default('scheduled'), // scheduled | completed | missed | cancelled
  completedAt: ts('completed_at'),
  report: text('report'),
  checklist: jsonb('checklist'),
  ...audited(),
  ...versioned(),
}, (t) => [index('service_visits_contract_idx').on(t.contractId, t.scheduledDate), index('service_visits_status_idx').on(t.status, t.scheduledDate)]);

export const serviceWorkOrders = pgTable('service_work_orders', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  serviceCaseId: uuid('service_case_id').references(() => serviceCases.id),
  serviceVisitId: uuid('service_visit_id').references(() => serviceVisits.id),
  partnerId: uuid('partner_id').references(() => partners.id),
  technicianId: uuid('technician_id').references(() => users.id),
  description: text('description').notNull(),
  status: text('status').notNull().default('open'), // open | in_progress | done | cancelled
  completedAt: ts('completed_at'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('service_work_orders_number_uq').on(t.orgId, t.number)]);

export const maintenanceRenewals = pgTable('maintenance_renewals', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  contractId: uuid('contract_id').notNull().references(() => maintenanceContracts.id),
  noticeSentAt: ts('notice_sent_at'),
  proposedValue: money('proposed_value'),
  status: text('status').notNull().default('pending'), // pending | quoted | renewed | lapsed
  newContractId: uuid('new_contract_id'),
  notes: text('notes'),
  ...audited(),
}, (t) => [uniqueIndex('maintenance_renewals_contract_uq').on(t.contractId)]);
