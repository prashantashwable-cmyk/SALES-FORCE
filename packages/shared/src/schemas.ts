import { z } from 'zod';

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------
const emptyToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);
/** Optional, nullable field where '' from a form means null. */
export const opt = <T extends z.ZodTypeAny>(schema: T) => z.preprocess(emptyToNull, schema.nullable().optional());

export const uuid = z.uuid({ message: 'Invalid reference' });
export const phone = z.string().trim().regex(/^\+?[0-9][0-9\s-]{6,16}$/, 'Enter a valid phone number');
export const email = z.email('Enter a valid email address').trim().toLowerCase();
export const pincode = z.string().trim().regex(/^[1-9][0-9]{5}$/, 'PIN code must be 6 digits');
export const gstin = z.string().trim().toUpperCase().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid 15-character GSTIN');
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const isoDateTime = z.iso.datetime({ offset: true, message: 'Invalid date/time' });
/** Money in paise (integer). */
export const paise = z.number().int('Amount must be in whole paise').min(0, 'Amount cannot be negative').max(9_000_000_000_000_00);
export const bps = z.number().int().min(0).max(10000);
const text = (max = 2000) => z.string().trim().max(max);
const req = (max = 200) => z.string().trim().min(1, 'Required').max(max);
const coord = (min: number, max: number) => z.coerce.number().min(min).max(max);

export const versionField = { version: z.number().int().positive().optional() };

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
export const loginInput = z.object({ email, password: z.string().min(1).max(200) });
export const otpRequestInput = z.object({ email });
export const otpVerifyInput = z.object({ email, code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') });
export const forgotPasswordInput = z.object({ email });
export const resetPasswordInput = z.object({ email, code: z.string().regex(/^\d{6}$/), newPassword: z.string().min(10).max(200) });
export const changePasswordInput = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(10).max(200) });

// ---------------------------------------------------------------------------
// CRM
// ---------------------------------------------------------------------------
export const leadCreate = z.object({
  customerName: req(200),
  mobile: phone,
  altMobile: opt(phone),
  email: opt(email),
  customerType: req(50),
  buildingName: opt(text(200)),
  siteAddress: opt(text(500)),
  city: opt(text(100)),
  state: opt(text(100)),
  pincode: opt(pincode),
  latitude: opt(coord(-90, 90)),
  longitude: opt(coord(-180, 180)),
  source: req(50),
  ownerId: opt(uuid),
  elevatorCategory: opt(text(50)),
  floors: opt(z.coerce.number().int().min(1).max(200)),
  liftsRequired: opt(z.coerce.number().int().min(1).max(100)),
  estimatedBudget: opt(paise),
  expectedPurchaseDate: opt(isoDate),
  requirements: opt(text(4000)),
  notes: opt(text(4000)),
  nextAction: opt(text(300)),
  nextFollowUpAt: opt(isoDateTime),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
});
export type LeadCreate = z.infer<typeof leadCreate>;
export const leadUpdate = leadCreate.partial().omit({ ownerId: true }).extend(versionField);
export const leadAssign = z.object({ ownerId: uuid, reason: opt(text(500)), ...versionField });
export const leadQualify = z.object({
  /** Link to an existing account instead of creating one (duplicate-safe conversion). */
  accountId: opt(uuid),
  accountName: opt(text(200)),
  contactDesignation: opt(text(100)),
  ...versionField,
});

export const activityCreate = z.object({
  type: z.enum(['call', 'meeting', 'whatsapp', 'email', 'site_visit', 'note']),
  subject: req(300),
  body: opt(text(4000)),
  outcome: opt(text(500)),
  occurredAt: opt(isoDateTime),
  nextFollowUpAt: opt(isoDateTime),
  nextAction: opt(text(300)),
});
export const noteCreate = z.object({ body: req(4000), visibility: z.enum(['internal', 'partner', 'customer']).default('internal') });

