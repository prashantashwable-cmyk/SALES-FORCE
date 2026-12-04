import type { PaymentMilestoneInput, QuotationApprovalConfig } from './pricing';
import { DEFAULT_PROJECT_PHASES } from './workflows';

/**
 * Default values for every configurable business setting. These seed the `settings` table;
 * administrators change them at runtime (Settings → Business Settings) and every change is
 * recorded in settings_history. Nothing here is a hard-coded business rule in the code paths:
 * services always read the live setting.
 */
export interface SettingsShape {
  tax: { defaultGstBps: number; discountMode: 'before_tax' | 'after_tax'; categoryRates: Record<string, number> };
  quotation_approvals: QuotationApprovalConfig;
  quotation: {
    validityDays: number;
    defaultPaymentSchedule: PaymentMilestoneInput[];
    defaultTerms: { delivery: string; exclusions: string; warranty: string; commercial: string };
  };
  sla: {
    leadFirstContactHours: number;
    leadUntouchedHours: number;
    surveyReviewHours: number;
    paymentVerificationHours: number;
    proposalResponseDays: number;
    serviceResponseHours: Record<string, number>;
    serviceResolutionHours: Record<string, number>;
  };
  business_calendar: { workingDays: number[]; startHour: number; endHour: number; timezone: string };
  project: {
    phases: { key: string; name: string; days: number }[];
    closure: { requireFinalPaymentReview: boolean; requiredHandoverDocCategories: string[]; requiredInspectionTypes: string[] };
    defaultSafetyChecklist: { key: string; label: string; mandatory: boolean }[];
    defaultRequiredEvidence: { key: string; label: string; mandatory: boolean }[];
  };
  partner_eligibility: { requiredDocTypes: string[]; requireServiceArea: boolean; requireCapability: boolean };
  maintenance: { renewalNoticeDays: number[]; defaultVisitsPerYear: number; warrantyMonths: number };
  commission: { defaultTaxRateBps: number };
  document_expiry: { reminderDays: number[] };
  /** Approval chains by approval type (quotation chains are computed from quotation_approvals). */
  approval_routing: Record<'partner_selection' | 'variation' | 'project_closure' | 'refund' | 'commission' | 'commission_rule' | 'payment_exception', { role: string; label: string }[]>;
}

