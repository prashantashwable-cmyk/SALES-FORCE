import type { LucideIcon } from 'lucide-react';
import {
  Activity, BadgeCheck, BarChart3, Bell, Boxes, Briefcase, Building2, CalendarClock, ClipboardCheck, ClipboardList, Cog, FileSpreadsheet, FileText, Gauge,
  HandCoins, Handshake, HardHat, Inbox, Landmark, LayoutDashboard, ListChecks, MapPin, Receipt, RefreshCw, ScrollText, ShieldCheck, TrendingUp, Users, Wrench,
} from 'lucide-react';

export interface NavItem { label: string; to: string; icon: LucideIcon; perms?: string[]; kinds?: ('internal' | 'partner' | 'customer')[] }
export interface NavSection { title: string; items: NavItem[] }

const I = ['internal'] as const;
const all = ['internal', 'partner', 'customer'] as ('internal' | 'partner' | 'customer')[];

/** Navigation is filtered by permission for convenience; the API enforces access on every request. */
export const NAV: NavSection[] = [
  {
    title: 'Workspace',
    items: [
      { label: 'Home', to: '/', icon: LayoutDashboard, kinds: all },
      { label: 'My Tasks', to: '/tasks', icon: ListChecks, kinds: [...I] },
      { label: 'Approvals', to: '/approvals', icon: BadgeCheck, perms: ['approvals.decide'], kinds: [...I] },
      { label: 'Notifications', to: '/notifications', icon: Bell, kinds: all },
      { label: 'Field Sync', to: '/sync', icon: RefreshCw, perms: ['survey.perform', 'workorder.execute'], kinds: ['internal', 'partner'] },
    ],
  },
  {
    title: 'Sales',
    items: [
      { label: 'Leads', to: '/o/lead', icon: TrendingUp, perms: ['lead.read_all', 'lead.read_own'], kinds: [...I] },
      { label: 'Accounts', to: '/o/account', icon: Building2, perms: ['account.read_all', 'account.read_own'], kinds: [...I] },
      { label: 'Opportunities', to: '/o/opportunity', icon: Briefcase, perms: ['opportunity.read_all', 'opportunity.read_own'], kinds: [...I] },
      { label: 'Site Surveys', to: '/o/survey', icon: MapPin, perms: ['survey.read_all', 'survey.read_assigned'], kinds: [...I] },
      { label: 'Quotations', to: '/o/quotation', icon: FileText, perms: ['quotation.read_all', 'quotation.read_own', 'portal.customer'], kinds: ['internal', 'customer'] },
      { label: 'Product Catalogue', to: '/o/product', icon: Boxes, perms: ['catalog.read'], kinds: [...I] },
    ],
  },
  {
    title: 'Partners',
    items: [
      { label: 'Licensed Partners', to: '/o/partner', icon: Handshake, perms: ['partner.read_all'], kinds: [...I] },
      { label: 'My Company', to: '/partner-profile', icon: Building2, perms: ['partner_portal.profile'], kinds: ['partner'] },
      { label: 'Proposals', to: '/o/partner_proposal', icon: ScrollText, perms: ['proposal.read_all', 'partner_portal.proposals', 'portal.customer'], kinds: all },
      { label: 'Agreements', to: '/o/partner_agreement', icon: FileSpreadsheet, perms: ['partner.agreements', 'partner_portal.profile'], kinds: ['internal', 'partner'] },
    ],
  },
  {
    title: 'Delivery',
    items: [
      { label: 'Projects', to: '/o/project', icon: HardHat, perms: ['project.read_all', 'project.read_own', 'partner_portal.projects', 'portal.customer'], kinds: all },
      { label: 'Work Orders', to: '/o/work_order', icon: ClipboardList, perms: ['workorder.read_all', 'workorder.execute', 'partner_portal.projects'], kinds: ['internal', 'partner'] },
      { label: 'Inspections', to: '/o/inspection', icon: ClipboardCheck, perms: ['inspection.read_all', 'inspection.perform'], kinds: [...I] },
      { label: 'Defects', to: '/o/defect', icon: ShieldCheck, perms: ['inspection.read_all', 'defect.manage', 'partner_portal.projects'], kinds: ['internal', 'partner'] },
    ],
  },
  {
    title: 'Finance',
    items: [
      { label: 'Payment Schedule', to: '/o/payment_schedule', icon: CalendarClock, perms: ['finance.read', 'portal.customer'], kinds: ['internal', 'customer'] },
      { label: 'Invoices', to: '/o/invoice', icon: Receipt, perms: ['finance.read', 'portal.customer'], kinds: ['internal', 'customer'] },
      { label: 'Payments', to: '/o/payment', icon: Landmark, perms: ['finance.read', 'payment.record', 'portal.customer'], kinds: ['internal', 'customer'] },
      { label: 'Commission Ledger', to: '/o/commission_ledger', icon: HandCoins, perms: ['commission.read', 'partner_portal.finance'], kinds: ['internal', 'partner'] },
      { label: 'Statements', to: '/o/commission_statement', icon: FileSpreadsheet, perms: ['commission.read', 'partner_portal.finance'], kinds: ['internal', 'partner'] },
      { label: 'Payouts', to: '/o/partner_payout', icon: HandCoins, perms: ['payout.manage', 'commission.read', 'partner_portal.finance'], kinds: ['internal', 'partner'] },
      { label: 'Commission Rules', to: '/o/commission_rule', icon: ScrollText, perms: ['commission.rules', 'commission.read'], kinds: [...I] },
    ],
  },
  {
    title: 'Service',
    items: [
      { label: 'Assets', to: '/o/asset', icon: Gauge, perms: ['asset.read_all', 'portal.customer', 'service.execute'], kinds: all },
      { label: 'Contracts', to: '/o/maintenance_contract', icon: FileText, perms: ['contract.read_all', 'portal.customer', 'service.execute'], kinds: all },
      { label: 'Service Cases', to: '/o/service_case', icon: Wrench, perms: ['service.read_all', 'service.execute', 'portal.customer', 'service.create'], kinds: all },
      { label: 'Service Visits', to: '/o/service_visit', icon: Activity, perms: ['service.read_all', 'service.execute', 'portal.customer'], kinds: all },
    ],
  },
  {
    title: 'Insights',
    items: [{ label: 'Reports', to: '/reports', icon: BarChart3, perms: ['reports.sales', 'reports.partner', 'reports.project', 'reports.finance', 'reports.maintenance'], kinds: [...I] }],
  },
  {
    title: 'Administration',
    items: [
      { label: 'Users', to: '/admin/users', icon: Users, perms: ['admin.users'], kinds: [...I] },
      { label: 'Roles & Permissions', to: '/admin/roles', icon: ShieldCheck, perms: ['admin.roles'], kinds: [...I] },
      { label: 'Business Settings', to: '/admin/settings', icon: Cog, perms: ['admin.settings'], kinds: [...I] },
      { label: 'Workflow Rules', to: '/admin/workflows', icon: Inbox, perms: ['admin.workflows'], kinds: [...I] },
      { label: 'Audit Log', to: '/admin/audit', icon: ScrollText, perms: ['admin.audit'], kinds: [...I] },
      { label: 'Integrations & System', to: '/admin/system', icon: Activity, perms: ['admin.integrations', 'admin.system'], kinds: [...I] },
    ],
  },
];
