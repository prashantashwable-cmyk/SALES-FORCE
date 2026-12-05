import type { ComponentType } from 'react';
import type { PanelProps } from '../pages/RecordPage';
import { AccountActions, LeadActions, OpportunityActions, QuotationActions, QuotationPanel, SurveyActions, SurveyPanel, qualifyLead } from './sales';
import { PartnerActions, PartnerPanel, ProposalActions, ProposalPanel } from './partners';
import { DefectActions, DefectPanel, InspectionActions, InspectionPanel, ProjectActions, ProjectPanel, WorkOrderActions, WorkOrderPanel } from './delivery';
import { CommissionRuleActions, InvoiceActions, PaymentActions, PaymentPanel, PaymentScheduleActions, PayoutActions, RefundActions, StatementActions, StatementPanel } from './finance';
import { AssetActions, AssetPanel, ContractActions, ServiceCaseActions, VisitActions } from './service';

/** Specialised workflow panels shown as a tab on a record page. */
export const PANELS: Record<string, { label: string; Component: ComponentType<PanelProps> }> = {
  survey: { label: 'Survey report', Component: SurveyPanel },
  quotation: { label: 'Quotation', Component: QuotationPanel },
  partner: { label: 'Profile & verification', Component: PartnerPanel },
  partner_proposal: { label: 'Proposal', Component: ProposalPanel },
  project: { label: 'Delivery', Component: ProjectPanel },
  work_order: { label: 'Field execution', Component: WorkOrderPanel },
  inspection: { label: 'Checklist', Component: InspectionPanel },
  defect: { label: 'Corrective actions', Component: DefectPanel },
  payment: { label: 'Allocation', Component: PaymentPanel },
  commission_statement: { label: 'Statement', Component: StatementPanel },
  asset: { label: 'Service history', Component: AssetPanel },
};

/** Header buttons for workflow steps that have dedicated API endpoints (shown alongside generic transitions). */
export const HEADER_ACTIONS: Record<string, ComponentType<PanelProps>> = {
  lead: LeadActions,
  account: AccountActions,
  opportunity: OpportunityActions,
  survey: SurveyActions,
  quotation: QuotationActions,
  partner: PartnerActions,
  partner_proposal: ProposalActions,
  project: ProjectActions,
  work_order: WorkOrderActions,
  inspection: InspectionActions,
  defect: DefectActions,
  payment_schedule: PaymentScheduleActions,
  invoice: InvoiceActions,
  payment: PaymentActions,
  refund: RefundActions,
  commission_rule: CommissionRuleActions,
  commission_statement: StatementActions,
  partner_payout: PayoutActions,
  asset: AssetActions,
  maintenance_contract: ContractActions,
  service_case: ServiceCaseActions,
  service_visit: VisitActions,
};

/** Replace a generic transition button: a function opens a dedicated dialog; null hides it. */
export const TRANSITION_OVERRIDES: Record<string, Record<string, ((p: PanelProps) => void) | null>> = {
  lead: { qualify: (p) => qualifyLead(p, p.navigate) },
};
