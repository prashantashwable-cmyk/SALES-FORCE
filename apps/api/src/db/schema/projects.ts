import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { audited, money, pk, ts, versioned } from './_common';
import { approvalRequests, documents, users } from './core';
import { accounts, leads, opportunities, quotationVersions, quotations, sites } from './crm';
import { partnerProposals, partners } from './partners';

// ---------------------------------------------------------------------------
// Projects & execution
// ---------------------------------------------------------------------------

export const projects = pgTable('projects', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  name: text('name').notNull(),
  opportunityId: uuid('opportunity_id').notNull().references(() => opportunities.id),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  siteId: uuid('site_id').notNull().references(() => sites.id),
  leadId: uuid('lead_id').references(() => leads.id),
  quotationId: uuid('quotation_id').notNull().references(() => quotations.id),
  quotationVersionId: uuid('quotation_version_id').notNull().references(() => quotationVersions.id),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  partnerProposalId: uuid('partner_proposal_id').references(() => partnerProposals.id),
  projectManagerId: uuid('project_manager_id').notNull().references(() => users.id),
  status: text('status').notNull().default('draft'),
  previousStatus: text('previous_status'),
  currentPhase: text('current_phase'),
  startTarget: date('start_target', { mode: 'string' }),
  targetCompletion: date('target_completion', { mode: 'string' }),
  actualStart: date('actual_start', { mode: 'string' }),
  actualCompletion: date('actual_completion', { mode: 'string' }),
  contractValue: money('contract_value').notNull(), // incl. tax
  contractNet: money('contract_net').notNull(), // excl. tax
  partnerContractValue: money('partner_contract_value'), // amount agreed with partner
  commissionRuleId: uuid('commission_rule_id'), // pinned at first commission recognition
  health: text('health').notNull().default('on_track'), // on_track | at_risk | delayed
  holdReason: text('hold_reason'),
  cancelReason: text('cancel_reason'),
  completedAt: ts('completed_at'),
  closedAt: ts('closed_at'),
  closedBy: uuid('closed_by'),
  ...audited(),
  ...versioned(),
}, (t) => [
  uniqueIndex('projects_number_uq').on(t.orgId, t.number),
  uniqueIndex('projects_quotation_uq').on(t.quotationId),
  index('projects_partner_idx').on(t.partnerId, t.status),
  index('projects_account_idx').on(t.accountId),
  index('projects_pm_idx').on(t.projectManagerId),
]);