export const accountCreate = z.object({
  name: req(200), category: req(50), phone: opt(phone), email: opt(email), gstin: opt(gstin), billingAddress: opt(text(500)),
  city: opt(text(100)), state: opt(text(100)), pincode: opt(pincode), ownerId: opt(uuid), notes: opt(text(2000)),
});
export const accountUpdate = accountCreate.partial().extend(versionField);
export const contactCreate = z.object({ accountId: uuid, name: req(200), designation: opt(text(100)), mobile: opt(phone), email: opt(email), isPrimary: z.boolean().default(false) });
export const contactUpdate = contactCreate.omit({ accountId: true }).partial().extend(versionField);
export const siteCreate = z.object({
  accountId: uuid, name: req(200), address: req(500), city: opt(text(100)), state: opt(text(100)), pincode: opt(pincode),
  latitude: opt(coord(-90, 90)), longitude: opt(coord(-180, 180)), buildingType: opt(text(50)), floors: opt(z.coerce.number().int().min(1).max(200)),
});
export const siteUpdate = siteCreate.omit({ accountId: true }).partial().extend(versionField);
export const portalUserCreate = z.object({ contactId: uuid, email, phone: opt(phone) });
export const opportunityUpdate = z.object({
  name: opt(text(200)), amount: opt(paise), expectedCloseDate: opt(isoDate), probability: opt(z.number().int().min(0).max(100)),
  elevatorCategory: opt(text(50)), liftsRequired: opt(z.number().int().min(1).max(100)), ...versionField,
});

// ---------------------------------------------------------------------------
// Surveys
// ---------------------------------------------------------------------------
export const surveyRequest = z.object({ opportunityId: uuid, siteId: opt(uuid), notes: opt(text(2000)) });
export const surveySchedule = z.object({ surveyorId: uuid, scheduledAt: isoDateTime, ...versionField });
export const surveyReportSave = z.object({
  report: z.record(z.string(), z.unknown()),
  measurements: z.array(z.object({ key: req(60), label: req(120), value: opt(z.coerce.number()), unit: opt(text(20)), notes: opt(text(500)) })).max(100).default([]),
  readinessStatus: opt(z.enum(['ready', 'ready_with_conditions', 'not_ready'])),
  observations: opt(text(4000)),
  latitude: opt(coord(-90, 90)),
  longitude: opt(coord(-180, 180)),
  ...versionField,
});
export const surveySubmit = z.object({ attestation: req(500), ...versionField });

// ---------------------------------------------------------------------------
// Catalogue & quotations
// ---------------------------------------------------------------------------
export const productCreate = z.object({
  sku: req(60), name: req(200), category: z.enum(['elevator', 'material', 'installation', 'transport', 'service', 'other']),
  elevatorCategory: opt(text(50)), description: opt(text(2000)), unit: z.string().trim().min(1).max(20).default('nos'),
  unitPrice: paise, unitCost: opt(paise), taxRateBps: bps, hsnSac: opt(text(20)), active: z.boolean().default(true),
});
export const productUpdate = productCreate.partial().extend(versionField);

export const quotationItemInput = z.object({
  productId: opt(uuid),
  description: req(500),
  category: opt(text(30)),
  qty: z.coerce.number().min(0).max(100000),
  unit: opt(text(20)),
  unitPrice: paise,
  unitCost: opt(paise),
  lineDiscount: paise.default(0),
  taxRateBps: bps,
});
export const paymentMilestoneSchema = z.object({ name: req(120), percentageBps: bps, dueDays: z.number().int().min(0).max(1000).default(0) });
export const quotationSpecs = z.object({
  elevatorCategory: req(50),
  floors: z.coerce.number().int().min(1).max(200),
  stops: z.coerce.number().int().min(2).max(200),
  capacityKg: opt(z.coerce.number().int().min(100).max(10000)),
  passengers: opt(z.coerce.number().int().min(1).max(100)),
  speedMps: opt(z.coerce.number().min(0.1).max(10)),
  doorConfiguration: opt(text(200)),
  operation: opt(text(200)),
  finish: opt(text(500)),
  liftCount: z.coerce.number().int().min(1).max(100).default(1),
  notes: opt(text(2000)),
});
export const quotationTerms = z.object({ delivery: text(4000).default(''), exclusions: text(4000).default(''), warranty: text(4000).default(''), commercial: text(4000).default('') });
export const quotationCreate = z.object({
  opportunityId: uuid,
  title: req(200),
  surveyId: opt(uuid),
  siteId: opt(uuid),
  validUntil: opt(isoDate),
  specs: quotationSpecs,
  terms: quotationTerms.optional(),
  items: z.array(quotationItemInput).min(1, 'Add at least one line item').max(200),
  headerDiscount: paise.default(0),
  paymentSchedule: z.array(paymentMilestoneSchema).min(1).max(12).optional(),
});
export const quotationDraftUpdate = quotationCreate.omit({ opportunityId: true }).partial().extend(versionField);
export const quotationRevise = z.object({ changeSummary: req(500), ...versionField });
export const quotationDecision = z.object({ decision: z.enum(['accepted', 'rejected']), note: opt(text(1000)), acceptedBy: opt(text(200)), ...versionField });

