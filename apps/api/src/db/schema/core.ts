import { sql } from 'drizzle-orm';
import {
  boolean, date, index, integer, jsonb, pgTable, primaryKey, text, uniqueIndex, uuid, bigserial, bigint,
} from 'drizzle-orm/pg-core';
import { audited, pk, softDelete, ts, versioned } from './_common';

// ---------------------------------------------------------------------------
// Identity & access
// ---------------------------------------------------------------------------

export const organizations = pgTable('organizations', {
  id: pk(),
  name: text('name').notNull(),
  legalName: text('legal_name'),
  gstin: text('gstin'),
  address: text('address'),
  city: text('city'),
  state: text('state'),
  pincode: text('pincode'),
  phone: text('phone'),
  email: text('email'),
  dataMode: text('data_mode').notNull().default('live'), // live | sample — sample orgs are demo data, never business records
  ...audited(),
});

export const users = pgTable('users', {
  id: pk(),
  orgId: uuid('org_id').notNull().references(() => organizations.id),
  email: text('email').notNull(),
  phone: text('phone'),
  name: text('name').notNull(),
  title: text('title'),
  passwordHash: text('password_hash'),
  userType: text('user_type').notNull().default('internal'), // internal | partner | customer
  status: text('status').notNull().default('active'), // active | disabled | invited
  managerId: uuid('manager_id'),
  lastLoginAt: ts('last_login_at'),
  failedLoginCount: integer('failed_login_count').notNull().default(0),
  lockedUntil: ts('locked_until'),
  passwordChangedAt: ts('password_changed_at'),
  ...audited(),
  ...versioned(),
  ...softDelete(),
}, (t) => [
  uniqueIndex('users_org_email_uq').on(t.orgId, sql`lower(${t.email})`),
  index('users_manager_idx').on(t.managerId),
]);

export const roles = pgTable('roles', {
  id: pk(),
  orgId: uuid('org_id').notNull().references(() => organizations.id),
  key: text('key').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  kind: text('kind').notNull().default('internal'), // internal | partner | customer
  isSystem: boolean('is_system').notNull().default(false),
  ...audited(),
}, (t) => [uniqueIndex('roles_org_key_uq').on(t.orgId, t.key)]);

export const permissions = pgTable('permissions', {
  key: text('key').primaryKey(),
  description: text('description').notNull(),
  module: text('module').notNull(),
});

export const rolePermissions = pgTable('role_permissions', {
  roleId: uuid('role_id').notNull().references(() => roles.id, { onDelete: 'cascade' }),
  permissionKey: text('permission_key').notNull().references(() => permissions.key),
}, (t) => [primaryKey({ columns: [t.roleId, t.permissionKey] })]);

export const userRoleAssignments = pgTable('user_role_assignments', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  roleId: uuid('role_id').notNull().references(() => roles.id),
  assignedAt: ts('assigned_at').notNull().defaultNow(),
  assignedBy: uuid('assigned_by'),
}, (t) => [primaryKey({ columns: [t.userId, t.roleId] })]);