export const DEFAULT_SETTINGS: SettingsShape = {
  tax: {
    defaultGstBps: 1800,
    discountMode: 'before_tax',
    categoryRates: { elevator: 1800, material: 1800, installation: 1800, transport: 1800, service: 1800, other: 1800 },
  },
  quotation_approvals: {
    maxDiscountBpsWithoutApproval: 500,
    executiveDiscountBps: 1000,
    minMarginBps: 1500,
    highValueAmount: 50_00_000_00, // ₹50 lakh in paise
    minAdvanceBps: 2000,
  },
  quotation: {
    validityDays: 30,
    defaultPaymentSchedule: [
      { name: 'Booking advance', percentageBps: 3000, dueDays: 0 },
      { name: 'Design / order confirmation', percentageBps: 2000, dueDays: 15 },
      { name: 'Material readiness', percentageBps: 3000, dueDays: 60 },
      { name: 'Installation progress', percentageBps: 1500, dueDays: 90 },
      { name: 'Final handover', percentageBps: 500, dueDays: 120 },
    ],
    defaultTerms: {
      delivery: 'Delivery of materials within 10–12 weeks from receipt of booking advance, approved drawings and site readiness.',
      exclusions: 'Civil, structural and electrical works up to the machine room / controller isolator; scaffolding; statutory fees; any work not explicitly listed.',
      warranty: '12 months from handover or 18 months from material delivery, whichever is earlier, as per manufacturer terms.',
      commercial: 'Prices are exclusive of any change in statutory levies. Taxes as applicable at the time of invoicing.',
    },
  },
  sla: {
    leadFirstContactHours: 4,
    leadUntouchedHours: 72,
    surveyReviewHours: 48,
    paymentVerificationHours: 24,
    proposalResponseDays: 7,
    serviceResponseHours: { critical: 2, high: 6, medium: 24, low: 48 },
    serviceResolutionHours: { critical: 12, high: 24, medium: 72, low: 120 },
  },
  business_calendar: { workingDays: [1, 2, 3, 4, 5, 6], startHour: 9, endHour: 18, timezone: 'Asia/Kolkata' },
  project: {
    phases: DEFAULT_PROJECT_PHASES.map((p) => ({ ...p })),
    closure: {
      requireFinalPaymentReview: true,
      requiredHandoverDocCategories: ['handover_document'],
      requiredInspectionTypes: ['final'],
    },
    defaultSafetyChecklist: [
      { key: 'ppe', label: 'PPE (helmet, harness, safety shoes) verified for all team members', mandatory: true },
      { key: 'barricade', label: 'Work area barricaded and signage displayed', mandatory: true },
      { key: 'loto', label: 'Electrical isolation / lock-out tag-out applied where required', mandatory: true },
      { key: 'toolbox', label: 'Toolbox talk conducted', mandatory: false },
    ],
    defaultRequiredEvidence: [
      { key: 'before', label: 'Before-work photograph', mandatory: true },
      { key: 'after', label: 'After-work photograph', mandatory: true },
      { key: 'report', label: 'Signed job sheet / report', mandatory: false },
    ],
  },
  partner_eligibility: {
    requiredDocTypes: ['gst_registration', 'trade_licence', 'lift_contractor_licence', 'insurance'],
    requireServiceArea: true,
    requireCapability: true,
  },
  maintenance: { renewalNoticeDays: [60, 30, 7], defaultVisitsPerYear: 12, warrantyMonths: 12 },
  commission: { defaultTaxRateBps: 1800 },
  document_expiry: { reminderDays: [30, 7] },
  approval_routing: {
    partner_selection: [{ role: 'sales_manager', label: 'Sales Manager' }, { role: 'executive', label: 'Owner / Executive' }],
    variation: [{ role: 'project_manager', label: 'Project Manager' }, { role: 'finance_manager', label: 'Finance Manager' }],
    project_closure: [{ role: 'finance_manager', label: 'Finance Manager' }, { role: 'executive', label: 'Owner / Executive' }],
    refund: [{ role: 'finance_manager', label: 'Finance Manager' }, { role: 'executive', label: 'Owner / Executive' }],
    commission: [{ role: 'finance_manager', label: 'Finance Manager' }],
    commission_rule: [{ role: 'executive', label: 'Owner / Executive' }],
    payment_exception: [{ role: 'finance_manager', label: 'Finance Manager' }],
  },
};

export type SettingKey = keyof SettingsShape;
export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as SettingKey[];

type PL = { value: string; label: string }[];
const pl = (...pairs: [string, string][]): PL => pairs.map(([value, label]) => ({ value, label }));

