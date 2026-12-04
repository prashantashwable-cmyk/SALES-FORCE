/** Role keys. Roles are seeded as system roles; admins may create additional custom roles. */
export const ROLES = {
  super_admin: { label: 'Super Admin', kind: 'internal' },
  executive: { label: 'Owner / Executive', kind: 'internal' },
  sales_manager: { label: 'Sales Manager', kind: 'internal' },
  sales_rep: { label: 'Sales Representative', kind: 'internal' },
  surveyor: { label: 'Surveyor', kind: 'internal' },
  estimator: { label: 'Estimation / Quotation Team', kind: 'internal' },
  project_manager: { label: 'Project Manager', kind: 'internal' },
  qa_inspector: { label: 'QA / QC Inspector', kind: 'internal' },
  finance_manager: { label: 'Finance Manager', kind: 'internal' },
  service_manager: { label: 'Service Manager', kind: 'internal' },
  partner_admin: { label: 'Licensed Partner Company Admin', kind: 'partner' },
  partner_technician: { label: 'Partner Technician / Installation Staff', kind: 'partner' },
  customer: { label: 'Customer', kind: 'customer' },
} as const;

export type RoleKey = keyof typeof ROLES;
export type ActorKind = 'internal' | 'partner' | 'customer';
export const ROLE_KEYS = Object.keys(ROLES) as RoleKey[];