// ---------------------------------------------------------------------------
// Partners
// ---------------------------------------------------------------------------
export const partnerCreate = z.object({
  companyName: req(200), registeredAddress: req(500), city: opt(text(100)), state: opt(text(100)), pincode: opt(pincode),
  gstin: opt(gstin), pan: opt(z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'Enter a valid PAN')),
  contactPerson: req(200), phone, email,
  authorizedRepresentatives: z.array(z.object({ name: req(200), designation: opt(text(100)), phone: opt(phone) })).max(20).default([]),
  elevatorCategories: z.array(z.string()).max(20).default([]),
  installationCapacityPerMonth: opt(z.coerce.number().int().min(0).max(1000)),
  maintenanceCapacityUnits: opt(z.coerce.number().int().min(0).max(100000)),
  experienceYears: opt(z.coerce.number().int().min(0).max(100)),
  experienceSummary: opt(text(4000)),
  insuranceInfo: opt(text(1000)),
  bankAccountName: opt(text(200)), bankAccountNumber: opt(z.string().trim().regex(/^[0-9]{6,20}$/, 'Account number must be 6–20 digits')),
  bankIfsc: opt(z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid IFSC')),
  relationshipManagerId: opt(uuid),
});
export const partnerUpdate = partnerCreate.partial().extend(versionField);
export const partnerDocumentCreate = z.object({
  docType: req(60), referenceNumber: opt(text(100)), issuedOn: opt(isoDate), expiresOn: opt(isoDate), required: z.boolean().default(true), documentId: opt(uuid),
});
export const partnerDocumentReview = z.object({ decision: z.enum(['verified', 'rejected']), remarks: opt(text(1000)), ...versionField });
export const serviceAreaInput = z.object({ state: req(100), city: opt(text(100)), pincodePrefix: opt(z.string().regex(/^[0-9]{1,6}$/)) });
export const capabilityInput = z.object({ elevatorCategory: req(50), maxFloors: opt(z.number().int().min(1).max(200)), maxCapacityKg: opt(z.number().int().min(100).max(20000)), canInstall: z.boolean().default(true), canMaintain: z.boolean().default(false) });
export const partnerUserCreate = z.object({ name: req(200), email, phone: opt(phone), partnerRole: z.enum(['admin', 'technician']) });
export const partnerAgreementCreate = z.object({
  title: req(200), startDate: isoDate, endDate: opt(isoDate), collectionMode: z.enum(['aiec_collects', 'partner_collects']).default('aiec_collects'), notes: opt(text(2000)),
});
export const proposalInvite = z.object({ opportunityId: uuid, partnerIds: z.array(uuid).min(1).max(20), responseDueAt: opt(isoDateTime), note: opt(text(2000)), quotationId: opt(uuid) });
export const proposalSubmit = z.object({
  amount: paise.refine((v) => v > 0, 'Amount must be greater than zero'),
  specs: z.record(z.string(), z.unknown()).default({}),
  scopeOfWork: req(4000), exclusions: opt(text(4000)),
  deliveryWeeks: z.coerce.number().int().min(1).max(104), installationWeeks: z.coerce.number().int().min(1).max(104),
  warrantyMonths: z.coerce.number().int().min(0).max(120),
  paymentMilestones: z.array(paymentMilestoneSchema).min(1).max(12),
  terms: opt(text(4000)), validUntil: isoDate, ...versionField,
});
export const proposalCompliance = z.object({ scopeComplete: z.boolean(), documentsValid: z.boolean(), technicalCompliant: z.boolean(), notes: opt(text(2000)), ...versionField });
export const proposalSelect = z.object({ justification: req(2000), customerChoice: z.boolean().default(false), ...versionField });

