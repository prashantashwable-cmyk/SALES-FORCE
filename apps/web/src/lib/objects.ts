import type { ActionSpec, FieldDef } from '../components/form';

export interface ObjectUi {
  columns: string[];
  /** Quick filters shown above the list: field -> options from the state machine or fixed list. */
  quickFilter?: string;
  create?: { label: string; perms: string[]; spec: () => ActionSpec };
}

const leadFields: FieldDef[] = [
  { name: 'customerName', label: 'Customer name', required: true },
  { name: 'mobile', label: 'Mobile', type: 'tel', required: true },
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'customerType', label: 'Customer type', type: 'picklist', list: 'customer_category', required: true },
  { name: 'source', label: 'Lead source', type: 'picklist', list: 'lead_source', required: true },
  { name: 'priority', label: 'Priority', type: 'select', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['urgent', 'Urgent']] },
  { name: 'buildingName', label: 'Building name' },
  { name: 'siteAddress', label: 'Site address' },
  { name: 'city', label: 'City' },
  { name: 'state', label: 'State' },
  { name: 'pincode', label: 'PIN code' },
  { name: 'elevatorCategory', label: 'Elevator category', type: 'picklist', list: 'elevator_category' },
  { name: 'floors', label: 'Floors', type: 'number', step: '1' },
  { name: 'liftsRequired', label: 'Lifts required', type: 'number', step: '1' },
  { name: 'estimatedBudget', label: 'Estimated budget', type: 'money' },
  { name: 'expectedPurchaseDate', label: 'Expected purchase date', type: 'date' },
  { name: 'ownerId', label: 'Owner (leave blank to assign to me)', type: 'user' },
  { name: 'nextAction', label: 'Next action' },
  { name: 'nextFollowUpAt', label: 'Next follow-up', type: 'datetime' },
  { name: 'requirements', label: 'Requirements', type: 'textarea' },
];

