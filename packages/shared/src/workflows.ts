import type { PermissionKey } from './permissions';

export type Tone = 'neutral' | 'info' | 'warning' | 'success' | 'danger' | 'progress';

export interface StateDef {
  key: string;
  label: string;
  tone: Tone;
  terminal?: boolean;
}

export interface TransitionDef {
  /** Unique action key, used by the transition API: POST /api/<object>/:id/transition { action } */
  action: string;
  label: string;
  from: string[];
  to: string;
  /** Any of these permissions allows the transition (subject to record scope). */
  permissions: PermissionKey[];
  /** Fields the caller must supply (e.g. a reason). */
  requires?: ('reason' | 'comment')[];
  /** System transitions are performed only by domain services, never directly by users. */
  system?: boolean;
  /** Style hint for buttons. */
  intent?: 'primary' | 'danger' | 'default';
}

export interface MachineDef {
  object: string;
  initial: string;
  states: StateDef[];
  transitions: TransitionDef[];
}

const s = (key: string, label: string, tone: Tone, terminal = false): StateDef => ({ key, label, tone, terminal });

const OPEN_LEAD = ['new', 'contacted', 'qualified', 'survey_required', 'survey_completed', 'quotation_in_progress', 'quotation_sent', 'negotiation'];

export const MACHINES = {
  lead: {
    object: 'lead',
    initial: 'new',
    states: [
      s('new', 'New', 'info'), s('contacted', 'Contacted', 'progress'), s('qualified', 'Qualified', 'progress'),
      s('survey_required', 'Survey Required', 'warning'), s('survey_completed', 'Survey Completed', 'progress'),
      s('quotation_in_progress', 'Quotation in Progress', 'progress'), s('quotation_sent', 'Quotation Sent', 'progress'),
      s('negotiation', 'Negotiation', 'warning'), s('won', 'Won', 'success', true), s('lost', 'Lost', 'danger', true),
      s('on_hold', 'On Hold', 'neutral'),
    ],
    transitions: [
      { action: 'mark_contacted', label: 'Mark Contacted', from: ['new'], to: 'contacted', permissions: ['lead.update_own', 'lead.update_all'], intent: 'primary' },
      { action: 'qualify', label: 'Qualify & Convert', from: ['new', 'contacted'], to: 'qualified', permissions: ['lead.update_own', 'lead.update_all'], intent: 'primary' },
      { action: 'survey_requested', label: 'Survey Requested', from: ['qualified', 'survey_completed', 'quotation_in_progress'], to: 'survey_required', permissions: ['survey.request'], system: true },
      { action: 'survey_completed', label: 'Survey Completed', from: ['survey_required'], to: 'survey_completed', permissions: ['survey.review'], system: true },
      { action: 'quotation_started', label: 'Quotation Started', from: ['qualified', 'survey_completed', 'survey_required'], to: 'quotation_in_progress', permissions: ['quotation.create'], system: true },
      { action: 'quotation_sent', label: 'Quotation Sent', from: ['quotation_in_progress', 'negotiation', 'survey_completed', 'qualified'], to: 'quotation_sent', permissions: ['quotation.send'], system: true },
      { action: 'start_negotiation', label: 'Start Negotiation', from: ['quotation_sent'], to: 'negotiation', permissions: ['lead.update_own', 'lead.update_all'] },
      { action: 'won', label: 'Won', from: ['quotation_sent', 'negotiation'], to: 'won', permissions: ['quotation.record_decision'], system: true },
      { action: 'mark_lost', label: 'Mark Lost', from: OPEN_LEAD.concat('on_hold'), to: 'lost', permissions: ['lead.update_own', 'lead.update_all'], requires: ['reason'], intent: 'danger' },
      { action: 'hold', label: 'Put On Hold', from: OPEN_LEAD, to: 'on_hold', permissions: ['lead.update_own', 'lead.update_all'], requires: ['reason'] },
      { action: 'resume', label: 'Resume', from: ['on_hold'], to: 'contacted', permissions: ['lead.update_own', 'lead.update_all'] },
    ],
  },

  survey: {
    object: 'survey',
    initial: 'scheduled',
    states: [
      s('scheduled', 'Scheduled', 'info'), s('in_progress', 'In Progress', 'progress'), s('submitted', 'Submitted', 'progress'),
      s('under_review', 'Under Review', 'warning'), s('approved', 'Approved', 'success', true), s('rejected', 'Rejected', 'danger', true),
      s('resurvey_required', 'Re-survey Required', 'warning'),
    ],
    transitions: [
      { action: 'start', label: 'Start Survey', from: ['scheduled'], to: 'in_progress', permissions: ['survey.perform'], intent: 'primary' },
      { action: 'submit', label: 'Submit Report', from: ['in_progress'], to: 'submitted', permissions: ['survey.perform'], system: true },
      { action: 'begin_review', label: 'Begin Review', from: ['submitted'], to: 'under_review', permissions: ['survey.review'], intent: 'primary' },
      { action: 'approve', label: 'Approve Survey', from: ['under_review'], to: 'approved', permissions: ['survey.review'], requires: ['comment'], intent: 'primary' },
      { action: 'reject', label: 'Reject', from: ['under_review'], to: 'rejected', permissions: ['survey.review'], requires: ['reason'], intent: 'danger' },
      { action: 'request_resurvey', label: 'Require Re-survey', from: ['under_review', 'submitted'], to: 'resurvey_required', permissions: ['survey.review', 'survey.perform'], requires: ['reason'] },
      { action: 'reschedule', label: 'Reschedule', from: ['resurvey_required'], to: 'scheduled', permissions: ['survey.schedule'] },
    ],
  },

  quotation: {
    object: 'quotation',
    initial: 'draft',
    states: [
      s('draft', 'Draft', 'neutral'), s('under_review', 'Under Review', 'progress'), s('approval_pending', 'Approval Pending', 'warning'),
      s('approved', 'Approved', 'success'), s('sent', 'Sent', 'info'), s('viewed', 'Viewed', 'info'), s('negotiation', 'Negotiation', 'warning'),
      s('accepted', 'Accepted', 'success', true), s('rejected', 'Rejected', 'danger', true), s('expired', 'Expired', 'neutral', true),
      s('superseded', 'Superseded', 'neutral', true),
    ],
    transitions: [
      { action: 'submit', label: 'Submit for Review', from: ['draft'], to: 'under_review', permissions: ['quotation.submit'], system: true },
      { action: 'review', label: 'Complete Review', from: ['under_review'], to: 'approved', permissions: ['quotation.review'], system: true },
      { action: 'request_changes', label: 'Request Changes', from: ['under_review', 'approval_pending'], to: 'draft', permissions: ['quotation.review'], requires: ['reason'], system: true },
      { action: 'send', label: 'Send to Customer', from: ['approved'], to: 'sent', permissions: ['quotation.send'], system: true },
      { action: 'viewed', label: 'Viewed', from: ['sent'], to: 'viewed', permissions: ['portal.customer'], system: true },
      { action: 'negotiate', label: 'Negotiation', from: ['sent', 'viewed'], to: 'negotiation', permissions: ['quotation.send', 'quotation.record_decision'] },
      { action: 'accept', label: 'Record Acceptance', from: ['sent', 'viewed', 'negotiation'], to: 'accepted', permissions: ['quotation.record_decision', 'portal.customer'], system: true },
      { action: 'reject', label: 'Record Rejection', from: ['sent', 'viewed', 'negotiation'], to: 'rejected', permissions: ['quotation.record_decision', 'portal.customer'], requires: ['reason'], system: true },
      { action: 'expire', label: 'Expire', from: ['draft', 'under_review', 'approval_pending', 'approved', 'sent', 'viewed', 'negotiation'], to: 'expired', permissions: ['quotation.review'], system: true },
    ],
  },

  partner: {
    object: 'partner',
    initial: 'application_submitted',
    states: [
      s('application_submitted', 'Application Submitted', 'info'), s('document_review', 'Document Review', 'progress'),
      s('verification_pending', 'Verification Pending', 'warning'), s('more_info_required', 'More Information Required', 'warning'),
      s('approved', 'Approved', 'success'), s('rejected', 'Rejected', 'danger', true), s('active', 'Active', 'success'), s('suspended', 'Suspended', 'danger'),
    ],
    transitions: [
      { action: 'start_review', label: 'Start Document Review', from: ['application_submitted'], to: 'document_review', permissions: ['partner.onboard', 'partner.verify'], intent: 'primary' },
      { action: 'send_for_verification', label: 'Send for Verification', from: ['document_review'], to: 'verification_pending', permissions: ['partner.onboard', 'partner.verify'], intent: 'primary' },
      { action: 'request_info', label: 'Request More Information', from: ['document_review', 'verification_pending'], to: 'more_info_required', permissions: ['partner.onboard', 'partner.verify'], requires: ['reason'] },
      { action: 'resubmit', label: 'Resubmit', from: ['more_info_required'], to: 'document_review', permissions: ['partner.onboard', 'partner_portal.profile'] },
      { action: 'approve', label: 'Approve Verification', from: ['verification_pending'], to: 'approved', permissions: ['partner.verify'], requires: ['comment'], intent: 'primary', system: true },
      { action: 'reject', label: 'Reject', from: ['document_review', 'verification_pending'], to: 'rejected', permissions: ['partner.verify'], requires: ['reason'], intent: 'danger' },
      { action: 'activate', label: 'Activate', from: ['approved'], to: 'active', permissions: ['partner.verify'], intent: 'primary', system: true },
      { action: 'suspend', label: 'Suspend', from: ['active', 'approved'], to: 'suspended', permissions: ['partner.suspend'], requires: ['reason'], intent: 'danger' },
      { action: 'reactivate', label: 'Reactivate', from: ['suspended'], to: 'active', permissions: ['partner.suspend'], requires: ['comment'], system: true },
    ],
  },

  partner_proposal: {
    object: 'partner_proposal',
    initial: 'invited',
    states: [
      s('invited', 'Invited', 'info'), s('declined', 'Declined', 'neutral', true), s('submitted', 'Submitted', 'progress'),
      s('shortlisted', 'Shortlisted', 'warning'), s('selection_pending', 'Selection Pending Approval', 'warning'), s('selected', 'Selected', 'success', true),
      s('unsuccessful', 'Unsuccessful', 'neutral', true), s('withdrawn', 'Withdrawn', 'neutral', true), s('expired', 'Expired', 'neutral', true),
    ],
    transitions: [
      { action: 'decline', label: 'Decline Invitation', from: ['invited'], to: 'declined', permissions: ['partner_portal.proposals'], requires: ['reason'], system: true },
      { action: 'submit', label: 'Submit Proposal', from: ['invited'], to: 'submitted', permissions: ['partner_portal.proposals'], system: true },
      { action: 'shortlist', label: 'Shortlist', from: ['submitted'], to: 'shortlisted', permissions: ['proposal.select'], intent: 'primary' },
      { action: 'mark_unsuccessful', label: 'Mark Unsuccessful', from: ['submitted', 'shortlisted'], to: 'unsuccessful', permissions: ['proposal.select'], requires: ['reason'] },
      { action: 'withdraw', label: 'Withdraw', from: ['invited', 'submitted', 'shortlisted'], to: 'withdrawn', permissions: ['partner_portal.proposals'], requires: ['reason'], system: true },
      { action: 'request_selection', label: 'Request Selection Approval', from: ['shortlisted', 'submitted'], to: 'selection_pending', permissions: ['proposal.select'], system: true },
      { action: 'selection_approved', label: 'Selected', from: ['selection_pending'], to: 'selected', permissions: ['approvals.decide'], system: true },
      { action: 'selection_rejected', label: 'Selection Rejected', from: ['selection_pending'], to: 'shortlisted', permissions: ['approvals.decide'], system: true },
      { action: 'expire', label: 'Expire', from: ['invited'], to: 'expired', permissions: ['proposal.invite'], system: true },
    ],
  },

  project: {
    object: 'project',
    initial: 'draft',
    states: [
      s('draft', 'Draft', 'neutral'), s('confirmed', 'Confirmed', 'info'), s('planning', 'Planning', 'progress'),
      s('site_readiness', 'Site Readiness', 'progress'), s('procurement', 'Procurement', 'progress'),
      s('ready_for_installation', 'Ready for Installation', 'info'), s('installation_in_progress', 'Installation in Progress', 'progress'),
      s('qa_pending', 'QA Pending', 'warning'), s('handover_pending', 'Handover Pending', 'warning'), s('completed', 'Completed', 'success'),
      s('closed', 'Closed', 'success', true), s('on_hold', 'On Hold', 'neutral'), s('cancelled', 'Cancelled', 'danger', true),
    ],
    transitions: [
      { action: 'confirm', label: 'Confirm Order', from: ['draft'], to: 'confirmed', permissions: ['project.manage'], intent: 'primary' },
      { action: 'start_planning', label: 'Start Planning', from: ['confirmed'], to: 'planning', permissions: ['project.manage'], intent: 'primary' },
      { action: 'site_readiness', label: 'Site Readiness', from: ['planning'], to: 'site_readiness', permissions: ['project.manage'], intent: 'primary' },
      { action: 'procurement', label: 'Start Procurement', from: ['site_readiness'], to: 'procurement', permissions: ['project.manage'], intent: 'primary' },
      { action: 'ready_for_installation', label: 'Ready for Installation', from: ['procurement'], to: 'ready_for_installation', permissions: ['project.manage'], intent: 'primary' },
      { action: 'start_installation', label: 'Start Installation', from: ['ready_for_installation'], to: 'installation_in_progress', permissions: ['project.manage'], intent: 'primary' },
      { action: 'request_qa', label: 'Request QA', from: ['installation_in_progress'], to: 'qa_pending', permissions: ['project.manage'], intent: 'primary' },
      { action: 'qa_cleared', label: 'QA Cleared → Handover', from: ['qa_pending'], to: 'handover_pending', permissions: ['project.manage'], intent: 'primary' },
      { action: 'complete', label: 'Mark Completed', from: ['handover_pending'], to: 'completed', permissions: ['project.manage'], intent: 'primary' },
      { action: 'close', label: 'Close Project', from: ['completed'], to: 'closed', permissions: ['project.close'], system: true },
      { action: 'hold', label: 'Put On Hold', from: ['confirmed', 'planning', 'site_readiness', 'procurement', 'ready_for_installation', 'installation_in_progress', 'qa_pending', 'handover_pending'], to: 'on_hold', permissions: ['project.manage'], requires: ['reason'] },
      { action: 'resume', label: 'Resume', from: ['on_hold'], to: 'planning', permissions: ['project.manage'], system: true },
      { action: 'cancel', label: 'Cancel Project', from: ['draft', 'confirmed', 'planning', 'site_readiness', 'procurement', 'on_hold'], to: 'cancelled', permissions: ['project.close'], requires: ['reason'], intent: 'danger' },
    ],
  },

  work_order: {
    object: 'work_order',
    initial: 'not_started',
    states: [
      s('not_started', 'Not Started', 'neutral'), s('assigned', 'Assigned', 'info'), s('in_progress', 'In Progress', 'progress'),
      s('blocked', 'Blocked', 'danger'), s('submitted_for_review', 'Submitted for Review', 'warning'), s('approved', 'Approved', 'success'),
      s('rework_required', 'Rework Required', 'danger'), s('completed', 'Completed', 'success', true),
    ],
    transitions: [
      { action: 'start', label: 'Start Work', from: ['assigned', 'rework_required'], to: 'in_progress', permissions: ['workorder.execute'], intent: 'primary' },
      { action: 'block', label: 'Report Blocker', from: ['in_progress'], to: 'blocked', permissions: ['workorder.execute', 'workorder.manage'], requires: ['reason'], intent: 'danger' },
      { action: 'unblock', label: 'Resume Work', from: ['blocked'], to: 'in_progress', permissions: ['workorder.execute', 'workorder.manage'] },
      { action: 'submit', label: 'Submit for Review', from: ['in_progress'], to: 'submitted_for_review', permissions: ['workorder.execute'], system: true },
      { action: 'approve', label: 'Approve', from: ['submitted_for_review'], to: 'approved', permissions: ['workorder.review'], system: true },
      { action: 'request_rework', label: 'Request Rework', from: ['submitted_for_review'], to: 'rework_required', permissions: ['workorder.review'], requires: ['reason'], system: true },
      { action: 'complete', label: 'Mark Completed', from: ['approved'], to: 'completed', permissions: ['workorder.review', 'workorder.manage'], intent: 'primary' },
    ],
  },

  inspection: {
    object: 'inspection',
    initial: 'scheduled',
    states: [
      s('scheduled', 'Scheduled', 'info'), s('in_progress', 'In Progress', 'progress'), s('passed', 'Passed', 'success', true),
      s('failed', 'Failed', 'danger', true), s('cancelled', 'Cancelled', 'neutral', true),
    ],
    transitions: [
      { action: 'start', label: 'Start Inspection', from: ['scheduled'], to: 'in_progress', permissions: ['inspection.perform'], intent: 'primary' },
      { action: 'pass', label: 'Pass', from: ['in_progress'], to: 'passed', permissions: ['inspection.perform'], system: true },
      { action: 'fail', label: 'Fail', from: ['in_progress'], to: 'failed', permissions: ['inspection.perform'], system: true },
      { action: 'cancel', label: 'Cancel', from: ['scheduled', 'in_progress'], to: 'cancelled', permissions: ['inspection.schedule'], requires: ['reason'] },
    ],
  },

  defect: {
    object: 'defect',
    initial: 'open',
    states: [
      s('open', 'Open', 'danger'), s('assigned', 'Assigned', 'warning'), s('correction_in_progress', 'Correction in Progress', 'progress'),
      s('submitted_for_reinspection', 'Submitted for Reinspection', 'warning'), s('verified', 'Verified', 'success'),
      s('rejected', 'Correction Rejected', 'danger'), s('closed', 'Closed', 'success', true),
    ],
    transitions: [
      { action: 'assign', label: 'Assign', from: ['open'], to: 'assigned', permissions: ['defect.manage'], system: true },
      { action: 'start_correction', label: 'Start Correction', from: ['assigned', 'rejected'], to: 'correction_in_progress', permissions: ['defect.manage', 'workorder.execute'], intent: 'primary' },
      { action: 'submit_for_reinspection', label: 'Submit for Reinspection', from: ['correction_in_progress'], to: 'submitted_for_reinspection', permissions: ['defect.manage', 'workorder.execute'], requires: ['comment'], intent: 'primary' },
      { action: 'verify', label: 'Verify Correction', from: ['submitted_for_reinspection'], to: 'verified', permissions: ['inspection.perform'], requires: ['comment'], intent: 'primary' },
      { action: 'reject', label: 'Reject Correction', from: ['submitted_for_reinspection'], to: 'rejected', permissions: ['inspection.perform'], requires: ['reason'], intent: 'danger' },
      { action: 'close', label: 'Close', from: ['verified'], to: 'closed', permissions: ['defect.manage', 'inspection.perform'] },
    ],
  },

  payment_schedule: {
    object: 'payment_schedule',
    initial: 'pending',
    states: [
      s('pending', 'Pending', 'neutral'), s('due', 'Due', 'info'), s('partially_paid', 'Partially Paid', 'warning'), s('paid', 'Paid', 'success'),
      s('overdue', 'Overdue', 'danger'), s('disputed', 'Disputed', 'danger'), s('reversed', 'Reversed', 'neutral'),
    ],
    transitions: [
      { action: 'dispute', label: 'Mark Disputed', from: ['due', 'partially_paid', 'overdue', 'paid'], to: 'disputed', permissions: ['payment.verify'], requires: ['reason'], intent: 'danger' },
      { action: 'resolve_dispute', label: 'Resolve Dispute', from: ['disputed'], to: 'due', permissions: ['payment.verify'], requires: ['comment'], system: true },
    ],
  },

  payment: {
    object: 'payment',
    initial: 'pending_verification',
    states: [
      s('pending_verification', 'Pending Verification', 'warning'), s('verified', 'Verified', 'success'), s('rejected', 'Verification Failed', 'danger', true),
      s('reversed', 'Reversed', 'neutral', true),
    ],
    transitions: [
      { action: 'verify', label: 'Verify Payment', from: ['pending_verification'], to: 'verified', permissions: ['payment.verify'], system: true },
      { action: 'reject', label: 'Reject Payment', from: ['pending_verification'], to: 'rejected', permissions: ['payment.verify'], requires: ['reason'], system: true },
      { action: 'reverse', label: 'Reverse', from: ['verified'], to: 'reversed', permissions: ['refund.approve'], requires: ['reason'], system: true },
    ],
  },

  commission_statement: {
    object: 'commission_statement',
    initial: 'draft',
    states: [
      s('draft', 'Draft', 'neutral'), s('under_review', 'Under Review', 'progress'), s('approved', 'Approved', 'success'),
      s('payable', 'Payable', 'warning'), s('paid', 'Paid', 'success', true), s('disputed', 'Disputed', 'danger'), s('cancelled', 'Cancelled', 'neutral', true),
    ],
    transitions: [
      { action: 'submit_review', label: 'Submit for Review', from: ['draft'], to: 'under_review', permissions: ['commission.review'], system: true },
      { action: 'approved', label: 'Approved', from: ['under_review'], to: 'approved', permissions: ['approvals.decide'], system: true },
      { action: 'make_payable', label: 'Make Payable', from: ['approved'], to: 'payable', permissions: ['commission.review'], system: true },
      { action: 'mark_paid', label: 'Mark Paid', from: ['payable'], to: 'paid', permissions: ['payout.manage'], system: true },
      { action: 'dispute', label: 'Dispute', from: ['under_review', 'approved', 'payable'], to: 'disputed', permissions: ['commission.review', 'partner_portal.finance'], requires: ['reason'], system: true },
      { action: 'resolve', label: 'Resolve Dispute', from: ['disputed'], to: 'under_review', permissions: ['commission.review'], requires: ['comment'], system: true },
      { action: 'cancel', label: 'Cancel Statement', from: ['draft', 'under_review', 'disputed'], to: 'cancelled', permissions: ['commission.review'], requires: ['reason'], system: true },
    ],
  },

  service_case: {
    object: 'service_case',
    initial: 'new',
    states: [
      s('new', 'New', 'info'), s('assigned', 'Assigned', 'warning'), s('accepted', 'Accepted', 'progress'), s('in_progress', 'In Progress', 'progress'),
      s('waiting_for_parts', 'Waiting for Parts', 'warning'), s('resolved', 'Resolved', 'success'), s('customer_confirmation', 'Customer Confirmation', 'warning'),
      s('closed', 'Closed', 'success', true), s('reopened', 'Reopened', 'danger'),
    ],
    transitions: [
      { action: 'assign', label: 'Assign', from: ['new', 'reopened'], to: 'assigned', permissions: ['service.assign'], system: true },
      { action: 'accept', label: 'Accept', from: ['assigned'], to: 'accepted', permissions: ['service.execute', 'service.assign'], intent: 'primary' },
      { action: 'start', label: 'Start Work', from: ['accepted'], to: 'in_progress', permissions: ['service.execute', 'service.assign'], intent: 'primary' },
      { action: 'wait_parts', label: 'Waiting for Parts', from: ['in_progress'], to: 'waiting_for_parts', permissions: ['service.execute', 'service.assign'], requires: ['reason'] },
      { action: 'parts_received', label: 'Parts Received', from: ['waiting_for_parts'], to: 'in_progress', permissions: ['service.execute', 'service.assign'] },
      { action: 'resolve', label: 'Resolve', from: ['in_progress'], to: 'resolved', permissions: ['service.execute', 'service.assign'], requires: ['comment'], system: true },
      { action: 'request_confirmation', label: 'Request Customer Confirmation', from: ['resolved'], to: 'customer_confirmation', permissions: ['service.assign', 'service.execute'], intent: 'primary' },
      { action: 'confirm_close', label: 'Confirm & Close', from: ['customer_confirmation', 'resolved'], to: 'closed', permissions: ['portal.customer', 'service.assign'], system: true },
      { action: 'reopen', label: 'Reopen', from: ['customer_confirmation', 'resolved', 'closed'], to: 'reopened', permissions: ['portal.customer', 'service.assign'], requires: ['reason'], intent: 'danger' },
    ],
  },

  maintenance_contract: {
    object: 'maintenance_contract',
    initial: 'draft',
    states: [
      s('draft', 'Draft', 'neutral'), s('active', 'Active', 'success'), s('expiring', 'Expiring Soon', 'warning'), s('expired', 'Expired', 'danger', true),
      s('renewed', 'Renewed', 'success', true), s('cancelled', 'Cancelled', 'neutral', true),
    ],
    transitions: [
      { action: 'activate', label: 'Activate', from: ['draft'], to: 'active', permissions: ['contract.manage'], intent: 'primary' },
      { action: 'mark_expiring', label: 'Mark Expiring', from: ['active'], to: 'expiring', permissions: ['contract.manage'], system: true },
      { action: 'expire', label: 'Expire', from: ['active', 'expiring'], to: 'expired', permissions: ['contract.manage'], system: true },
      { action: 'renewed', label: 'Renewed', from: ['active', 'expiring', 'expired'], to: 'renewed', permissions: ['contract.manage'], system: true },
      { action: 'cancel', label: 'Cancel', from: ['draft', 'active', 'expiring'], to: 'cancelled', permissions: ['contract.manage'], requires: ['reason'], intent: 'danger' },
    ],
  },

  task: {
    object: 'task',
    initial: 'open',
    states: [s('open', 'Open', 'info'), s('in_progress', 'In Progress', 'progress'), s('done', 'Done', 'success', true), s('cancelled', 'Cancelled', 'neutral', true)],
    transitions: [],
  },

  approval_request: {
    object: 'approval_request',
    initial: 'pending',
    states: [s('pending', 'Pending', 'warning'), s('approved', 'Approved', 'success', true), s('rejected', 'Rejected', 'danger', true), s('cancelled', 'Cancelled', 'neutral', true)],
    transitions: [],
  },
} satisfies Record<string, MachineDef>;

