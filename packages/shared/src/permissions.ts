import type { RoleKey } from './roles';

/**
 * Permission catalogue. Every server route checks one of these keys.
 * `*_all` permissions grant company-wide visibility; `*_own` / `*_assigned`
 * restrict to records the user owns or is assigned to. Partner and customer
 * users are additionally confined to their own partner / account by the
 * server-side record scope, regardless of permissions.
 */
export const PERMISSIONS = {
  // Platform & administration
  'admin.users': 'Create, edit and disable users',
  'admin.roles': 'Configure roles and permissions',
  'admin.settings': 'Manage business settings and picklists',
  'admin.workflows': 'Configure workflow, SLA and escalation rules',
  'admin.audit': 'View audit logs',
  'admin.integrations': 'Configure integrations',
  'admin.import_export': 'Bulk import and export data',
  'admin.system': 'View system health and backups',
  'approvals.decide': 'Decide approval requests routed to the user’s role',
  'dashboard.executive': 'View company-wide executive dashboard',
  'reports.sales': 'Sales reports',
  'reports.partner': 'Partner reports',
  'reports.project': 'Project reports',
  'reports.finance': 'Finance reports',
  'reports.maintenance': 'Maintenance reports',

  // CRM
  'lead.read_all': 'View all leads',
  'lead.read_own': 'View own leads',
  'lead.create': 'Create leads',
  'lead.update_own': 'Update own leads',
  'lead.update_all': 'Update any lead',
  'lead.assign': 'Assign and reassign leads',
  'lead.import': 'Import leads',
  'lead.export': 'Export leads',
  'account.read_all': 'View all accounts and contacts',
  'account.read_own': 'View own accounts',
  'account.create': 'Create accounts and contacts',
  'account.update': 'Update accounts, contacts and sites',
  'opportunity.read_all': 'View all opportunities',
  'opportunity.read_own': 'View own opportunities',
  'opportunity.update': 'Update opportunities',
  'activity.create': 'Log activities, notes and communication',

  // Survey
  'survey.read_all': 'View all surveys',
  'survey.read_assigned': 'View assigned surveys',
  'survey.request': 'Request a site survey',
  'survey.schedule': 'Schedule surveys and assign surveyors',
  'survey.perform': 'Record and submit assigned surveys',
  'survey.review': 'Review and approve surveys',

  // Catalogue & quotation
  'catalog.read': 'View product catalogue',
  'catalog.manage': 'Manage product catalogue and pricing',
  'quotation.read_all': 'View all quotations',
  'quotation.read_own': 'View own quotations',
  'quotation.create': 'Create quotations and revisions',
  'quotation.edit': 'Edit draft quotations',
  'quotation.submit': 'Submit quotations for review',
  'quotation.review': 'Review submitted quotations',
  'quotation.send': 'Send approved quotations to customers',
  'quotation.view_cost': 'View internal cost and margin',
  'quotation.record_decision': 'Record customer acceptance or rejection',

  // Partner management
  'partner.read_all': 'View partner directory and profiles',
  'partner.onboard': 'Onboard and edit partners',
  'partner.verify': 'Make partner verification decisions',
  'partner.suspend': 'Suspend and reactivate partners',
  'partner.view_bank': 'View partner bank information',
  'partner.manage_tiers': 'Manage partner tiers',
  'partner.agreements': 'Manage partner commercial agreements',
  'proposal.invite': 'Invite partners to submit proposals',
  'proposal.read_all': 'View all partner proposals',
  'proposal.select': 'Shortlist and propose partner selection',

  // Partner portal (always confined to the user’s own partner company)
  'partner_portal.profile': 'Manage own partner profile and documents',
  'partner_portal.users': 'Manage own partner staff',
  'partner_portal.proposals': 'Respond to invitations and submit proposals',
  'partner_portal.projects': 'View assigned projects and work orders',
  'partner_portal.finance': 'View own payouts and commission statements',

  // Projects & installation
  'project.read_all': 'View all projects',
  'project.read_own': 'View managed projects',
  'project.create': 'Create projects from accepted quotations',
  'project.manage': 'Manage milestones, tasks and schedule',
  'project.close': 'Approve project closure',
  'project.change_request': 'Raise change requests and variations',
  'workorder.read_all': 'View all work orders',
  'workorder.manage': 'Create and assign work orders',
  'workorder.execute': 'Execute assigned work orders',
  'workorder.review': 'Review submitted work orders',
  'material.manage': 'Manage material records',
  'issue.manage': 'Raise and manage project issues',

  // Quality
  'inspection.read_all': 'View all inspections',
  'inspection.schedule': 'Schedule inspections and manage templates',
  'inspection.perform': 'Perform inspections and decide results',
  'defect.manage': 'Manage defects and corrective actions',
  'handover.manage': 'Prepare handover records',

  // Finance
  'finance.read': 'View finance data',
  'invoice.manage': 'Create and issue invoices and payment schedules',
  'payment.record': 'Record received payments',
  'payment.verify': 'Verify or reject payments',
  'payment.reconcile': 'Reconcile payments with bank records',
  'refund.request': 'Request refunds and reversals',
  'refund.approve': 'Approve refunds and reversals',
  'commission.read': 'View commission ledger and statements',
  'commission.rules': 'Configure commission rules',
  'commission.review': 'Generate and review commission statements',
  'payout.manage': 'Record partner payouts and settlements',

  // Maintenance
  'asset.read_all': 'View asset register',
  'asset.manage': 'Register and edit assets',
  'contract.read_all': 'View maintenance contracts',
  'contract.manage': 'Manage maintenance contracts and renewals',
  'service.read_all': 'View all service cases',
  'service.create': 'Create service requests',
  'service.assign': 'Assign service cases and schedule visits',
  'service.execute': 'Work on assigned service cases',

  // Customer portal (always confined to the customer’s own accounts)
  'portal.customer': 'Customer self-service portal',

  // Documents
  'document.upload': 'Upload documents to visible records',
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

const ALL = PERMISSION_KEYS;
const pick = (...keys: PermissionKey[]) => keys;
const without = (...keys: PermissionKey[]) => ALL.filter((k) => !keys.includes(k));

/** Default role → permission matrix. Seeded into role_permissions; editable by Super Admin. */
export const DEFAULT_ROLE_PERMISSIONS: Record<RoleKey, PermissionKey[]> = {
  super_admin: without('partner_portal.profile', 'partner_portal.users', 'partner_portal.proposals', 'partner_portal.projects', 'partner_portal.finance', 'portal.customer', 'workorder.execute', 'service.execute', 'survey.perform'),
  executive: pick(
    'dashboard.executive', 'approvals.decide', 'admin.audit',
    'reports.sales', 'reports.partner', 'reports.project', 'reports.finance', 'reports.maintenance',
    'lead.read_all', 'account.read_all', 'opportunity.read_all', 'survey.read_all', 'catalog.read',
    'quotation.read_all', 'quotation.view_cost', 'partner.read_all', 'proposal.read_all',
    'project.read_all', 'project.close', 'workorder.read_all', 'inspection.read_all',
    'finance.read', 'commission.read', 'asset.read_all', 'contract.read_all', 'service.read_all', 'activity.create',
  ),
  sales_manager: pick(
    'approvals.decide', 'reports.sales', 'lead.read_all', 'lead.create', 'lead.update_all', 'lead.assign', 'lead.import', 'lead.export',
    'account.read_all', 'account.create', 'account.update', 'opportunity.read_all', 'opportunity.update', 'activity.create',
    'survey.read_all', 'survey.request', 'survey.schedule', 'survey.review', 'catalog.read', 'quotation.read_all', 'quotation.create', 'quotation.edit',
    'quotation.submit', 'quotation.review', 'quotation.send', 'quotation.view_cost', 'quotation.record_decision', 'partner.read_all',
    'proposal.invite', 'proposal.read_all', 'proposal.select', 'project.read_all', 'project.create', 'document.upload', 'service.create',
  ),
  sales_rep: pick(
    'lead.read_own', 'lead.create', 'lead.update_own', 'account.read_own', 'account.create', 'account.update', 'opportunity.read_own',
    'opportunity.update', 'activity.create', 'survey.request', 'catalog.read', 'quotation.read_own', 'quotation.send',
    'quotation.record_decision', 'document.upload', 'service.create',
  ),
  surveyor: pick('survey.read_assigned', 'survey.perform', 'activity.create', 'document.upload', 'catalog.read'),
  estimator: pick(
    'catalog.read', 'catalog.manage', 'quotation.read_all', 'quotation.create', 'quotation.edit', 'quotation.submit',
    'quotation.view_cost', 'survey.read_all', 'account.read_all', 'opportunity.read_all', 'lead.read_all', 'proposal.read_all',
    'partner.read_all', 'activity.create', 'document.upload',
  ),
  project_manager: pick(
    'project.read_own', 'project.create', 'project.manage', 'project.change_request', 'workorder.read_all', 'workorder.manage',
    'workorder.review', 'material.manage', 'issue.manage', 'inspection.read_all', 'inspection.schedule', 'defect.manage',
    'handover.manage', 'partner.read_all', 'account.read_all', 'activity.create', 'document.upload', 'reports.project', 'approvals.decide',
  ),
  qa_inspector: pick('inspection.read_all', 'inspection.perform', 'defect.manage', 'project.read_all', 'workorder.read_all', 'activity.create', 'document.upload'),
  finance_manager: pick(
    'finance.read', 'invoice.manage', 'payment.record', 'payment.verify', 'payment.reconcile', 'refund.request', 'refund.approve',
    'commission.read', 'commission.rules', 'commission.review', 'payout.manage', 'reports.finance', 'partner.read_all', 'partner.view_bank',
    'partner.agreements', 'project.read_all', 'account.read_all', 'approvals.decide', 'activity.create', 'document.upload', 'contract.read_all',
  ),
  service_manager: pick(
    'asset.read_all', 'asset.manage', 'contract.read_all', 'contract.manage', 'service.read_all', 'service.create', 'service.assign',
    'reports.maintenance', 'partner.read_all', 'account.read_all', 'project.read_all', 'activity.create', 'document.upload',
  ),
  partner_admin: pick(
    'partner_portal.profile', 'partner_portal.users', 'partner_portal.proposals', 'partner_portal.projects', 'partner_portal.finance',
    'workorder.execute', 'service.execute', 'issue.manage', 'document.upload', 'activity.create',
  ),
  partner_technician: pick('partner_portal.projects', 'workorder.execute', 'service.execute', 'issue.manage', 'document.upload'),
  customer: pick('portal.customer', 'service.create', 'document.upload'),
};
