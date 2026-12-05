import type { ComponentType } from 'react';
import type { PanelProps } from '../pages/RecordPage';
import { AccountActions, LeadActions, OpportunityActions, QuotationActions, QuotationPanel, SurveyActions, SurveyPanel, qualifyLead } from './sales';
import { PartnerActions, PartnerPanel, ProposalActions, ProposalPanel } from './partners';
import { DefectActions, DefectPanel, InspectionActions, InspectionPanel, ProjectActions, ProjectPanel, WorkOrderActions, WorkOrderPanel } from './delivery';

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
};

/** Replace a generic transition button: a function opens a dedicated dialog; null hides it. */
export const TRANSITION_OVERRIDES: Record<string, Record<string, ((p: PanelProps) => void) | null>> = {
  lead: { qualify: (p) => qualifyLead(p, p.navigate) },
};
