import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { schema as s } from '../db';
import { has, isSystem, type Actor } from './actor';

/**
 * Row-level scope for every object. Returns:
 *   undefined → no extra restriction (organisation-wide visibility)
 *   SQL       → condition the row must satisfy
 *   false     → no access at all
 *
 * Partner users are always confined to their partner company; technicians further to their
 * assignments. Customer users are always confined to their own accounts. These rules apply
 * regardless of which permissions a role has been granted.
 */
export type Scope = SQL | undefined | false;

const NONE: Scope = false;
const uuidList = (ids: string[]) => (ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
/** Comma-separated bound parameters for an IN (...) list inside raw SQL fragments. */
const idList = (ids: string[]) => sql.join(uuidList(ids).map((x) => sql`${x}`), sql`, `);

function partnerOnly(a: Actor, col: any): Scope {
  return inArray(col, uuidList(a.partnerIds));
}
function customerOnly(a: Actor, col: any): Scope {
  return inArray(col, uuidList(a.accountIds));
}

/** Projects a technician works on: through active work-order assignments. */
function technicianProjectIds(a: Actor) {
  return sql`(select wo.project_id from work_orders wo join work_order_assignments woa on woa.work_order_id = wo.id where woa.user_id = ${a.userId} and woa.active)`;
}

export const scopes: Record<string, (a: Actor) => Scope> = {
  lead: (a) => {
    if (a.kind !== 'internal') return NONE;
    if (has(a, 'lead.read_all')) return undefined;
    if (has(a, 'lead.read_own')) return or(eq(s.leads.ownerId, a.userId), sql`${s.leads.ownerId} in (select id from users where manager_id = ${a.userId})`);
    return NONE;
  },
  account: (a) => {
    if (a.kind === 'customer') return customerOnly(a, s.accounts.id);
    if (a.kind === 'partner') return sql`${s.accounts.id} in (select account_id from projects where partner_id in (${idList(a.partnerIds)}))`;
    if (has(a, 'account.read_all')) return undefined;
    if (has(a, 'account.read_own')) {
      return or(
        eq(s.accounts.ownerId, a.userId),
        sql`${s.accounts.id} in (select account_id from opportunities where owner_id = ${a.userId})`,
        sql`${s.accounts.id} in (select account_id from leads where owner_id = ${a.userId} and account_id is not null)`,
      );
    }
    return NONE;
  },
  opportunity: (a) => {
    if (a.kind === 'customer') return customerOnly(a, s.opportunities.accountId);
    if (a.kind !== 'internal') return NONE;
    if (has(a, 'opportunity.read_all')) return undefined;
    if (has(a, 'opportunity.read_own')) return eq(s.opportunities.ownerId, a.userId);
    return NONE;
  },
  survey: (a) => {
    if (a.kind !== 'internal') return NONE;
    if (has(a, 'survey.read_all')) return undefined;
    const conds: SQL[] = [];
    if (has(a, 'survey.read_assigned')) conds.push(eq(s.surveys.surveyorId, a.userId));
    if (has(a, 'lead.read_own') || has(a, 'opportunity.read_own')) conds.push(sql`${s.surveys.opportunityId} in (select id from opportunities where owner_id = ${a.userId})`);
    return conds.length ? or(...conds) : NONE;
  },
  product: (a) => (has(a, 'catalog.read') ? (a.kind === 'internal' ? undefined : NONE) : NONE),
  quotation: (a) => {
    if (a.kind === 'customer') return and(customerOnly(a, s.quotations.accountId) as SQL, inArray(s.quotations.status, ['sent', 'viewed', 'negotiation', 'accepted', 'rejected', 'expired']));
    if (a.kind !== 'internal') return NONE;
    if (has(a, 'quotation.read_all')) return undefined;
    if (has(a, 'quotation.read_own')) return eq(s.quotations.ownerId, a.userId);
    return NONE;
  },
  partner: (a) => {
    if (a.kind === 'partner') return partnerOnly(a, s.partners.id);
    if (a.kind === 'customer') return NONE;
    return has(a, 'partner.read_all') ? undefined : NONE;
  },
  partner_proposal: (a) => {
    if (a.kind === 'partner') return a.partnerRole === 'admin' ? partnerOnly(a, s.partnerProposals.partnerId) : NONE;
    if (a.kind === 'customer') {
      return and(eq(s.partnerProposals.sharedWithCustomer, true), sql`${s.partnerProposals.opportunityId} in (select id from opportunities where account_id in (${idList(a.accountIds)}))`);
    }
    if (has(a, 'proposal.read_all')) return undefined;
    return NONE;
  },
  project: (a) => {
    if (a.kind === 'customer') return customerOnly(a, s.projects.accountId);
    if (a.kind === 'partner') {
      if (a.partnerRole === 'admin') return partnerOnly(a, s.projects.partnerId);
      return sql`${s.projects.id} in ${technicianProjectIds(a)}`;
    }
    if (has(a, 'project.read_all')) return undefined;
    const conds: SQL[] = [];
    if (has(a, 'project.read_own')) conds.push(eq(s.projects.projectManagerId, a.userId));
    if (has(a, 'inspection.perform')) conds.push(sql`${s.projects.id} in (select project_id from inspections where inspector_id = ${a.userId})`);
    if (has(a, 'opportunity.read_own')) conds.push(sql`${s.projects.opportunityId} in (select id from opportunities where owner_id = ${a.userId})`);
    return conds.length ? or(...conds) : NONE;
  },
  work_order: (a) => {
    if (a.kind === 'customer') return NONE;
    if (a.kind === 'partner') {
      if (a.partnerRole === 'admin') return partnerOnly(a, s.workOrders.partnerId);
      return sql`${s.workOrders.id} in (select work_order_id from work_order_assignments where user_id = ${a.userId} and active)`;
    }
    if (has(a, 'workorder.read_all')) return undefined;
    if (has(a, 'project.read_own')) return sql`${s.workOrders.projectId} in (select id from projects where project_manager_id = ${a.userId})`;
    return NONE;
  },
  inspection: (a) => {
    if (a.kind === 'customer') return NONE;
    if (a.kind === 'partner') return a.partnerRole === 'admin' ? sql`${s.inspections.projectId} in (select id from projects where partner_id in (${idList(a.partnerIds)}))` : NONE;
    if (has(a, 'inspection.read_all')) return undefined;
    if (has(a, 'inspection.perform')) return eq(s.inspections.inspectorId, a.userId);
    return NONE;
  },
  defect: (a) => {
    if (a.kind === 'customer') return NONE;
    if (a.kind === 'partner') return partnerOnly(a, s.defects.partnerId);
    if (has(a, 'inspection.read_all') || has(a, 'defect.manage')) return undefined;
    return NONE;
  },
  payment_schedule: (a) => {
    if (a.kind === 'customer') return sql`${s.paymentSchedules.projectId} in (select id from projects where account_id in (${idList(a.accountIds)}))`;
    if (a.kind !== 'internal') return NONE;
    if (has(a, 'finance.read')) return undefined;
    if (has(a, 'project.read_all')) return undefined;
    if (has(a, 'project.read_own')) return sql`${s.paymentSchedules.projectId} in (select id from projects where project_manager_id = ${a.userId})`;
    return NONE;
  },
  invoice: (a) => {
    if (a.kind === 'customer') return customerOnly(a, s.invoices.accountId);
    if (a.kind !== 'internal') return NONE;
    return has(a, 'finance.read') ? undefined : NONE;
  },
  payment: (a) => {
    if (a.kind === 'customer') return customerOnly(a, s.payments.accountId);
    if (a.kind !== 'internal') return NONE;
    return has(a, 'finance.read') ? undefined : NONE;
  },
  refund: (a) => (a.kind === 'internal' && has(a, 'finance.read') ? undefined : NONE),
  commission_rule: (a) => (a.kind === 'internal' && has(a, 'commission.read') ? undefined : NONE),
  commission_ledger: (a) => {
    if (a.kind === 'partner') return has(a, 'partner_portal.finance') ? partnerOnly(a, s.commissionLedger.partnerId) : NONE;
    if (a.kind !== 'internal') return NONE;
    return has(a, 'commission.read') ? undefined : NONE;
  },
  commission_statement: (a) => {
    if (a.kind === 'partner') return has(a, 'partner_portal.finance') ? partnerOnly(a, s.commissionStatements.partnerId) : NONE;
    if (a.kind !== 'internal') return NONE;
    return has(a, 'commission.read') ? undefined : NONE;
  },
  partner_payout: (a) => {
    if (a.kind === 'partner') return has(a, 'partner_portal.finance') ? partnerOnly(a, s.partnerPayouts.partnerId) : NONE;
    if (a.kind !== 'internal') return NONE;
    return has(a, 'finance.read') ? undefined : NONE;
  },
  partner_agreement: (a) => {
    if (a.kind === 'partner') return a.partnerRole === 'admin' ? partnerOnly(a, s.partnerAgreements.partnerId) : NONE;
    if (a.kind !== 'internal') return NONE;
    return has(a, 'partner.read_all') ? undefined : NONE;
  },
  asset: (a) => {
    if (a.kind === 'customer') return customerOnly(a, s.assets.accountId);
    if (a.kind === 'partner') return or(inArray(s.assets.maintenancePartnerId, uuidList(a.partnerIds)), inArray(s.assets.installationPartnerId, uuidList(a.partnerIds)));
    return has(a, 'asset.read_all') ? undefined : NONE;
  },
  maintenance_contract: (a) => {
    if (a.kind === 'customer') return customerOnly(a, s.maintenanceContracts.accountId);
    if (a.kind === 'partner') return a.partnerRole === 'admin' ? partnerOnly(a, s.maintenanceContracts.partnerId) : NONE;
    return has(a, 'contract.read_all') ? undefined : NONE;
  },
  service_case: (a) => {
    if (a.kind === 'customer') return customerOnly(a, s.serviceCases.accountId);
    if (a.kind === 'partner') {
      if (a.partnerRole === 'admin') return partnerOnly(a, s.serviceCases.assignedPartnerId);
      return eq(s.serviceCases.assignedTechnicianId, a.userId);
    }
    return has(a, 'service.read_all') ? undefined : NONE;
  },
  service_visit: (a) => {
    if (a.kind === 'customer') return sql`${s.serviceVisits.assetId} in (select id from assets where account_id in (${idList(a.accountIds)}))`;
    if (a.kind === 'partner') return a.partnerRole === 'admin' ? partnerOnly(a, s.serviceVisits.partnerId) : eq(s.serviceVisits.technicianId, a.userId);
    return has(a, 'contract.read_all') || has(a, 'service.read_all') ? undefined : NONE;
  },
  project_issue: (a) => {
    if (a.kind === 'customer') return NONE;
    if (a.kind === 'partner') return sql`${s.projectIssues.projectId} in (select id from projects where partner_id in (${idList(a.partnerIds)}))`;
    if (has(a, 'project.read_all')) return undefined;
    if (has(a, 'project.read_own')) return sql`${s.projectIssues.projectId} in (select id from projects where project_manager_id = ${a.userId})`;
    return NONE;
  },
  change_request: (a) => {
    if (a.kind !== 'internal') return NONE;
    if (has(a, 'project.read_all')) return undefined;
    if (has(a, 'project.read_own')) return sql`${s.changeRequests.projectId} in (select id from projects where project_manager_id = ${a.userId})`;
    return NONE;
  },
  task: (a) => {
    if (isSystem(a) || has(a, 'admin.users')) return undefined;
    return or(
      eq(s.tasks.assigneeId, a.userId),
      eq(s.tasks.createdBy, a.userId),
      a.roles.length ? and(sql`${s.tasks.assigneeId} is null`, inArray(s.tasks.assigneeRole, a.roles)) : undefined,
    );
  },
  approval_request: (a) => {
    if (a.kind !== 'internal') return NONE;
    if (has(a, 'admin.audit') || isSystem(a)) return undefined;
    return or(
      eq(s.approvalRequests.requestedBy, a.userId),
      has(a, 'approvals.decide') ? sql`(${s.approvalRequests.levels} -> ${s.approvalRequests.currentLevel} ->> 'role') in (${sql.join(a.roles.map((r) => sql`${r}`), sql`, `)})` : undefined,
      has(a, 'approvals.decide') ? sql`exists (select 1 from approval_decisions d where d.approval_request_id = ${s.approvalRequests.id} and d.decided_by = ${a.userId})` : undefined,
    );
  },
  user: (a) => {
    if (has(a, 'admin.users')) return undefined;
    if (a.kind === 'internal') return eq(s.users.userType, 'internal');
    if (a.kind === 'partner') return sql`${s.users.id} in (select user_id from partner_user_assignments where partner_id in (${idList(a.partnerIds)}))`;
    return eq(s.users.id, a.userId);
  },
  audit_log: (a) => (has(a, 'admin.audit') ? undefined : NONE),
  material_record: (a) => {
    if (a.kind === 'customer') return NONE;
    if (a.kind === 'partner') return sql`${s.materialRecords.projectId} in (select id from projects where partner_id in (${idList(a.partnerIds)}))`;
    if (has(a, 'project.read_all') || has(a, 'material.manage')) return undefined;
    return NONE;
  },
};

export function scopeFor(objectKey: string, actor: Actor): Scope {
  if (isSystem(actor)) return undefined;
  const fn = scopes[objectKey];
  if (!fn) return false;
  return fn(actor);
}