// ---------------------------------------------------------------------------
// Projects & installation
// ---------------------------------------------------------------------------
export const projectCreate = z.object({
  quotationId: uuid,
  partnerProposalId: uuid,
  projectManagerId: uuid,
  name: opt(text(200)),
  startTarget: isoDate,
  targetCompletion: opt(isoDate),
});
export const milestoneUpdate = z.object({
  plannedStart: opt(isoDate), plannedEnd: opt(isoDate), status: z.enum(['pending', 'in_progress', 'completed', 'blocked', 'skipped']).optional(),
  ownerId: opt(uuid), delayReason: opt(text(1000)), ...versionField,
});
export const projectTaskCreate = z.object({
  milestoneId: opt(uuid), title: req(200), description: opt(text(2000)), ownerId: uuid, priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
  plannedStart: opt(isoDate), dueDate: opt(isoDate), completionCriteria: req(1000), dependsOn: z.array(uuid).max(20).default([]),
});
export const projectTaskUpdate = projectTaskCreate.partial().extend({ status: z.enum(['open', 'in_progress', 'blocked', 'done', 'cancelled']).optional(), delayReason: opt(text(1000)), ...versionField });
export const checklistItem = z.object({ key: req(60), label: req(300), mandatory: z.boolean().default(true) });
export const workOrderCreate = z.object({
  projectId: uuid, projectTaskId: opt(uuid), milestoneId: opt(uuid), category: req(60), title: req(200), description: opt(text(4000)),
  teamName: opt(text(100)), priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'), startDate: opt(isoDate), dueDate: opt(isoDate),
  requiredMaterials: z.array(z.object({ item: req(200), qty: z.number().min(0), unit: opt(text(20)) })).max(100).default([]),
  safetyChecklist: z.array(checklistItem).max(50).optional(),
  requiredEvidence: z.array(checklistItem).max(50).optional(),
  completionCriteria: req(1000),
  isCriticalMilestone: z.boolean().default(false),
  technicianIds: z.array(uuid).max(20).default([]),
});
export const workOrderAssign = z.object({ technicianIds: z.array(uuid).min(1).max(20), teamName: opt(text(100)), ...versionField });
export const workOrderProgress = z.object({
  checklistState: z.record(z.string(), z.object({ done: z.boolean(), note: opt(text(500)) })).optional(),
  progressPct: z.number().int().min(0).max(100).optional(),
  ...versionField,
});
export const workOrderReview = z.object({ decision: z.enum(['approve', 'rework']), comment: req(2000), evidenceDecisions: z.record(z.string(), z.enum(['accepted', 'rejected'])).default({}), ...versionField });
export const materialCreate = z.object({ projectId: uuid, workOrderId: opt(uuid), item: req(200), qty: z.number().positive(), unit: z.string().default('nos'), supplier: opt(text(200)), expectedDate: opt(isoDate) });
export const materialUpdate = z.object({ status: z.enum(['planned', 'ordered', 'dispatched', 'received', 'verified', 'short', 'damaged']), receivedQty: opt(z.number().min(0)), receivedDate: opt(isoDate), remarks: opt(text(1000)), ...versionField });
export const issueCreate = z.object({ projectId: uuid, workOrderId: opt(uuid), title: req(200), description: opt(text(4000)), severity: z.enum(['low', 'medium', 'high', 'critical']).default('medium'), isBlocker: z.boolean().default(false), ownerId: opt(uuid) });
export const issueUpdate = z.object({ status: z.enum(['open', 'in_progress', 'resolved', 'closed']), resolution: opt(text(2000)), ownerId: opt(uuid), ...versionField });
export const changeRequestCreate = z.object({ projectId: uuid, type: z.enum(['change', 'variation']), title: req(200), description: req(4000), amountDelta: z.number().int(), scheduleDeltaDays: z.number().int().min(-365).max(365).default(0) });

// ---------------------------------------------------------------------------
// Quality
// ---------------------------------------------------------------------------
export const inspectionTemplateCreate = z.object({
  name: req(200), inspectionType: z.enum(['material_receipt', 'installation_stage', 'internal_quality', 'final', 'handover']),
  items: z.array(z.object({ key: req(60), label: req(300), mandatory: z.boolean().default(true), guidance: opt(text(1000)) })).min(1).max(200),
});
export const inspectionSchedule = z.object({ projectId: uuid, workOrderId: opt(uuid), templateId: uuid, inspectorId: uuid, scheduledAt: isoDateTime });
export const inspectionResults = z.object({
  items: z.array(z.object({ key: req(60), result: z.enum(['pass', 'fail', 'na']).nullable(), comment: opt(text(1000)), severity: opt(z.enum(['minor', 'major', 'critical'])), evidenceDocumentId: opt(uuid) })).min(1),
  ...versionField,
});
export const inspectionComplete = z.object({ summary: req(2000), ...versionField });
export const defectAssign = z.object({ ownerId: uuid, targetDate: isoDate, ...versionField });
export const correctiveActionCreate = z.object({ action: req(1000), ownerId: opt(uuid), targetDate: opt(isoDate) });
export const handoverUpdate = z.object({
  checklist: z.array(z.object({ key: req(60), label: req(300), done: z.boolean() })).optional(),
  notes: opt(text(2000)),
  ...versionField,
});
export const handoverAcceptance = z.object({ customerAcceptedBy: req(200), ...versionField });

