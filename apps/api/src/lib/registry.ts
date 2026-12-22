import { DEFAULT_PICKLISTS } from '@aiec/shared';
import { notFound } from './errors';
import { has, type Actor } from './actor';
import { schema as s } from '../db';

export interface ObjectDef {
  key: string;
  label: string;
  plural: string;
  table: any;
  title: (row: any) => string;
  search: string[]; // property names of text columns
  defaultSort: { field: string; dir: 'asc' | 'desc' };
  statusField?: string;
  machine?: string;
  softDelete?: boolean;
  orgScoped?: boolean; // has org_id column
  dateField?: string; // calendar view date
  redact?: (a: Actor, row: any) => any;
}

const omit = (row: any, ...keys: string[]) => {
  const r = { ...row };
  for (const k of keys) if (k in r) r[k] = undefined;
  for (const k of keys) delete r[k];
  return r;
};

export const OBJECTS: Record<string, ObjectDef> = {
  lead: { key: 'lead', label: 'Lead', plural: 'Leads', table: s.leads, title: (r) => `${r.number} · ${r.customerName}`, search: ['number', 'customerName', 'mobile', 'email', 'buildingName', 'city'], defaultSort: { field: 'createdAt', dir: 'desc' }, statusField: 'status', machine: 'lead', softDelete: true, orgScoped: true, dateField: 'nextFollowUpAt' },
  account: { key: 'account', label: 'Account', plural: 'Accounts', table: s.accounts, title: (r) => r.name, search: ['number', 'name', 'phone', 'email', 'city', 'gstin'], defaultSort: { field: 'name', dir: 'asc' }, softDelete: true, orgScoped: true },
  contact: { key: 'contact', label: 'Contact', plural: 'Contacts', table: s.contacts, title: (r) => r.name, search: ['name', 'mobile', 'email'], defaultSort: { field: 'name', dir: 'asc' }, softDelete: true, orgScoped: true },
  site: { key: 'site', label: 'Site', plural: 'Sites', table: s.sites, title: (r) => r.name, search: ['name', 'address', 'city'], defaultSort: { field: 'name', dir: 'asc' }, softDelete: true, orgScoped: true },
  opportunity: { key: 'opportunity', label: 'Opportunity', plural: 'Opportunities', table: s.opportunities, title: (r) => `${r.number} · ${r.name}`, search: ['number', 'name'], defaultSort: { field: 'createdAt', dir: 'desc' }, statusField: 'stage', softDelete: true, orgScoped: true, dateField: 'expectedCloseDate' },
  survey: { key: 'survey', label: 'Site Survey', plural: 'Site Surveys', table: s.surveys, title: (r) => r.number, search: ['number', 'observations'], defaultSort: { field: 'scheduledAt', dir: 'desc' }, statusField: 'status', machine: 'survey', orgScoped: true, dateField: 'scheduledAt' },
  product: {
    key: 'product', label: 'Product', plural: 'Product Catalogue', table: s.productCatalog, title: (r) => `${r.sku} · ${r.name}`, search: ['sku', 'name', 'description', 'category'], defaultSort: { field: 'name', dir: 'asc' }, orgScoped: true,
    redact: (a, r) => (has(a, 'quotation.view_cost') ? r : omit(r, 'unitCost')),
  },
  quotation: { key: 'quotation', label: 'Quotation', plural: 'Quotations', table: s.quotations, title: (r) => `${r.number} · ${r.title}`, search: ['number', 'title'], defaultSort: { field: 'createdAt', dir: 'desc' }, statusField: 'status', machine: 'quotation', orgScoped: true, dateField: 'validUntil' },
  partner: {
    key: 'partner', label: 'Partner', plural: 'Partners', table: s.partners, title: (r) => r.companyName, search: ['number', 'companyName', 'city', 'state', 'contactPerson', 'gstin'], defaultSort: { field: 'companyName', dir: 'asc' }, statusField: 'status', machine: 'partner', softDelete: true, orgScoped: true,
    redact: (a, r) => (has(a, 'partner.view_bank') || (a.kind === 'partner' && a.partnerRole === 'admin' && a.partnerIds.includes(r.id)) ? r : omit(r, 'bankAccountName', 'bankAccountNumber', 'bankIfsc', 'pan')),
  },
  partner_proposal: {
    key: 'partner_proposal', label: 'Partner Proposal', plural: 'Partner Proposals', table: s.partnerProposals, title: (r) => r.number, search: ['number', 'scopeOfWork'], defaultSort: { field: 'invitedAt', dir: 'desc' }, statusField: 'status', machine: 'partner_proposal', orgScoped: true,
    redact: (a, r) => (a.kind === 'customer' ? omit(r, 'complianceReview', 'decisionNote', 'invitationNote', 'invitedBy') : r),
  },
  partner_agreement: { key: 'partner_agreement', label: 'Partner Agreement', plural: 'Partner Agreements', table: s.partnerAgreements, title: (r) => `${r.agreementNo} · ${r.title}`, search: ['agreementNo', 'title'], defaultSort: { field: 'startDate', dir: 'desc' }, orgScoped: true },
  project: {
    key: 'project', label: 'Project', plural: 'Projects', table: s.projects, title: (r) => `${r.number} · ${r.name}`, search: ['number', 'name'], defaultSort: { field: 'createdAt', dir: 'desc' }, statusField: 'status', machine: 'project', orgScoped: true, dateField: 'targetCompletion',
    redact: (a, r) => (a.kind === 'partner' ? omit(r, 'contractValue', 'contractNet') : a.kind === 'customer' ? omit(r, 'partnerContractValue') : r),
  },
  work_order: { key: 'work_order', label: 'Work Order', plural: 'Work Orders', table: s.workOrders, title: (r) => `${r.number} · ${r.title}`, search: ['number', 'title', 'teamName'], defaultSort: { field: 'dueDate', dir: 'asc' }, statusField: 'status', machine: 'work_order', orgScoped: true, dateField: 'dueDate' },
  project_issue: { key: 'project_issue', label: 'Project Issue', plural: 'Project Issues', table: s.projectIssues, title: (r) => `${r.number} · ${r.title}`, search: ['number', 'title'], defaultSort: { field: 'createdAt', dir: 'desc' }, statusField: 'status', orgScoped: true },
  change_request: { key: 'change_request', label: 'Change Request', plural: 'Change Requests', table: s.changeRequests, title: (r) => `${r.number} · ${r.title}`, search: ['number', 'title'], defaultSort: { field: 'createdAt', dir: 'desc' }, statusField: 'status', orgScoped: true },
  material_record: { key: 'material_record', label: 'Material', plural: 'Materials', table: s.materialRecords, title: (r) => r.item, search: ['item', 'supplier'], defaultSort: { field: 'expectedDate', dir: 'asc' }, statusField: 'status', dateField: 'expectedDate' },
  inspection: { key: 'inspection', label: 'Inspection', plural: 'Inspections', table: s.inspections, title: (r) => r.number, search: ['number', 'summary'], defaultSort: { field: 'scheduledAt', dir: 'desc' }, statusField: 'status', machine: 'inspection', orgScoped: true, dateField: 'scheduledAt' },
  defect: { key: 'defect', label: 'Defect', plural: 'Defect Register', table: s.defects, title: (r) => `${r.number} · ${r.title}`, search: ['number', 'title'], defaultSort: { field: 'createdAt', dir: 'desc' }, statusField: 'status', machine: 'defect', orgScoped: true, dateField: 'targetDate' },
  payment_schedule: { key: 'payment_schedule', label: 'Payment Milestone', plural: 'Payment Schedule', table: s.paymentSchedules, title: (r) => r.name, search: ['name'], defaultSort: { field: 'dueDate', dir: 'asc' }, statusField: 'status', machine: 'payment_schedule', orgScoped: true, dateField: 'dueDate' },
  invoice: { key: 'invoice', label: 'Invoice', plural: 'Invoices', table: s.invoices, title: (r) => r.number, search: ['number'], defaultSort: { field: 'issueDate', dir: 'desc' }, statusField: 'status', orgScoped: true, dateField: 'dueDate' },
  payment: { key: 'payment', label: 'Payment', plural: 'Payments', table: s.payments, title: (r) => `${r.number} · ${r.transactionRef}`, search: ['number', 'transactionRef', 'bankRef'], defaultSort: { field: 'paymentDate', dir: 'desc' }, statusField: 'status', machine: 'payment', orgScoped: true, dateField: 'paymentDate' },
  refund: { key: 'refund', label: 'Refund', plural: 'Refunds & Reversals', table: s.refunds, title: (r) => r.number, search: ['number', 'reason'], defaultSort: { field: 'createdAt', dir: 'desc' }, statusField: 'status', orgScoped: true },
  commission_rule: { key: 'commission_rule', label: 'Commission Rule', plural: 'Commission Rules', table: s.commissionRules, title: (r) => r.name, search: ['name'], defaultSort: { field: 'effectiveFrom', dir: 'desc' }, statusField: 'status', orgScoped: true },
  commission_ledger: { key: 'commission_ledger', label: 'Commission Entry', plural: 'Commission Ledger', table: s.commissionLedger, title: (r) => `${r.entryType} ${r.amount}`, search: ['note', 'entryType'], defaultSort: { field: 'createdAt', dir: 'desc' }, statusField: 'status', orgScoped: true },
  commission_statement: { key: 'commission_statement', label: 'Commission Statement', plural: 'Commission Statements', table: s.commissionStatements, title: (r) => r.number, search: ['number'], defaultSort: { field: 'createdAt', dir: 'desc' }, statusField: 'status', machine: 'commission_statement', orgScoped: true },
  partner_payout: { key: 'partner_payout', label: 'Partner Payout', plural: 'Partner Payouts', table: s.partnerPayouts, title: (r) => r.number, search: ['number', 'paymentRef'], defaultSort: { field: 'createdAt', dir: 'desc' }, statusField: 'status', orgScoped: true },
  asset: { key: 'asset', label: 'Asset', plural: 'Asset Register', table: s.assets, title: (r) => `${r.number} · ${r.elevatorIdentifier}`, search: ['number', 'elevatorIdentifier', 'makeModel'], defaultSort: { field: 'createdAt', dir: 'desc' }, statusField: 'status', orgScoped: true, dateField: 'warrantyUntil' },
  maintenance_contract: { key: 'maintenance_contract', label: 'Maintenance Contract', plural: 'Maintenance Contracts', table: s.maintenanceContracts, title: (r) => r.number, search: ['number', 'coverage'], defaultSort: { field: 'endDate', dir: 'asc' }, statusField: 'status', machine: 'maintenance_contract', orgScoped: true, dateField: 'endDate' },
  service_case: { key: 'service_case', label: 'Service Case', plural: 'Service Cases', table: s.serviceCases, title: (r) => `${r.number} · ${DEFAULT_PICKLISTS.complaint_category?.find((x) => x.value === r.category)?.label ?? r.category}`, search: ['number', 'description', 'category'], defaultSort: { field: 'reportedAt', dir: 'desc' }, statusField: 'status', machine: 'service_case', orgScoped: true, dateField: 'targetResolutionAt' },
  service_visit: { key: 'service_visit', label: 'Service Visit', plural: 'Service Visits', table: s.serviceVisits, title: (r) => `${r.visitType} visit ${r.scheduledDate}`, search: ['report', 'visitType'], defaultSort: { field: 'scheduledDate', dir: 'asc' }, statusField: 'status', orgScoped: true, dateField: 'scheduledDate' },
  task: { key: 'task', label: 'Task', plural: 'Tasks', table: s.tasks, title: (r) => `${r.number} · ${r.title}`, search: ['number', 'title', 'description'], defaultSort: { field: 'dueAt', dir: 'asc' }, statusField: 'status', machine: 'task', orgScoped: true, dateField: 'dueAt' },
  approval_request: { key: 'approval_request', label: 'Approval Request', plural: 'Approvals', table: s.approvalRequests, title: (r) => `${r.number} · ${r.title}`, search: ['number', 'title', 'summary'], defaultSort: { field: 'requestedAt', dir: 'desc' }, statusField: 'status', machine: 'approval_request', orgScoped: true },
  user: {
    key: 'user', label: 'User', plural: 'Users', table: s.users, title: (r) => r.name, search: ['name', 'email', 'phone', 'title'], defaultSort: { field: 'name', dir: 'asc' }, statusField: 'status', softDelete: true, orgScoped: true,
    redact: (a, r) => {
      const base = omit(r, 'passwordHash');
      return has(a, 'admin.users') ? omit(base, 'failedLoginCount') : omit(base, 'failedLoginCount', 'lockedUntil', 'lastLoginAt', 'passwordChangedAt', 'phone');
    },
  },
  audit_log: { key: 'audit_log', label: 'Audit Event', plural: 'Audit Log', table: s.auditLogs, title: (r) => r.action, search: ['action', 'recordType', 'recordId', 'reason'], defaultSort: { field: 'createdAt', dir: 'desc' }, orgScoped: true },
};