export type MachineKey = keyof typeof MACHINES;

export function getMachine(object: string): MachineDef | undefined {
  return (MACHINES as Record<string, MachineDef>)[object];
}

export function stateOf(object: string, key: string | null | undefined): StateDef | undefined {
  if (!key) return undefined;
  return getMachine(object)?.states.find((st) => st.key === key);
}

export function findTransition(object: string, action: string): TransitionDef | undefined {
  return getMachine(object)?.transitions.find((t) => t.action === action);
}

/** Transitions available from a state for a holder of `perms` (system transitions excluded unless includeSystem). */
export function availableTransitions(object: string, from: string, perms: Iterable<string>, includeSystem = false): TransitionDef[] {
  const set = new Set(perms);
  return (getMachine(object)?.transitions ?? []).filter(
    (t) => t.from.includes(from) && (includeSystem || !t.system) && t.permissions.some((p) => set.has(p)),
  );
}

/** Project phases (milestones) generated on project creation. Configurable via settings; this is the default template. */
export const DEFAULT_PROJECT_PHASES = [
  { key: 'order_confirmation', name: 'Order confirmation', days: 3 },
  { key: 'contract_documentation', name: 'Contract and documentation', days: 7 },
  { key: 'site_readiness', name: 'Site readiness', days: 14 },
  { key: 'technical_review', name: 'Technical review', days: 5 },
  { key: 'material_planning', name: 'Material planning', days: 5 },
  { key: 'material_procurement', name: 'Material procurement', days: 30 },
  { key: 'material_availability', name: 'Material availability', days: 5 },
  { key: 'installation_planning', name: 'Installation planning', days: 3 },
  { key: 'installation_execution', name: 'Installation execution', days: 30 },
  { key: 'quality_inspection', name: 'Quality inspection', days: 5 },
  { key: 'handover', name: 'Handover', days: 3 },
  { key: 'project_closure', name: 'Project closure', days: 3 },
] as const;