// ---------------------------------------------------------------------------
// Finance & commission
// ---------------------------------------------------------------------------
export const invoiceCreate = z.object({ paymentScheduleId: uuid, issueDate: isoDate, dueDate: opt(isoDate) });
export const paymentRecord = z.object({
  projectId: uuid, paymentScheduleId: opt(uuid), invoiceId: opt(uuid),
  amount: paise.refine((v) => v > 0, 'Amount must be greater than zero'),
  paymentDate: isoDate, method: z.enum(['bank_transfer', 'upi', 'cheque', 'cash', 'card', 'gateway']),
  transactionRef: req(100), bankRef: opt(text(100)), receiptDocumentId: opt(uuid), notes: opt(text(1000)),
});
export const paymentVerify = z.object({
  decision: z.enum(['verify', 'reject']), note: opt(text(1000)),
  /** Allocation across milestones; defaults to the payment’s milestone, overflow to next due milestones. */
  allocations: z.array(z.object({ paymentScheduleId: uuid, amount: paise.refine((v) => v > 0) })).optional(),
  ...versionField,
});
export const reconciliationInput = z.object({ statementRef: req(100), bankDate: isoDate, bankAmount: paise, notes: opt(text(1000)) });
export const refundRequest = z.object({ paymentId: uuid, amount: paise.refine((v) => v > 0), reason: req(1000) });
export const refundProcess = z.object({ processedRef: req(100), ...versionField });
export const commissionRuleCreate = z.object({
  name: req(200), partnerId: opt(uuid), partnerAgreementId: opt(uuid), projectId: opt(uuid),
  type: z.enum(['percentage', 'fixed', 'milestone']), basis: z.enum(['collected_amount', 'contract_value']).default('collected_amount'),
  rateBps: opt(bps), fixedAmount: opt(paise), fixedTrigger: opt(z.enum(['proportional', 'on_full_collection'])),
  milestoneRates: opt(z.record(z.string(), z.object({ rateBps: bps.optional(), fixedAmount: paise.optional() }))),
  basisExcludesTax: z.boolean().default(true), taxRateBps: bps.default(0), effectiveFrom: isoDate, effectiveTo: opt(isoDate),
}).superRefine((v, ctx) => {
  if (v.type === 'percentage' && (v.rateBps === null || v.rateBps === undefined)) ctx.addIssue({ code: 'custom', path: ['rateBps'], message: 'Rate is required for percentage commission' });
  if (v.type === 'fixed' && !v.fixedAmount) ctx.addIssue({ code: 'custom', path: ['fixedAmount'], message: 'Amount is required for fixed commission' });
  if (v.type === 'milestone' && (!v.milestoneRates || !Object.keys(v.milestoneRates).length)) ctx.addIssue({ code: 'custom', path: ['milestoneRates'], message: 'Milestone rates are required' });
});
export const commissionStatementCreate = z.object({ partnerId: uuid, periodStart: isoDate, periodEnd: isoDate });
export const commissionAdjustment = z.object({ projectId: uuid, amount: z.number().int().refine((v) => v !== 0), reason: req(1000) });
export const payoutCreate = z.object({ partnerId: uuid, statementId: opt(uuid), projectId: opt(uuid), direction: z.enum(['to_partner', 'from_partner']), grossAmount: paise, commissionDeducted: paise.default(0), notes: opt(text(1000)) });
export const payoutPaid = z.object({ paymentRef: req(100), paidAt: isoDate, ...versionField });