export const sessions = pgTable('sessions', {
  id: pk(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  expiresAt: ts('expires_at').notNull(),
  lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
  ip: text('ip'),
  userAgent: text('user_agent'),
  revokedAt: ts('revoked_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('sessions_token_uq').on(t.tokenHash), index('sessions_user_idx').on(t.userId)]);

/** One-time codes for OTP login and password reset. Codes are stored hashed. */
export const authTokens = pgTable('auth_tokens', {
  id: pk(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  purpose: text('purpose').notNull(), // otp_login | password_reset
  codeHash: text('code_hash').notNull(),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  attempts: integer('attempts').notNull().default(0),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('auth_tokens_user_idx').on(t.userId, t.purpose)]);

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

/** Typed business settings (tax, approval thresholds, SLA, calendar, milestone templates…). */
export const settings = pgTable('settings', {
  orgId: uuid('org_id').notNull().references(() => organizations.id),
  key: text('key').notNull(),
  value: jsonb('value').notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
  ...versioned(),
}, (t) => [primaryKey({ columns: [t.orgId, t.key] })]);

/** Configuration-change history (append-only). */
export const settingsHistory = pgTable('settings_history', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  key: text('key').notNull(),
  before: jsonb('before'),
  after: jsonb('after'),
  changedBy: uuid('changed_by'),
  changedAt: ts('changed_at').notNull().defaultNow(),
  reason: text('reason'),
});

/** Configurable picklists: lead sources, customer categories, lost reasons, complaint categories, etc. */
export const picklistValues = pgTable('picklist_values', {
  id: pk(),
  orgId: uuid('org_id').notNull().references(() => organizations.id),
  list: text('list').notNull(),
  value: text('value').notNull(),
  label: text('label').notNull(),
  sort: integer('sort').notNull().default(0),
  active: boolean('active').notNull().default(true),
  meta: jsonb('meta'),
  ...audited(),
}, (t) => [uniqueIndex('picklist_uq').on(t.orgId, t.list, t.value)]);

export const numberingSequences = pgTable('numbering_sequences', {
  orgId: uuid('org_id').notNull().references(() => organizations.id),
  key: text('key').notNull(),
  prefix: text('prefix').notNull(),
  nextValue: bigint('next_value', { mode: 'number' }).notNull().default(1),
  padding: integer('padding').notNull().default(5),
  resetYearly: boolean('reset_yearly').notNull().default(true),
  currentYear: integer('current_year'),
}, (t) => [primaryKey({ columns: [t.orgId, t.key] })]);

export const notificationTemplates = pgTable('notification_templates', {
  id: pk(),
  orgId: uuid('org_id').notNull().references(() => organizations.id),
  key: text('key').notNull(),
  channel: text('channel').notNull(), // in_app | email | sms | whatsapp
  subject: text('subject'),
  body: text('body').notNull(),
  active: boolean('active').notNull().default(true),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('notification_templates_uq').on(t.orgId, t.key, t.channel)]);

export const holidays = pgTable('holidays', {
  id: pk(),
  orgId: uuid('org_id').notNull().references(() => organizations.id),
  date: date('date', { mode: 'string' }).notNull(),
  name: text('name').notNull(),
}, (t) => [uniqueIndex('holidays_uq').on(t.orgId, t.date)]);

// ---------------------------------------------------------------------------
// Collaboration: activities, tasks, notes, communication, documents, notifications
// ---------------------------------------------------------------------------

/** Chronological timeline for any record. */
export const activities = pgTable('activities', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  recordType: text('record_type').notNull(),
  recordId: uuid('record_id').notNull(),
  type: text('type').notNull(), // call | meeting | whatsapp | email | site_visit | note | status_change | system | assignment | approval
  subject: text('subject').notNull(),
  body: text('body'),
  outcome: text('outcome'),
  occurredAt: ts('occurred_at').notNull().defaultNow(),
  userId: uuid('user_id'),
  meta: jsonb('meta'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('activities_record_idx').on(t.recordType, t.recordId, t.occurredAt)]);

export const tasks = pgTable('tasks', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  title: text('title').notNull(),
  description: text('description'),
  recordType: text('record_type'),
  recordId: uuid('record_id'),
  assigneeId: uuid('assignee_id').references(() => users.id),
  assigneeRole: text('assignee_role'), // queue tasks for a role when no specific user
  dueAt: ts('due_at'),
  priority: text('priority').notNull().default('medium'),
  status: text('status').notNull().default('open'),
  completionCriteria: text('completion_criteria'),
  sourceRuleKey: text('source_rule_key'),
  dedupeKey: text('dedupe_key'),
  completedAt: ts('completed_at'),
  completedBy: uuid('completed_by'),
  ...audited(),
  ...versioned(),
}, (t) => [
  index('tasks_assignee_idx').on(t.assigneeId, t.status),
  index('tasks_record_idx').on(t.recordType, t.recordId),
  uniqueIndex('tasks_dedupe_uq').on(t.orgId, t.dedupeKey).where(sql`${t.dedupeKey} is not null and ${t.status} in ('open','in_progress')`),
]);

export const notes = pgTable('notes', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  recordType: text('record_type').notNull(),
  recordId: uuid('record_id').notNull(),
  body: text('body').notNull(),
  visibility: text('visibility').notNull().default('internal'), // internal | partner | customer
  ...audited(),
  ...softDelete(),
}, (t) => [index('notes_record_idx').on(t.recordType, t.recordId)]);

/** Outbound/inbound communication attempts. `status` only becomes 'delivered' on provider confirmation. */
export const communicationLogs = pgTable('communication_logs', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  recordType: text('record_type'),
  recordId: uuid('record_id'),
  channel: text('channel').notNull(), // email | sms | whatsapp | phone | in_app
  direction: text('direction').notNull().default('outbound'),
  recipient: text('recipient'),
  recipientUserId: uuid('recipient_user_id'),
  subject: text('subject'),
  body: text('body'),
  templateKey: text('template_key'),
  provider: text('provider'),
  providerMessageId: text('provider_message_id'),
  status: text('status').notNull().default('queued'), // queued | not_configured | submitted | delivered | failed | logged
  error: text('error'),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: ts('next_attempt_at'),
  sentBy: uuid('sent_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [index('comm_record_idx').on(t.recordType, t.recordId), index('comm_status_idx').on(t.status, t.nextAttemptAt)]);

export const documents = pgTable('documents', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  recordType: text('record_type').notNull(),
  recordId: uuid('record_id').notNull(),
  category: text('category').notNull(),
  name: text('name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  storageKey: text('storage_key').notNull(),
  sha256: text('sha256').notNull(),
  versionNo: integer('version_no').notNull().default(1),
  previousVersionId: uuid('previous_version_id'),
  isLatest: boolean('is_latest').notNull().default(true),
  visibility: text('visibility').notNull().default('internal'), // internal | partner | customer
  expiresOn: date('expires_on', { mode: 'string' }),
  reviewStatus: text('review_status').notNull().default('not_required'), // not_required | pending | approved | rejected
  reviewedBy: uuid('reviewed_by'),
  reviewedAt: ts('reviewed_at'),
  reviewComment: text('review_comment'),
  capturedAt: ts('captured_at'),
  latitude: text('latitude'),
  longitude: text('longitude'),
  uploadedBy: uuid('uploaded_by'),
  uploadedAt: ts('uploaded_at').notNull().defaultNow(),
  ...softDelete(),
}, (t) => [index('documents_record_idx').on(t.recordType, t.recordId), index('documents_sha_idx').on(t.sha256)]);

export const notifications = pgTable('notifications', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  title: text('title').notNull(),
  body: text('body'),
  recordType: text('record_type'),
  recordId: uuid('record_id'),
  severity: text('severity').notNull().default('info'),
  readAt: ts('read_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('notifications_user_idx').on(t.userId, t.readAt, t.createdAt)]);

// ---------------------------------------------------------------------------
// Approvals, audit, workflow, integrations
// ---------------------------------------------------------------------------

export const approvalRequests = pgTable('approval_requests', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  number: text('number').notNull(),
  type: text('type').notNull(), // quotation | partner_selection | payment_exception | variation | commission | project_closure | refund | partner_verification
  recordType: text('record_type').notNull(),
  recordId: uuid('record_id').notNull(),
  title: text('title').notNull(),
  summary: text('summary'),
  amount: bigint('amount', { mode: 'number' }),
  levels: jsonb('levels').notNull(), // [{ role, label }]
  currentLevel: integer('current_level').notNull().default(0),
  status: text('status').notNull().default('pending'),
  reasons: jsonb('reasons'), // exception codes/messages that triggered approval
  requestedBy: uuid('requested_by'),
  requestedAt: ts('requested_at').notNull().defaultNow(),
  decidedAt: ts('decided_at'),
  ...versioned(),
}, (t) => [
  index('approval_record_idx').on(t.recordType, t.recordId),
  index('approval_status_idx').on(t.status),
  uniqueIndex('approval_one_pending_uq').on(t.recordType, t.recordId, t.type).where(sql`${t.status} = 'pending'`),
]);

/** Approval history: one row per decision. Append-only. */
export const approvalDecisions = pgTable('approval_decisions', {
  id: pk(),
  approvalRequestId: uuid('approval_request_id').notNull().references(() => approvalRequests.id),
  level: integer('level').notNull(),
  role: text('role').notNull(),
  decision: text('decision').notNull(), // approved | rejected | cancelled
  comment: text('comment'),
  decidedBy: uuid('decided_by').notNull(),
  decidedAt: ts('decided_at').notNull().defaultNow(),
}, (t) => [index('approval_decisions_req_idx').on(t.approvalRequestId)]);

/** Immutable audit trail (UPDATE/DELETE blocked by trigger). */
export const auditLogs = pgTable('audit_logs', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  orgId: uuid('org_id'),
  userId: uuid('user_id'),
  action: text('action').notNull(),
  recordType: text('record_type').notNull(),
  recordId: text('record_id'),
  before: jsonb('before'),
  after: jsonb('after'),
  reason: text('reason'),
  ip: text('ip'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('audit_record_idx').on(t.recordType, t.recordId), index('audit_user_idx').on(t.userId, t.createdAt), index('audit_created_idx').on(t.createdAt)]);

/** Configurable automation rules: on event (or schedule), when conditions, do actions. */
export const workflowRules = pgTable('workflow_rules', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  key: text('key').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  trigger: text('trigger').notNull(), // event name, or schedule:<check>
  conditions: jsonb('conditions'), // [{ field, op, value }]
  actions: jsonb('actions').notNull(), // [{ type: create_task|notify|escalate, ... }]
  slaHours: integer('sla_hours'),
  escalationRole: text('escalation_role'),
  reminderHours: integer('reminder_hours'),
  enabled: boolean('enabled').notNull().default(true),
  ...audited(),
  ...versioned(),
}, (t) => [uniqueIndex('workflow_rules_uq').on(t.orgId, t.key)]);

/** Outbox of domain events, processed by the workflow engine. Also the escalation trail. */
export const workflowEvents = pgTable('workflow_events', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  event: text('event').notNull(),
  recordType: text('record_type'),
  recordId: uuid('record_id'),
  payload: jsonb('payload'),
  actorId: uuid('actor_id'),
  status: text('status').notNull().default('pending'), // pending | processed | failed
  attempts: integer('attempts').notNull().default(0),
  error: text('error'),
  dedupeKey: text('dedupe_key'),
  createdAt: ts('created_at').notNull().defaultNow(),
  processedAt: ts('processed_at'),
}, (t) => [
  index('workflow_events_status_idx').on(t.status, t.createdAt),
  index('workflow_events_record_idx').on(t.recordType, t.recordId),
  uniqueIndex('workflow_events_dedupe_uq').on(t.orgId, t.dedupeKey).where(sql`${t.dedupeKey} is not null`),
]);

export const integrationLogs = pgTable('integration_logs', {
  id: pk(),
  orgId: uuid('org_id'),
  integration: text('integration').notNull(),
  direction: text('direction').notNull(), // outbound | inbound
  operation: text('operation').notNull(),
  success: boolean('success').notNull(),
  statusCode: integer('status_code'),
  summary: text('summary'),
  error: text('error'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('integration_logs_idx').on(t.integration, t.createdAt)]);

export const integrationSettings = pgTable('integration_settings', {
  orgId: uuid('org_id').notNull(),
  integration: text('integration').notNull(), // email | sms | whatsapp | payment_gateway | maps | accounting
  enabled: boolean('enabled').notNull().default(false),
  config: jsonb('config'), // non-secret config only; secrets come from environment variables
  lastTestAt: ts('last_test_at'),
  lastTestResult: text('last_test_result'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
}, (t) => [primaryKey({ columns: [t.orgId, t.integration] })]);

/** Offline sync operations received from field clients (for idempotency and conflict review). */
export const syncOperations = pgTable('sync_operations', {
  id: pk(),
  orgId: uuid('org_id').notNull(),
  clientOpId: text('client_op_id').notNull(),
  userId: uuid('user_id').notNull(),
  recordType: text('record_type').notNull(),
  recordId: uuid('record_id').notNull(),
  baseVersion: integer('base_version'),
  payload: jsonb('payload').notNull(),
  result: text('result').notNull(), // applied | conflict | rejected
  serverVersion: integer('server_version'),
  serverSnapshot: jsonb('server_snapshot'),
  resolvedAt: ts('resolved_at'),
  resolution: text('resolution'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('sync_ops_client_uq').on(t.userId, t.clientOpId)]);