export const OBJECT_UI: Record<string, ObjectUi> = {
  lead: {
    columns: ['number', 'customerName', 'status', 'source', 'city', 'ownerId', 'priority', 'nextFollowUpAt', 'createdAt'],
    quickFilter: 'status',
    create: { label: 'New lead', perms: ['lead.create'], spec: () => ({ title: 'New lead', path: '/api/leads', fields: leadFields, wide: true, success: 'Lead created', initial: { priority: 'medium' } }) },
  },
  account: {
    columns: ['number', 'name', 'category', 'city', 'phone', 'ownerId'],
    create: {
      label: 'New account', perms: ['account.create'], spec: () => ({
        title: 'New account', path: '/api/accounts', success: 'Account created', fields: [
          { name: 'name', label: 'Name', required: true }, { name: 'category', label: 'Category', type: 'picklist', list: 'customer_category', required: true },
          { name: 'phone', label: 'Phone', type: 'tel' }, { name: 'email', label: 'Email', type: 'email' }, { name: 'gstin', label: 'GSTIN' },
          { name: 'billingAddress', label: 'Billing address', wide: true }, { name: 'city', label: 'City' }, { name: 'state', label: 'State' }, { name: 'pincode', label: 'PIN code' },
        ],
      }),
    },
  },
  contact: { columns: ['name', 'accountId', 'designation', 'mobile', 'email', 'isPrimary'] },
  site: { columns: ['name', 'accountId', 'city', 'buildingType', 'floors'] },
  opportunity: { columns: ['number', 'name', 'accountId', 'stage', 'amount', 'expectedCloseDate', 'ownerId'], quickFilter: 'stage' },
  survey: { columns: ['number', 'status', 'siteId', 'surveyorId', 'scheduledAt', 'readinessStatus'], quickFilter: 'status' },
  product: {
    columns: ['sku', 'name', 'category', 'unitPrice', 'taxRateBps', 'active'],
    create: {
      label: 'New product', perms: ['catalog.manage'], spec: () => ({
        title: 'New catalogue item', path: '/api/products', success: 'Product added', initial: { unit: 'nos', active: true, taxRateBps: 1800 }, fields: [
          { name: 'sku', label: 'SKU', required: true }, { name: 'name', label: 'Name', required: true },
          { name: 'category', label: 'Category', type: 'select', required: true, options: [['elevator', 'Elevator'], ['material', 'Material'], ['installation', 'Installation'], ['transport', 'Transport'], ['service', 'Service'], ['other', 'Other']] },
          { name: 'elevatorCategory', label: 'Elevator category', type: 'picklist', list: 'elevator_category' }, { name: 'unit', label: 'Unit', required: true },
          { name: 'unitPrice', label: 'Unit price (excl. tax)', type: 'money', required: true }, { name: 'unitCost', label: 'Unit cost (internal)', type: 'money' },
          { name: 'taxRateBps', label: 'Tax rate', type: 'percent', required: true }, { name: 'hsnSac', label: 'HSN / SAC' }, { name: 'active', label: 'Active', type: 'boolean' },
          { name: 'description', label: 'Description', type: 'textarea' },
        ],
      }),
    },
  },
  quotation: { columns: ['number', 'title', 'status', 'accountId', 'grandTotal', 'validUntil', 'ownerId'], quickFilter: 'status' },
  partner: {
    columns: ['number', 'companyName', 'status', 'city', 'state', 'contactPerson', 'relationshipManagerId'],
    quickFilter: 'status',
    create: {
      label: 'Onboard partner', perms: ['partner.onboard'], spec: () => ({
        title: 'Onboard licensed partner', path: '/api/partners', wide: true, success: 'Partner application created', fields: [
          { name: 'companyName', label: 'Company name', required: true }, { name: 'contactPerson', label: 'Contact person', required: true },
          { name: 'phone', label: 'Phone', type: 'tel', required: true }, { name: 'email', label: 'Email', type: 'email', required: true },
          { name: 'registeredAddress', label: 'Registered address', required: true, wide: true }, { name: 'city', label: 'City' }, { name: 'state', label: 'State' }, { name: 'pincode', label: 'PIN code' },
          { name: 'gstin', label: 'GSTIN' }, { name: 'pan', label: 'PAN' }, { name: 'experienceYears', label: 'Years of experience', type: 'number', step: '1' },
          { name: 'installationCapacityPerMonth', label: 'Installations per month', type: 'number', step: '1' }, { name: 'maintenanceCapacityUnits', label: 'Maintenance capacity (units)', type: 'number', step: '1' },
          { name: 'relationshipManagerId', label: 'Relationship manager', type: 'user' },
          { name: 'experienceSummary', label: 'Experience summary', type: 'textarea' }, { name: 'insuranceInfo', label: 'Insurance details', type: 'textarea' },
          { name: 'bankAccountName', label: 'Bank account name' }, { name: 'bankAccountNumber', label: 'Bank account number' }, { name: 'bankIfsc', label: 'Bank IFSC' },
        ],
      }),
    },
  },
  partner_proposal: { columns: ['number', 'partnerId', 'opportunityId', 'status', 'amount', 'responseDueAt', 'submittedAt'], quickFilter: 'status' },
  partner_agreement: { columns: ['agreementNo', 'title', 'partnerId', 'status', 'startDate', 'endDate', 'collectionMode'] },
  project: { columns: ['number', 'name', 'status', 'health', 'accountId', 'partnerId', 'projectManagerId', 'targetCompletion'], quickFilter: 'status' },
  work_order: { columns: ['number', 'title', 'status', 'projectId', 'partnerId', 'progressPct', 'dueDate', 'priority'], quickFilter: 'status' },
  project_issue: { columns: ['number', 'title', 'severity', 'isBlocker', 'status', 'projectId', 'ownerId'] },
  change_request: { columns: ['number', 'title', 'type', 'status', 'amountDelta', 'scheduleDeltaDays', 'projectId'] },
  material_record: { columns: ['item', 'qty', 'unit', 'status', 'supplier', 'expectedDate', 'receivedDate'] },
  inspection: { columns: ['number', 'inspectionType', 'status', 'projectId', 'inspectorId', 'scheduledAt'], quickFilter: 'status' },
  defect: { columns: ['number', 'title', 'severity', 'status', 'projectId', 'partnerId', 'ownerId', 'targetDate'], quickFilter: 'status' },
  payment_schedule: { columns: ['name', 'projectId', 'status', 'amountDue', 'amountReceived', 'dueDate'], quickFilter: 'status' },
  invoice: { columns: ['number', 'projectId', 'status', 'total', 'amountPaid', 'issueDate', 'dueDate'] },
  payment: {
    columns: ['number', 'projectId', 'status', 'amount', 'method', 'paymentDate', 'transactionRef', 'reconciled'],
    quickFilter: 'status',
    create: {
      label: 'Record payment', perms: ['payment.record'], spec: () => ({
        title: 'Record customer payment', path: '/api/payments', success: 'Payment recorded and sent for verification', fields: [
          { name: 'projectId', label: 'Project', type: 'ref', object: 'project', required: true },
          { name: 'paymentScheduleId', label: 'Milestone (optional)', type: 'ref', object: 'payment_schedule' },
          { name: 'amount', label: 'Amount received', type: 'money', required: true }, { name: 'paymentDate', label: 'Payment date', type: 'date', required: true },
          { name: 'method', label: 'Method', type: 'picklist', list: 'payment_method', required: true }, { name: 'transactionRef', label: 'Transaction / UTR / cheque no.', required: true },
          { name: 'bankRef', label: 'Bank reference' }, { name: 'notes', label: 'Notes', type: 'textarea' },
        ],
        intro: 'A recorded payment is not counted as received until Finance verifies it against the bank.',
      }),
    },
  },
  refund: { columns: ['number', 'paymentId', 'status', 'amount', 'reason', 'processedAt'] },
  commission_rule: {
    columns: ['name', 'type', 'status', 'partnerId', 'rateBps', 'fixedAmount', 'effectiveFrom', 'effectiveTo'],
    create: {
      label: 'New commission rule', perms: ['commission.rules'], spec: () => ({
        title: 'New commission rule', path: '/api/commission-rules', success: 'Commission rule drafted', wide: true, initial: { type: 'percentage', basis: 'collected_amount', basisExcludesTax: true, taxRateBps: 1800 },
        intro: 'Rules start as drafts and take effect only after approval. Approved rules are never edited; retire and replace them instead.',
        fields: [
          { name: 'name', label: 'Rule name', required: true },
          { name: 'type', label: 'Type', type: 'select', required: true, options: [['percentage', 'Percentage of basis'], ['fixed', 'Fixed amount'], ['milestone', 'Per milestone']] },
          { name: 'basis', label: 'Basis', type: 'select', options: [['collected_amount', 'Verified collections'], ['contract_value', 'Contract value']] },
          { name: 'rateBps', label: 'Rate (for percentage)', type: 'percent' }, { name: 'fixedAmount', label: 'Fixed amount', type: 'money' },
          { name: 'fixedTrigger', label: 'Fixed amount recognised', type: 'select', options: [['proportional', 'Proportionally as collected'], ['on_full_collection', 'On full collection']] },
          { name: 'partnerId', label: 'Partner (blank = all partners)', type: 'ref', object: 'partner' }, { name: 'projectId', label: 'Project (blank = all)', type: 'ref', object: 'project' },
          { name: 'taxRateBps', label: 'Tax on commission', type: 'percent' }, { name: 'basisExcludesTax', label: 'Basis excludes GST', type: 'boolean' },
          { name: 'effectiveFrom', label: 'Effective from', type: 'date', required: true }, { name: 'effectiveTo', label: 'Effective to', type: 'date' },
          { name: 'milestoneRates', label: 'Milestone rates (JSON, for milestone type)', type: 'json', help: 'Example: {"advance": {"rateBps": 500}, "handover": {"fixedAmount": 2500000}}' },
        ],
      }),
    },
  },
  commission_ledger: { columns: ['createdAt', 'entryType', 'projectId', 'partnerId', 'basisAmount', 'rateBps', 'amount', 'taxAmount', 'status'] },
  commission_statement: {
    columns: ['number', 'partnerId', 'periodStart', 'periodEnd', 'totalPayable', 'status'],
    quickFilter: 'status',
    create: {
      label: 'Generate statement', perms: ['commission.review'], spec: () => ({
        title: 'Generate commission statement', path: '/api/commission-statements', success: 'Statement generated', fields: [
          { name: 'partnerId', label: 'Partner', type: 'ref', object: 'partner', required: true },
          { name: 'periodStart', label: 'Period start', type: 'date', required: true }, { name: 'periodEnd', label: 'Period end', type: 'date', required: true },
        ],
        intro: 'Includes every recognised, unsettled ledger entry for the partner in the period.',
      }),
    },
  },
  partner_payout: { columns: ['number', 'partnerId', 'direction', 'grossAmount', 'commissionDeducted', 'netAmount', 'status', 'paidAt'] },
  asset: {
    columns: ['number', 'elevatorIdentifier', 'accountId', 'siteId', 'status', 'warrantyUntil', 'maintenancePartnerId'],
    create: {
      label: 'Register elevator', perms: ['asset.manage'], spec: () => ({
        title: 'Register elevator', path: '/api/assets', success: 'Elevator registered',
        intro: 'Register each installed elevator once its project is completed and handed over. Warranty starts from the handover date; the period comes from Business Settings unless given here.',
        fields: [
          { name: 'projectId', label: 'Completed project', type: 'ref', object: 'project', filters: { status: 'completed' }, required: true, emptyText: 'No completed projects yet: elevators are registered after handover.' },
          { name: 'elevatorIdentifier', label: 'Elevator identifier (as on the lift licence / nameplate)', required: true },
          { name: 'makeModel', label: 'Make & model' },
          { name: 'capacityKg', label: 'Capacity (kg)', type: 'number', step: '1' },
          { name: 'stops', label: 'Stops', type: 'number', step: '1' },
          { name: 'warrantyMonths', label: 'Warranty (months, blank = default)', type: 'number', step: '1' },
          { name: 'maintenancePartnerId', label: 'Maintenance partner', type: 'ref', object: 'partner', filters: { status: 'active' } },
        ],
      }),
    },
  },
  maintenance_contract: { columns: ['number', 'type', 'assetId', 'status', 'startDate', 'endDate', 'contractValue', 'partnerId'], quickFilter: 'status' },
  service_case: {
    columns: ['number', 'category', 'priority', 'status', 'assetId', 'assignedPartnerId', 'targetResolutionAt', 'slaBreached'],
    quickFilter: 'status',
    create: {
      label: 'Report a service issue', perms: ['service.create', 'portal.customer'], spec: () => ({
        title: 'Report a service issue', path: '/api/service-cases', success: 'Service case raised', initial: { priority: 'medium' }, fields: [
          { name: 'assetId', label: 'Elevator', type: 'ref', object: 'asset', required: true, emptyText: 'No registered elevators yet. An elevator is registered by the service team after handover; until then, contact your project manager.' },
          { name: 'category', label: 'Category', type: 'picklist', list: 'complaint_category', required: true },
          { name: 'priority', label: 'Priority', type: 'picklist', list: 'service_priority', required: true },
          { name: 'description', label: 'Describe the issue', type: 'textarea', required: true },
        ],
      }),
    },
  },
  service_visit: { columns: ['scheduledDate', 'visitType', 'status', 'assetId', 'partnerId', 'technicianId', 'completedAt'] },
  task: { columns: ['number', 'title', 'status', 'priority', 'assigneeId', 'dueAt'] },
  approval_request: { columns: ['number', 'title', 'type', 'status', 'amount', 'requestedBy', 'requestedAt'] },
  user: { columns: ['name', 'email', 'title', 'status'] },
};
