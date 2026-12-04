import type { RuleAction, RuleCondition } from './engine';

export interface DefaultRule {
  key: string;
  name: string;
  description: string;
  trigger: string;
  conditions?: RuleCondition[];
  actions: RuleAction[];
  slaHours?: number;
  escalationRole?: string;
}

/**
 * Default automation rules seeded for a new organisation. Administrators can enable/disable,
 * change assignees, SLA hours, channels and wording in Settings → Workflow Rules.
 * Event payloads carry the record snapshot (ownerId, partnerId, accountId, number, …).
 */
export const DEFAULT_RULES: DefaultRule[] = [
  // --- Leads -----------------------------------------------------------------
  { key: 'lead_assigned', name: 'Lead assigned → notify owner and create first-contact task', description: 'When a lead is assigned, notify the sales representative and create a first-contact task due within the first-contact SLA.', trigger: 'lead.assigned', slaHours: 4,
    actions: [
      { type: 'notify', to: 'owner', title: 'New lead assigned: {{number}} · {{customerName}}', body: '{{customerName}} ({{city}}) via {{source}}. Please contact within SLA.', channels: ['in_app'] },
      { type: 'create_task', assignTo: 'owner', title: 'Contact new lead {{number}} · {{customerName}}', completionCriteria: 'Customer contacted and outcome logged on the lead timeline', priority: 'high' },
    ] },
  { key: 'lead_qualified', name: 'Lead qualified → follow-up task', description: 'When a lead is qualified, create a follow-up task for the owner to arrange the survey or proposal.', trigger: 'lead.qualified', slaHours: 48,
    actions: [{ type: 'create_task', assignTo: 'owner', title: 'Follow up qualified lead {{number}} · {{customerName}}', completionCriteria: 'Site survey requested or next step agreed with customer' }] },
  { key: 'lead_duplicate', name: 'Possible duplicate lead → review task', description: 'Flag possible duplicate enquiries for review by the sales manager.', trigger: 'lead.possible_duplicate', slaHours: 24,
    actions: [{ type: 'create_task', assignTo: 'role:sales_manager', title: 'Review possible duplicate lead {{number}}', completionCriteria: 'Duplicate confirmed and merged, or marked not a duplicate' }] },
  { key: 'lead_untouched', name: 'Lead untouched beyond SLA → alert manager', description: 'Escalate leads with no activity beyond the configured SLA to the owner’s manager (or sales managers).', trigger: 'sla.lead_untouched', escalationRole: 'sales_manager',
    actions: [
      { type: 'escalate', to: 'manager', title: 'Lead {{number}} untouched for {{hours}}h', body: 'Owner: {{ownerName}}. Last activity: {{lastActivityAt}}.', channels: ['in_app'] },
      { type: 'escalate', to: 'role:sales_manager', title: 'Lead {{number}} untouched for {{hours}}h', channels: ['in_app'] },
    ] },
  { key: 'lead_followup_due', name: 'Follow-up due → remind owner', description: 'Remind the lead owner when the next follow-up date is reached.', trigger: 'sla.lead_followup_due',
    actions: [{ type: 'notify', to: 'owner', title: 'Follow-up due: {{number}} · {{customerName}}', channels: ['in_app'] }] },

  // --- Surveys ----------------------------------------------------------------
  { key: 'survey_requested', name: 'Survey requested → scheduling task', description: 'A qualified lead requires a survey: ask a scheduler to assign a surveyor.', trigger: 'survey.requested', slaHours: 24,
    actions: [{ type: 'create_task', assignTo: 'role:sales_manager', title: 'Schedule site survey {{number}}', completionCriteria: 'Surveyor assigned and date confirmed with customer' }] },
  { key: 'survey_scheduled', name: 'Survey scheduled → notify surveyor', description: 'Notify the assigned surveyor.', trigger: 'survey.scheduled',
    actions: [
      { type: 'notify', to: 'field:surveyorId', title: 'Site survey assigned: {{number}}', body: 'Scheduled for {{scheduledAt}}.', channels: ['in_app'] },
      { type: 'create_task', assignTo: 'field:surveyorId', title: 'Perform site survey {{number}}', completionCriteria: 'Survey report and photographs submitted' },
    ] },
  { key: 'survey_submitted', name: 'Survey submitted → review task', description: 'Create a review task when a survey report is submitted.', trigger: 'survey.submitted', slaHours: 48,
    actions: [{ type: 'create_task', assignTo: 'role:sales_manager', title: 'Review survey report {{number}}', completionCriteria: 'Survey approved, rejected or re-survey requested by an authorised reviewer' }] },

  // --- Quotations ------------------------------------------------------------
  { key: 'quotation_submitted', name: 'Quotation submitted → review task', description: 'Ask the estimation/sales manager team to review a submitted quotation.', trigger: 'quotation.submitted', slaHours: 24,
    actions: [{ type: 'create_task', assignTo: 'role:sales_manager', title: 'Review quotation {{number}} v{{versionNo}}', completionCriteria: 'Quotation reviewed: approved, routed for approval, or changes requested' }] },
  { key: 'quotation_accepted', name: 'Quotation accepted → partner selection task', description: 'When a customer accepts, start partner selection.', trigger: 'quotation.accepted', slaHours: 48,
    actions: [
      { type: 'notify', to: 'owner', title: 'Quotation {{number}} accepted by customer', channels: ['in_app'] },
      { type: 'create_task', assignTo: 'role:sales_manager', title: 'Invite partners / confirm partner for {{number}}', completionCriteria: 'Partner selection approved' },
    ] },
  { key: 'quotation_sent_customer', name: 'Quotation sent → notify customer', description: 'Notify the customer’s portal users when a quotation is shared.', trigger: 'quotation.sent',
    actions: [{ type: 'notify', to: 'customer_contacts', title: 'Quotation {{number}} is ready for your review', channels: ['in_app', 'email'] }] },

  // --- Partners --------------------------------------------------------------
  { key: 'partner_application', name: 'Partner application → document review task', description: 'New partner application needs document review.', trigger: 'partner.applied', slaHours: 72,
    actions: [{ type: 'create_task', assignTo: 'role:super_admin', title: 'Review partner application {{number}} · {{companyName}}', completionCriteria: 'Documents reviewed and partner sent for verification or more information requested' }] },
  { key: 'partner_invited', name: 'Partner invited → notify partner admins', description: 'Notify partner company admins of a new invitation.', trigger: 'proposal.invited',
    actions: [{ type: 'notify', to: 'partner_admins', title: 'New proposal invitation {{number}}', body: 'Please respond by {{responseDueAt}}.', channels: ['in_app', 'email'] }] },
  { key: 'partner_selected', name: 'Partner selected → project creation task', description: 'When the partner selection is approved, ask project management to create the project.', trigger: 'partner.selected', slaHours: 24,
    actions: [
      { type: 'create_task', assignTo: 'role:project_manager', title: 'Create project for {{opportunityNumber}}', completionCriteria: 'Project created with schedule and payment milestones' },
      { type: 'notify', to: 'partner_admins', title: 'Your proposal {{number}} has been selected', channels: ['in_app', 'email'] },
    ] },
  { key: 'partner_document_expiring', name: 'Partner document expiring → reminder', description: 'Remind partner admins and the onboarding team before a licence/registration expires.', trigger: 'sla.partner_document_expiring',
    actions: [
      { type: 'notify', to: 'partner_admins', title: '{{docType}} expires on {{expiresOn}}', body: 'Upload the renewed document to stay eligible for assignments.', channels: ['in_app', 'email'] },
      { type: 'notify', to: 'role:super_admin', title: 'Partner {{companyName}}: {{docType}} expires on {{expiresOn}}', channels: ['in_app'] },
    ] },

  // --- Projects & execution -----------------------------------------------------
  { key: 'project_created', name: 'Project created → notify PM and partner', description: 'Notify the project manager and partner admins; create a planning task.', trigger: 'project.created', slaHours: 72,
    actions: [
      { type: 'notify', to: 'field:projectManagerId', title: 'Project {{number}} assigned to you', channels: ['in_app'] },
      { type: 'notify', to: 'partner_admins', title: 'Project {{number}} assigned to your company', channels: ['in_app', 'email'] },
      { type: 'create_task', assignTo: 'field:projectManagerId', title: 'Plan project {{number}}', completionCriteria: 'Milestone dates confirmed and initial work orders created' },
    ] },
  { key: 'milestone_overdue', name: 'Milestone overdue → escalate to PM', description: 'A project milestone passed its planned end date without completion.', trigger: 'sla.milestone_overdue',
    actions: [{ type: 'escalate', to: 'field:projectManagerId', title: 'Milestone overdue: {{name}} ({{projectNumber}})', channels: ['in_app'] }] },
  { key: 'project_closed', name: 'Project closed → register assets', description: 'After closure, the service team registers the installed elevators and starts warranty coverage.', trigger: 'project.closed', slaHours: 48,
    actions: [{ type: 'create_task', assignTo: 'role:service_manager', title: 'Register assets for project {{number}}', completionCriteria: 'Each installed elevator registered with identifier and warranty contract' }] },
  { key: 'workorder_submitted', name: 'Work order submitted → review task', description: 'Ask the project manager to review submitted installation work.', trigger: 'workorder.submitted', slaHours: 24,
    actions: [{ type: 'create_task', assignTo: 'field:projectManagerId', title: 'Review work order {{number}}', completionCriteria: 'Evidence reviewed; work approved or rework requested' }] },
  { key: 'workorder_overdue', name: 'Work order overdue → notify', description: 'Installation task past due date.', trigger: 'sla.workorder_overdue',
    actions: [
      { type: 'notify', to: 'partner_admins', title: 'Work order {{number}} is overdue', channels: ['in_app'] },
      { type: 'escalate', to: 'field:projectManagerId', title: 'Work order {{number}} is overdue', channels: ['in_app'] },
    ] },
  { key: 'workorder_blocked', name: 'Work order blocked → notify PM', description: 'Technician reported a blocker.', trigger: 'workorder.blocked',
    actions: [{ type: 'notify', to: 'field:projectManagerId', title: 'Work order {{number}} blocked: {{reason}}', severity: 'warning', channels: ['in_app'] }] },
  { key: 'inspection_failed', name: 'Inspection failed → corrective action', description: 'A failed inspection creates defects; notify PM and partner and create a planning task.', trigger: 'inspection.failed', slaHours: 48,
    actions: [
      { type: 'create_task', assignTo: 'field:projectManagerId', title: 'Plan corrective actions for {{number}}', completionCriteria: 'All defects assigned with target dates' },
      { type: 'notify', to: 'partner_admins', title: 'Inspection {{number}} failed – {{defectCount}} defect(s) raised', severity: 'warning', channels: ['in_app', 'email'] },
    ] },

  // --- Finance ------------------------------------------------------------------
  { key: 'payment_recorded', name: 'Payment recorded → verification task', description: 'Finance must verify every recorded payment before it counts as received.', trigger: 'payment.recorded', slaHours: 24,
    actions: [{ type: 'create_task', assignTo: 'role:finance_manager', title: 'Verify payment {{number}} ({{amountFormatted}})', completionCriteria: 'Payment verified against bank record or rejected with reason' }] },
  { key: 'payment_verified', name: 'Payment verified → notify customer', description: 'Notify customer portal users that a payment was verified.', trigger: 'payment.verified',
    actions: [{ type: 'notify', to: 'customer_contacts', title: 'Payment {{number}} received and verified', channels: ['in_app'] }] },
  { key: 'payment_overdue', name: 'Payment milestone overdue → follow-up', description: 'Create a collection follow-up task when a milestone becomes overdue.', trigger: 'sla.payment_overdue', slaHours: 48,
    actions: [
      { type: 'create_task', assignTo: 'role:finance_manager', title: 'Follow up overdue payment: {{name}} ({{projectNumber}})', completionCriteria: 'Customer contacted; payment received or commitment date recorded' },
      { type: 'notify', to: 'customer_contacts', title: 'Payment milestone "{{name}}" is overdue', channels: ['in_app'] },
    ] },
  { key: 'payment_due', name: 'Payment milestone due → remind customer', description: 'Remind the customer when a milestone becomes due.', trigger: 'sla.payment_due',
    actions: [{ type: 'notify', to: 'customer_contacts', title: 'Payment milestone "{{name}}" is due', channels: ['in_app'] }] },

  // --- Maintenance ----------------------------------------------------------------
  { key: 'service_case_created', name: 'Service request → assignment task', description: 'New service case needs assignment to a service partner.', trigger: 'service.created', slaHours: 2,
    actions: [{ type: 'create_task', assignTo: 'role:service_manager', title: 'Assign service case {{number}} ({{priority}})', priority: 'high', completionCriteria: 'Service partner and technician assigned' }] },
  { key: 'service_assigned', name: 'Service assigned → notify partner', description: 'Notify the assigned service partner.', trigger: 'service.assigned',
    actions: [
      { type: 'notify', to: 'partner_admins', title: 'Service case {{number}} assigned to your company', channels: ['in_app', 'sms'] },
      { type: 'notify', to: 'field:assignedTechnicianId', title: 'Service case {{number}} assigned to you', channels: ['in_app', 'sms'] },
    ] },
  { key: 'service_sla_breached', name: 'Service SLA breached → escalate', description: 'Escalate when response or resolution SLA is breached.', trigger: 'sla.service_breached',
    actions: [
      { type: 'escalate', to: 'role:service_manager', title: 'SLA breached on {{number}} ({{breach}})', channels: ['in_app'] },
      { type: 'escalate', to: 'partner_admins', title: 'SLA breached on {{number}} ({{breach}})', channels: ['in_app'] },
    ] },
  { key: 'contract_expiring', name: 'AMC expiring → renewal task and customer notice', description: 'Notify the service team and customer before contract expiry.', trigger: 'sla.contract_expiring', slaHours: 72,
    actions: [
      { type: 'create_task', assignTo: 'role:service_manager', title: 'Renew maintenance contract {{number}} (expires {{endDate}})', completionCriteria: 'Renewal quoted to customer and outcome recorded' },
      { type: 'notify', to: 'customer_contacts', title: 'Your maintenance contract {{number}} expires on {{endDate}}', channels: ['in_app', 'email'] },
    ] },
  { key: 'visit_missed', name: 'Preventive visit missed → escalate', description: 'A scheduled preventive maintenance visit was not completed.', trigger: 'sla.visit_missed',
    actions: [{ type: 'escalate', to: 'role:service_manager', title: 'Preventive visit missed for asset {{assetNumber}} ({{scheduledDate}})', channels: ['in_app'] }] },
];
