import { z } from 'zod';
import type { SettingKey } from './config-defaults';
import { ROLE_KEYS } from './roles';

/**
 * Validation for every business setting. An administrator's change is accepted only if it
 * parses here, so a typo cannot silently turn off an approval or set a negative tax rate.
 */
const bps = z.number().int().min(0).max(10000);
const paise = z.number().int().min(0);
const hours = z.number().int().min(1).max(8760);
const key = z.string().trim().regex(/^[a-z0-9_]+$/, 'Lowercase letters, digits and _ only').max(60);
const label = z.string().trim().min(1).max(300);
const check = z.object({ key, label, mandatory: z.boolean() });
const role = z.string().refine((r) => (ROLE_KEYS as readonly string[]).includes(r), 'Unknown role');
const chain = z.array(z.object({ role, label: z.string().trim().min(1).max(100) })).min(1).max(5);
const priorityHours = z.object({ critical: hours, high: hours, medium: hours, low: hours });
const milestones = z.array(z.object({ name: z.string().trim().min(1).max(120), percentageBps: bps, dueDays: z.number().int().min(0).max(1000) })).min(1).max(12)
  .refine((m) => m.reduce((a, x) => a + x.percentageBps, 0) === 10000, 'Milestone percentages must total 100%');

export const SETTING_SCHEMAS: Record<SettingKey, z.ZodTypeAny> = {
  tax: z.object({ defaultGstBps: bps, discountMode: z.enum(['before_tax', 'after_tax']), categoryRates: z.record(key, bps) }),
  quotation_approvals: z.object({
    maxDiscountBpsWithoutApproval: bps, executiveDiscountBps: bps, minMarginBps: bps, highValueAmount: paise, minAdvanceBps: bps,
  }).refine((v) => v.executiveDiscountBps >= v.maxDiscountBpsWithoutApproval, { message: 'Executive discount threshold must be at least the no-approval limit', path: ['executiveDiscountBps'] }),
  quotation: z.object({
    validityDays: z.number().int().min(1).max(365),
    defaultPaymentSchedule: milestones,
    defaultTerms: z.object({ delivery: z.string().max(4000), exclusions: z.string().max(4000), warranty: z.string().max(4000), commercial: z.string().max(4000) }),
  }),
  sla: z.object({
    leadFirstContactHours: hours, leadUntouchedHours: hours, surveyReviewHours: hours, paymentVerificationHours: hours,
    proposalResponseDays: z.number().int().min(1).max(90), serviceResponseHours: priorityHours, serviceResolutionHours: priorityHours,
  }),
  business_calendar: z.object({
    workingDays: z.array(z.number().int().min(0).max(6)).min(1).max(7), startHour: z.number().int().min(0).max(23), endHour: z.number().int().min(1).max(24), timezone: z.string().min(1).max(60),
  }).refine((v) => v.endHour > v.startHour, { message: 'End hour must be after start hour', path: ['endHour'] }),
  project: z.object({
    phases: z.array(z.object({ key, name: label, days: z.number().int().min(0).max(730) })).min(1).max(30),
    closure: z.object({ requireFinalPaymentReview: z.boolean(), requiredHandoverDocCategories: z.array(key).max(20), requiredInspectionTypes: z.array(z.enum(['material_receipt', 'installation_stage', 'internal_quality', 'final', 'handover'])).max(5) }),
    defaultSafetyChecklist: z.array(check).max(50),
    defaultRequiredEvidence: z.array(check).max(50),
  }),
  partner_eligibility: z.object({ requiredDocTypes: z.array(key).max(30), requireServiceArea: z.boolean(), requireCapability: z.boolean() }),
  maintenance: z.object({ renewalNoticeDays: z.array(z.number().int().min(0).max(365)).max(10), defaultVisitsPerYear: z.number().int().min(0).max(52), warrantyMonths: z.number().int().min(0).max(120) }),
  commission: z.object({ defaultTaxRateBps: bps }),
  document_expiry: z.object({ reminderDays: z.array(z.number().int().min(0).max(365)).max(10) }),
  approval_routing: z.object({
    partner_selection: chain, variation: chain, project_closure: chain, refund: chain, commission: chain, commission_rule: chain, payment_exception: chain,
  }),
};

/** Human-readable descriptions used by the settings screen. */
export const SETTING_LABELS: Record<SettingKey, { label: string; description: string }> = {
  tax: { label: 'Tax', description: 'Default GST rate, per-category rates and whether discounts apply before tax.' },
  quotation_approvals: { label: 'Quotation approval thresholds', description: 'Discount, margin, value and advance limits that trigger approval.' },
  quotation: { label: 'Quotation defaults', description: 'Validity period, default payment schedule and standard terms.' },
  sla: { label: 'Service levels', description: 'Response and review targets used for tasks, reminders and escalations.' },
  business_calendar: { label: 'Business calendar', description: 'Working days and hours used when calculating due times.' },
  project: { label: 'Project templates', description: 'Phases, closure requirements, safety checklist and required photo evidence.' },
  partner_eligibility: { label: 'Partner eligibility', description: 'Documents and coverage a partner needs before approval and invitation.' },
  maintenance: { label: 'Maintenance', description: 'Warranty length, visit frequency and renewal reminder schedule.' },
  commission: { label: 'Commission', description: 'Default tax rate applied to commission.' },
  document_expiry: { label: 'Document expiry', description: 'Days before expiry when reminders are raised.' },
  approval_routing: { label: 'Approval routing', description: 'Which roles approve each type of request, in order.' },
};