/** Default picklist values (admin-configurable). */
export const DEFAULT_PICKLISTS: Record<string, PL> = {
  lead_source: pl(['website', 'Website enquiry'], ['whatsapp', 'WhatsApp enquiry'], ['phone', 'Telephone call'], ['builder_referral', 'Builder referral'],
    ['customer_referral', 'Customer referral'], ['social_media', 'Social media'], ['advertisement', 'Advertisement'], ['sales_rep', 'Sales representative'],
    ['walk_in', 'Walk-in enquiry'], ['other', 'Other']),
  customer_category: pl(['homeowner', 'Individual homeowner'], ['builder', 'Builder'], ['developer', 'Developer'], ['architect', 'Architect'],
    ['contractor', 'Contractor'], ['housing_society', 'Housing society'], ['commercial', 'Commercial building'], ['institutional', 'Institutional customer'], ['other', 'Other']),
  elevator_category: pl(['passenger', 'Passenger elevator'], ['home', 'Home elevator'], ['hospital', 'Hospital / bed elevator'], ['goods', 'Goods / freight elevator'],
    ['car', 'Car elevator'], ['dumbwaiter', 'Dumbwaiter'], ['escalator', 'Escalator'], ['hydraulic', 'Hydraulic elevator'], ['mrl', 'Machine-room-less (MRL)']),
  lead_priority: pl(['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['urgent', 'Urgent']),
  lost_reason: pl(['price', 'Price too high'], ['competitor', 'Chose competitor'], ['postponed', 'Project postponed'], ['no_response', 'No response'],
    ['site_not_feasible', 'Site not feasible (per authorised review)'], ['budget', 'No budget'], ['other', 'Other']),
  building_type: pl(['independent_house', 'Independent house / villa'], ['residential_apartment', 'Residential apartment'], ['commercial', 'Commercial'],
    ['hospital', 'Hospital'], ['industrial', 'Industrial'], ['institutional', 'Institutional'], ['mixed_use', 'Mixed use']),
  survey_photo_category: pl(['exterior', 'Building exterior'], ['lift_location', 'Proposed lift location'], ['shaft', 'Shaft'], ['machine_area', 'Machine or equipment area'],
    ['electrical', 'Electrical area'], ['access_route', 'Access and installation route'], ['other', 'Other relevant evidence']),
  partner_document_type: pl(['gst_registration', 'GST registration'], ['trade_licence', 'Trade licence'], ['lift_contractor_licence', 'Lift / elevator contractor licence'],
    ['pan', 'PAN'], ['insurance', 'Insurance certificate'], ['incorporation', 'Certificate of incorporation'], ['agreement', 'Partner agreement'], ['other', 'Other']),
  installation_task_category: pl(['site_preparation', 'Site preparation'], ['material_receipt', 'Material receipt'], ['equipment_verification', 'Equipment verification'],
    ['installation', 'Installation activity'], ['electrical', 'Electrical work'], ['internal_inspection', 'Internal inspection'], ['rework', 'Correction / rework'],
    ['final_inspection', 'Final inspection'], ['handover_preparation', 'Handover preparation']),
  complaint_category: pl(['breakdown', 'Breakdown / not working'], ['entrapment', 'Passenger entrapment'], ['door', 'Door malfunction'], ['noise', 'Noise / vibration'],
    ['levelling', 'Levelling issue'], ['display', 'Display / buttons'], ['preventive', 'Preventive maintenance'], ['other', 'Other']),
  service_priority: pl(['critical', 'Critical'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']),
  document_category: pl(['customer_document', 'Customer document'], ['partner_registration', 'Partner registration'], ['licence', 'Licence / verification'],
    ['agreement', 'Agreement'], ['survey_report', 'Site survey report'], ['survey_photo', 'Survey photograph'], ['quotation', 'Quotation'], ['purchase_order', 'Purchase order'],
    ['project_document', 'Project document'], ['installation_evidence', 'Installation evidence'], ['inspection_report', 'Inspection report'], ['invoice', 'Invoice'],
    ['payment_receipt', 'Payment receipt'], ['customer_acceptance', 'Signed customer acceptance'], ['warranty_document', 'Warranty document'], ['maintenance_agreement', 'Maintenance agreement'], ['handover_document', 'Handover document'], ['other', 'Other']),
  payment_method: pl(['bank_transfer', 'Bank transfer (NEFT/RTGS/IMPS)'], ['upi', 'UPI'], ['cheque', 'Cheque'], ['cash', 'Cash'], ['card', 'Card'], ['gateway', 'Payment gateway']),
  activity_type: pl(['call', 'Call'], ['meeting', 'Meeting'], ['whatsapp', 'WhatsApp'], ['email', 'Email'], ['site_visit', 'Site visit'], ['note', 'Note']),
};