/** Columns holding references, mapped to the object they point to (for label resolution). */
export const REF_FIELDS: Record<string, string> = {
  ownerId: 'user', assigneeId: 'user', surveyorId: 'user', projectManagerId: 'user', inspectorId: 'user', createdBy: 'user', updatedBy: 'user',
  verifiedBy: 'user', reviewedBy: 'user', requestedBy: 'user', userId: 'user', assignedTechnicianId: 'user', technicianId: 'user',
  relationshipManagerId: 'user', approvedBy: 'user', invitedBy: 'user', submittedBy: 'user', decisionBy: 'user', closedBy: 'user', raisedBy: 'user',
  managerId: 'user', reportedBy: 'user', uploadedBy: 'user', completedBy: 'user', matchedBy: 'user', receivedBy: 'user',
  accountId: 'account', siteId: 'site', contactId: 'contact', partnerId: 'partner', assignedPartnerId: 'partner', installationPartnerId: 'partner',
  maintenancePartnerId: 'partner', projectId: 'project', opportunityId: 'opportunity', leadId: 'lead', quotationId: 'quotation', assetId: 'asset',
  contractId: 'maintenance_contract', surveyId: 'survey', workOrderId: 'work_order', inspectionId: 'inspection', statementId: 'commission_statement',
  paymentScheduleId: 'payment_schedule', invoiceId: 'invoice', paymentId: 'payment', ruleId: 'commission_rule', serviceCaseId: 'service_case',
  partnerProposalId: 'partner_proposal', partnerAgreementId: 'partner_agreement', defectId: 'defect', productId: 'product',
};

export function getObject(key: string): ObjectDef {
  const def = OBJECTS[key];
  if (!def) throw notFound('Object type');
  return def;
}