// ---------------------------------------------------------------------------
// Maintenance
// ---------------------------------------------------------------------------
export const assetRegister = z.object({
  projectId: uuid, elevatorIdentifier: req(100), makeModel: opt(text(200)), capacityKg: opt(z.number().int().min(50).max(20000)), stops: opt(z.number().int().min(2).max(200)),
  maintenancePartnerId: opt(uuid), warrantyMonths: z.number().int().min(0).max(120).optional(),
});
export const contractCreate = z.object({
  assetId: uuid, partnerId: opt(uuid), type: z.enum(['warranty', 'amc_comprehensive', 'amc_non_comprehensive']), startDate: isoDate, endDate: isoDate,
  coverage: opt(text(4000)), visitsPerYear: z.number().int().min(0).max(52).default(12), contractValue: paise.default(0), renewalNoticeDays: z.number().int().min(0).max(365).default(60),
  responseSlaHours: z.number().int().min(1).max(720).default(24), resolutionSlaHours: z.number().int().min(1).max(2160).default(72),
});
export const serviceCaseCreate = z.object({ assetId: uuid, category: req(60), description: req(4000), priority: z.enum(['critical', 'high', 'medium', 'low']).default('medium') });
export const serviceAssign = z.object({ partnerId: uuid, technicianId: opt(uuid), ...versionField });
export const serviceResolve = z.object({ resolution: req(4000), ...versionField });
export const serviceFeedback = z.object({ rating: z.number().int().min(1).max(5), feedback: opt(text(2000)), ...versionField });
export const visitComplete = z.object({ report: req(4000), checklist: z.record(z.string(), z.boolean()).optional(), ...versionField });

// ---------------------------------------------------------------------------
// Tasks, approvals, admin
// ---------------------------------------------------------------------------
export const taskCreate = z.object({
  title: req(200), description: opt(text(2000)), recordType: opt(text(50)), recordId: opt(uuid), assigneeId: opt(uuid), assigneeRole: opt(text(50)),
  dueAt: opt(isoDateTime), priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'), completionCriteria: opt(text(1000)),
});
export const taskUpdate = z.object({ status: z.enum(['open', 'in_progress', 'done', 'cancelled']).optional(), assigneeId: opt(uuid), dueAt: opt(isoDateTime), ...versionField });
export const approvalDecide = z.object({ decision: z.enum(['approved', 'rejected']), comment: opt(text(2000)), ...versionField });
export const transitionInput = z.object({ action: req(60), reason: opt(text(2000)), comment: opt(text(2000)), ...versionField });
export const userCreate = z.object({ name: req(200), email, phone: opt(phone), title: opt(text(100)), roleKeys: z.array(z.string()).min(1), managerId: opt(uuid), password: opt(z.string().min(10).max(200)) });
export const userUpdate = z.object({ name: opt(text(200)), phone: opt(phone), title: opt(text(100)), roleKeys: z.array(z.string()).min(1).optional(), managerId: opt(uuid), status: z.enum(['active', 'disabled']).optional(), ...versionField });
export const rolePermissionsUpdate = z.object({ permissions: z.array(z.string()), reason: req(500) });
export const picklistUpsert = z.object({ list: req(60), value: z.string().trim().regex(/^[a-z0-9_]+$/, 'Lowercase letters, digits and _ only').max(60), label: req(200), sort: z.number().int().default(0), active: z.boolean().default(true) });
export const settingUpdate = z.object({ value: z.unknown(), reason: req(500) });
export const workflowRuleUpdate = z.object({
  name: opt(text(200)), enabled: z.boolean().optional(), slaHours: opt(z.number().int().min(1).max(8760)), escalationRole: opt(text(50)),
  conditions: z.array(z.object({ field: req(60), op: z.enum(['eq', 'ne', 'in', 'gte', 'lte', 'exists']), value: z.unknown().optional() })).optional(),
  actions: z.array(z.record(z.string(), z.unknown())).min(1).optional(),
  ...versionField,
});
export const notificationTemplateUpsert = z.object({ key: req(60), channel: z.enum(['in_app', 'email', 'sms', 'whatsapp']), subject: opt(text(300)), body: req(4000), active: z.boolean().default(true) });
export const syncPush = z.object({
  operations: z.array(z.object({
    clientOpId: req(100), recordType: z.enum(['survey', 'work_order']), recordId: uuid, baseVersion: z.number().int().positive(),
    payload: z.record(z.string(), z.unknown()), createdAt: opt(isoDateTime),
  })).max(100),
});
export const syncResolve = z.object({ resolution: z.enum(['keep_server', 'apply_mine']), version: z.number().int().positive() });