export const projectMilestones = pgTable('project_milestones', {
  id: pk(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  phaseKey: text('phase_key').notNull(),
  name: text('name').notNull(),
  sequence: integer('sequence').notNull(),
  plannedStart: date('planned_start', { mode: 'string' }),
  plannedEnd: date('planned_end', { mode: 'string' }),
  actualStart: date('actual_start', { mode: 'string' }),
  actualEnd: date('actual_end', { mode: 'string' }),
  status: text('status').notNull().default('pending'), // pending | in_progress | completed | blocked | skipped
  ownerId: uuid('owner_id').references(() => users.id),
  delayReason: text('delay_reason'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('milestone_phase_uq').on(t.projectId, t.phaseKey)]);

export const projectTasks = pgTable('project_tasks', {
  id: pk(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  milestoneId: uuid('milestone_id').references(() => projectMilestones.id),
  title: text('title').notNull(),
  description: text('description'),
  ownerId: uuid('owner_id').notNull().references(() => users.id),
  priority: text('priority').notNull().default('medium'),
  status: text('status').notNull().default('open'), // open | in_progress | blocked | done | cancelled
  plannedStart: date('planned_start', { mode: 'string' }),
  dueDate: date('due_date', { mode: 'string' }),
  completedAt: ts('completed_at'),
  completionCriteria: text('completion_criteria').notNull(),
  dependsOn: uuid('depends_on').array().notNull().default(sql`'{}'::uuid[]`),
  delayReason: text('delay_reason'),
  ...audited(),
  ...versioned(),
}, (t) => [index('project_tasks_project_idx').on(t.projectId), index('project_tasks_owner_idx').on(t.ownerId, t.status)]);

export const workOrders = pgTable('work_orders', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  projectTaskId: uuid('project_task_id').references(() => projectTasks.id),
  milestoneId: uuid('milestone_id').references(() => projectMilestones.id),
  siteId: uuid('site_id').notNull().references(() => sites.id),
  partnerId: uuid('partner_id').notNull().references(() => partners.id),
  category: text('category').notNull(), // picklist installation_task_category
  title: text('title').notNull(),
  description: text('description'),
  teamName: text('team_name'),
  priority: text('priority').notNull().default('medium'),
  startDate: date('start_date', { mode: 'string' }),
  dueDate: date('due_date', { mode: 'string' }),
  status: text('status').notNull().default('not_started'),
  requiredMaterials: jsonb('required_materials'), // [{ item, qty, unit }]
  safetyChecklist: jsonb('safety_checklist').notNull(), // [{ key, label, mandatory }]
  requiredEvidence: jsonb('required_evidence').notNull(), // [{ key, label, mandatory }]
  checklistState: jsonb('checklist_state'), // { [key]: { done, note, at, by } }
  progressPct: integer('progress_pct').notNull().default(0),
  completionCriteria: text('completion_criteria').notNull(),
  isCriticalMilestone: boolean('is_critical_milestone').notNull().default(false),
  blockedReason: text('blocked_reason'),
  submittedAt: ts('submitted_at'),
  submittedBy: uuid('submitted_by'),
  reviewedAt: ts('reviewed_at'),
  reviewedBy: uuid('reviewed_by'),
  reviewComment: text('review_comment'),
  completedAt: ts('completed_at'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('work_orders_number_uq').on(t.orgId, t.number), index('work_orders_project_idx').on(t.projectId), index('work_orders_partner_idx').on(t.partnerId, t.status)]);

export const workOrderAssignments = pgTable('work_order_assignments', {
  id: pk(),
  workOrderId: uuid('work_order_id').notNull().references(() => workOrders.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  role: text('role').notNull().default('technician'), // technician | supervisor
  assignedBy: uuid('assigned_by'),
  assignedAt: ts('assigned_at').notNull().defaultNow(),
  acceptedAt: ts('accepted_at'),
  active: boolean('active').notNull().default(true),
}, (t) => [uniqueIndex('wo_assign_uq').on(t.workOrderId, t.userId), index('wo_assign_user_idx').on(t.userId)]);

/** Evidence is bound to exactly one work order & project; the same file (sha256) cannot be reused across projects. */
export const installationEvidence = pgTable('installation_evidence', {
  id: pk(),
  workOrderId: uuid('work_order_id').notNull().references(() => workOrders.id),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  documentId: uuid('document_id').notNull().references(() => documents.id),
  evidenceKey: text('evidence_key').notNull(),
  sha256: text('sha256').notNull(),
  capturedAt: ts('captured_at'),
  latitude: numeric('latitude', { precision: 9, scale: 6 }),
  longitude: numeric('longitude', { precision: 9, scale: 6 }),
  userId: uuid('user_id').notNull(),
  status: text('status').notNull().default('pending'), // pending | accepted | rejected
  reviewerComment: text('reviewer_comment'),
  reviewedBy: uuid('reviewed_by'),
  reviewedAt: ts('reviewed_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('installation_evidence_wo_idx').on(t.workOrderId), uniqueIndex('installation_evidence_doc_uq').on(t.documentId), index('installation_evidence_sha_idx').on(t.sha256)]);

export const materialRecords = pgTable('material_records', {
  id: pk(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  workOrderId: uuid('work_order_id').references(() => workOrders.id),
  item: text('item').notNull(),
  qty: numeric('qty', { precision: 12, scale: 3 }).notNull(),
  unit: text('unit').notNull().default('nos'),
  status: text('status').notNull().default('planned'), // planned | ordered | dispatched | received | verified | short | damaged
  supplier: text('supplier'),
  expectedDate: date('expected_date', { mode: 'string' }),
  receivedDate: date('received_date', { mode: 'string' }),
  receivedQty: numeric('received_qty', { precision: 12, scale: 3 }),
  receivedBy: uuid('received_by'),
  remarks: text('remarks'),
  ...audited(),
  ...versioned(),
}, (t) => [index('material_records_project_idx').on(t.projectId)]);

export const projectIssues = pgTable('project_issues', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  workOrderId: uuid('work_order_id').references(() => workOrders.id),
  title: text('title').notNull(),
  description: text('description'),
  severity: text('severity').notNull().default('medium'), // low | medium | high | critical
  isBlocker: boolean('is_blocker').notNull().default(false),
  status: text('status').notNull().default('open'), // open | in_progress | resolved | closed
  ownerId: uuid('owner_id').references(() => users.id),
  raisedBy: uuid('raised_by'),
  resolution: text('resolution'),
  resolvedAt: ts('resolved_at'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('project_issues_number_uq').on(t.orgId, t.number), index('project_issues_project_idx').on(t.projectId, t.status)]);

export const changeRequests = pgTable('change_requests', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  type: text('type').notNull(), // change | variation
  title: text('title').notNull(),
  description: text('description').notNull(),
  amountDelta: money('amount_delta').notNull().default(0),
  scheduleDeltaDays: integer('schedule_delta_days').notNull().default(0),
  status: text('status').notNull().default('pending_approval'), // pending_approval | approved | rejected | withdrawn
  approvalRequestId: uuid('approval_request_id').references(() => approvalRequests.id),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('change_requests_number_uq').on(t.orgId, t.number), index('change_requests_project_idx').on(t.projectId)]);

// ---------------------------------------------------------------------------
// Quality & handover
// ---------------------------------------------------------------------------

export const inspectionTemplates = pgTable('inspection_templates', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  name: text('name').notNull(),
  inspectionType: text('inspection_type').notNull(), // material_receipt | installation_stage | internal_quality | final | handover
  items: jsonb('items').notNull(), // [{ key, label, mandatory, guidance }]
  active: boolean('active').notNull().default(true),
  ...audited(),
  ...versioned(),
});

export const inspections = pgTable('inspections', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  workOrderId: uuid('work_order_id').references(() => workOrders.id),
  templateId: uuid('template_id').notNull().references(() => inspectionTemplates.id),
  inspectionType: text('inspection_type').notNull(),
  inspectorId: uuid('inspector_id').notNull().references(() => users.id),
  scheduledAt: ts('scheduled_at'),
  status: text('status').notNull().default('scheduled'),
  startedAt: ts('started_at'),
  completedAt: ts('completed_at'),
  summary: text('summary'),
  reinspectionOf: uuid('reinspection_of'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('inspections_number_uq').on(t.orgId, t.number), index('inspections_project_idx').on(t.projectId, t.inspectionType, t.status), index('inspections_inspector_idx').on(t.inspectorId, t.status)]);

export const inspectionItems = pgTable('inspection_items', {
  id: pk(),
  inspectionId: uuid('inspection_id').notNull().references(() => inspections.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  label: text('label').notNull(),
  mandatory: boolean('mandatory').notNull().default(true),
  guidance: text('guidance'),
  result: text('result'), // pass | fail | na
  comment: text('comment'),
  severity: text('severity'), // minor | major | critical (for failures)
  evidenceDocumentId: uuid('evidence_document_id').references(() => documents.id),
  sort: integer('sort').notNull().default(0),
}, (t) => [uniqueIndex('inspection_items_uq').on(t.inspectionId, t.key)]);

export const defects = pgTable('defects', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  inspectionId: uuid('inspection_id').references(() => inspections.id),
  inspectionItemId: uuid('inspection_item_id').references(() => inspectionItems.id),
  partnerId: uuid('partner_id').references(() => partners.id),
  title: text('title').notNull(),
  description: text('description'),
  severity: text('severity').notNull(), // minor | major | critical
  status: text('status').notNull().default('open'),
  ownerId: uuid('owner_id').references(() => users.id),
  targetDate: date('target_date', { mode: 'string' }),
  verifiedBy: uuid('verified_by'),
  closedAt: ts('closed_at'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('defects_number_uq').on(t.orgId, t.number), index('defects_project_idx').on(t.projectId, t.status)]);

export const correctiveActions = pgTable('corrective_actions', {
  id: pk(),
  defectId: uuid('defect_id').notNull().references(() => defects.id),
  action: text('action').notNull(),
  ownerId: uuid('owner_id').references(() => users.id),
  targetDate: date('target_date', { mode: 'string' }),
  status: text('status').notNull().default('open'), // open | done
  completedAt: ts('completed_at'),
  completionNote: text('completion_note'),
  evidenceDocumentId: uuid('evidence_document_id').references(() => documents.id),
  ...audited(),
}, (t) => [index('corrective_actions_defect_idx').on(t.defectId)]);

export const handoverRecords = pgTable('handover_records', {
  id: pk(),
  projectId: uuid('project_id').notNull().references(() => projects.id),
  status: text('status').notNull().default('draft'), // draft | customer_accepted | approved
  checklist: jsonb('checklist').notNull(), // [{ key, label, done }]
  customerAccepted: boolean('customer_accepted').notNull().default(false),
  customerAcceptedAt: ts('customer_accepted_at'),
  customerAcceptedBy: text('customer_accepted_by'), // name of customer signatory
  customerAcceptanceRecordedBy: uuid('customer_acceptance_recorded_by'),
  notes: text('notes'),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('handover_project_uq').on(t.projectId)]);
