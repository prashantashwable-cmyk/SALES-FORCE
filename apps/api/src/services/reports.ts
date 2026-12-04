/**
 * Operational reports. Each report is a parameterised query over live records, restricted by
 * permission and organisation, and can be exported as CSV. Money is returned in paise and
 * formatted by the client; CSV exports carry rupee amounts with two decimals.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { PermissionKey } from '@aiec/shared';
import type { Executor } from '../db';
import { has, requirePerm, type Actor } from '../lib/actor';
import { badRequest, forbidden, notFound } from '../lib/errors';

type ColType = 'text' | 'date' | 'datetime' | 'money' | 'count' | 'percent_bps' | 'number' | 'boolean';
export interface Column { key: string; label: string; type: ColType }
interface Params { from: string; to: string; days: number }
interface ReportDef {
  key: string; title: string; module: 'sales' | 'partner' | 'project' | 'finance' | 'maintenance'; description: string; perm: PermissionKey;
  params: ('period' | 'days')[]; columns: (a: Actor) => Column[]; query: (a: Actor, p: Params) => SQL;
}

const IST = sql.raw(`'Asia/Kolkata'`);
const startOf = (d: string) => sql`(${d}::date::timestamp at time zone ${IST})`;
const endOf = (d: string) => sql`((${d}::date + 1)::timestamp at time zone ${IST})`;
const c = (key: string, label: string, type: ColType = 'text'): Column => ({ key, label, type });

const REPORTS: ReportDef[] = [
  {
    key: 'lead_source_conversion', title: 'Lead source conversion', module: 'sales', perm: 'reports.sales', params: ['period'],
    description: 'Leads created in the period by source, with how many were qualified, won and lost.',
    columns: () => [c('source', 'Source'), c('leads', 'Leads', 'count'), c('qualified', 'Qualified or later', 'count'), c('won', 'Won', 'count'), c('lost', 'Lost', 'count'), c('conversion_bps', 'Win rate of closed', 'percent_bps'), c('won_value', 'Estimated value won', 'money')],
    query: (a, p) => sql`select coalesce(source, 'unspecified') source, count(*)::int leads,
        count(*) filter (where qualified_at is not null)::int qualified, count(*) filter (where status = 'won')::int won, count(*) filter (where status = 'lost')::int lost,
        case when count(*) filter (where status in ('won','lost')) > 0 then round(10000.0 * count(*) filter (where status = 'won') / count(*) filter (where status in ('won','lost')))::int end conversion_bps,
        coalesce(sum(estimated_budget) filter (where status = 'won'), 0)::bigint won_value
      from leads where org_id = ${a.orgId} and deleted_at is null and created_at >= ${startOf(p.from)} and created_at < ${endOf(p.to)}
      group by 1 order by leads desc`,
  },
  {
    key: 'sales_rep_performance', title: 'Sales representative performance', module: 'sales', perm: 'reports.sales', params: ['period'],
    description: 'Per owner: leads received, first contact time, wins and accepted quotation value in the period.',
    columns: () => [c('owner', 'Owner'), c('leads', 'Leads', 'count'), c('contacted', 'Contacted', 'count'), c('avg_first_contact_hours', 'Avg. hours to first contact', 'number'), c('won', 'Won', 'count'), c('lost', 'Lost', 'count'), c('accepted_value', 'Accepted quotation value', 'money')],
    query: (a, p) => sql`select coalesce(u.name, 'Unassigned') owner, count(l.id)::int leads, count(l.first_contacted_at)::int contacted,
        round(avg(extract(epoch from (l.first_contacted_at - l.created_at)) / 3600)::numeric, 1) avg_first_contact_hours,
        count(*) filter (where l.status = 'won')::int won, count(*) filter (where l.status = 'lost')::int lost,
        coalesce((select sum(q.grand_total) from quotations q where q.org_id = ${a.orgId} and q.owner_id = u.id and q.status = 'accepted' and q.decided_at >= ${startOf(p.from)} and q.decided_at < ${endOf(p.to)}), 0)::bigint accepted_value
      from leads l left join users u on u.id = l.owner_id
      where l.org_id = ${a.orgId} and l.deleted_at is null and l.created_at >= ${startOf(p.from)} and l.created_at < ${endOf(p.to)}
      group by u.id, u.name order by leads desc`,
  },
  {
    key: 'open_pipeline', title: 'Open pipeline', module: 'sales', perm: 'reports.sales', params: [],
    description: 'Every open opportunity with owner, stage, value and expected close date.',
    columns: () => [c('number', 'Opportunity'), c('name', 'Name'), c('account', 'Account'), c('owner', 'Owner'), c('stage', 'Stage'), c('amount', 'Value', 'money'), c('expected_close_date', 'Expected close', 'date'), c('age_days', 'Age (days)', 'count')],
    query: (a) => sql`select o.number, o.name, ac.name account, u.name owner, o.stage, o.amount, o.expected_close_date, (current_date - o.created_at::date)::int age_days
      from opportunities o join accounts ac on ac.id = o.account_id left join users u on u.id = o.owner_id
      where o.org_id = ${a.orgId} and o.deleted_at is null and o.stage not in ('closed_won','closed_lost') order by o.expected_close_date nulls last, o.amount desc nulls last`,
  },
  {
    key: 'quotation_register', title: 'Quotation register', module: 'sales', perm: 'reports.sales', params: ['period'],
    description: 'Quotations created in the period with status, value and (for cost-authorised users) margin.',
    columns: (a) => [c('number', 'Quotation'), c('title', 'Title'), c('account', 'Account'), c('owner', 'Owner'), c('status', 'Status'), c('version', 'Version', 'count'), c('grand_total', 'Grand total', 'money'),
      ...(has(a, 'quotation.view_cost') ? [c('margin_bps', 'Margin', 'percent_bps')] : []), c('sent_at', 'Sent', 'datetime'), c('decided_at', 'Decided', 'datetime')],
    query: (a, p) => sql`select q.number, q.title, ac.name account, u.name owner, q.status, q.current_version_no version, q.grand_total,
        ${has(a, 'quotation.view_cost') ? sql`v.margin_bps,` : sql``} q.sent_at, q.decided_at
      from quotations q join accounts ac on ac.id = q.account_id left join users u on u.id = q.owner_id
      left join quotation_versions v on v.quotation_id = q.id and v.version_no = q.current_version_no
      where q.org_id = ${a.orgId} and q.created_at >= ${startOf(p.from)} and q.created_at < ${endOf(p.to)} order by q.created_at desc`,
  },
  {
    key: 'partner_performance', title: 'Partner performance', module: 'partner', perm: 'reports.partner', params: [],
    description: 'Per partner: projects, on-time completion, inspection pass rate, open defects, rework and customer rating.',
    columns: () => [c('partner', 'Partner'), c('status', 'Status'), c('active_projects', 'Active projects', 'count'), c('completed_projects', 'Completed', 'count'), c('on_time_bps', 'On time', 'percent_bps'),
      c('inspection_pass_bps', 'Inspection pass rate', 'percent_bps'), c('open_defects', 'Open defects', 'count'), c('rework_requests', 'Rework requests', 'count'), c('avg_rating', 'Avg. service rating', 'number'), c('commission_billed', 'Commission billed', 'money')],
    query: (a) => sql`select p.company_name partner, p.status,
        (select count(*) from projects x where x.partner_id = p.id and x.status not in ('completed','closed','cancelled'))::int active_projects,
        (select count(*) from projects x where x.partner_id = p.id and x.status in ('completed','closed'))::int completed_projects,
        (select case when count(*) > 0 then round(10000.0 * count(*) filter (where actual_completion <= target_completion) / count(*))::int end from projects x where x.partner_id = p.id and x.status in ('completed','closed') and x.target_completion is not null) on_time_bps,
        (select case when count(*) > 0 then round(10000.0 * count(*) filter (where i.status = 'passed') / count(*))::int end from inspections i join projects x on x.id = i.project_id where x.partner_id = p.id and i.status in ('passed','failed')) inspection_pass_bps,
        (select count(*) from defects d where d.partner_id = p.id and d.status not in ('verified','closed'))::int open_defects,
        (select count(*) from audit_logs al join work_orders w on w.id::text = al.record_id where w.partner_id = p.id and al.action = 'work_order.request_rework')::int rework_requests,
        (select round(avg(customer_rating)::numeric, 1) from service_cases sc where sc.assigned_partner_id = p.id and sc.customer_rating is not null) avg_rating,
        (select coalesce(sum(amount), 0) from commission_ledger cl where cl.partner_id = p.id and cl.status in ('billed','settled'))::bigint commission_billed
      from partners p where p.org_id = ${a.orgId} and p.deleted_at is null and p.status in ('active','suspended','approved') order by p.company_name`,
  },
  {
    key: 'partner_document_expiry', title: 'Partner document expiry', module: 'partner', perm: 'reports.partner', params: ['days'],
    description: 'Verified partner documents that expire within the chosen number of days (or have expired).',
    columns: () => [c('partner', 'Partner'), c('partner_status', 'Partner status'), c('doc_type', 'Document'), c('reference_number', 'Reference'), c('expires_on', 'Expires', 'date'), c('days_left', 'Days left', 'number')],
    query: (a, p) => sql`select pa.company_name partner, pa.status partner_status, d.doc_type, d.reference_number, d.expires_on, (d.expires_on - current_date)::int days_left
      from partner_documents d join partners pa on pa.id = d.partner_id
      where pa.org_id = ${a.orgId} and pa.deleted_at is null and d.status = 'verified' and d.expires_on is not null and d.expires_on <= current_date + ${p.days}::int order by d.expires_on`,
  },
  {
    key: 'project_status', title: 'Project status', module: 'project', perm: 'reports.project', params: [],
    description: 'All projects not closed or cancelled, with phase, health, dates, contract value and collections.',
    columns: () => [c('number', 'Project'), c('name', 'Name'), c('account', 'Customer'), c('partner', 'Partner'), c('pm', 'Project manager'), c('status', 'Status'), c('health', 'Health'),
      c('start_target', 'Target start', 'date'), c('target_completion', 'Target completion', 'date'), c('contract_value', 'Contract value', 'money'), c('collected', 'Collected', 'money'), c('outstanding', 'Outstanding', 'money')],
    query: (a) => sql`select p.number, p.name, ac.name account, pa.company_name partner, u.name pm, p.status, p.health, p.start_target, p.target_completion, p.contract_value,
        coalesce((select sum(amount_received) from payment_schedules s where s.project_id = p.id and s.status <> 'reversed'), 0)::bigint collected,
        coalesce((select sum(amount_due - amount_received) from payment_schedules s where s.project_id = p.id and s.status <> 'reversed'), 0)::bigint outstanding
      from projects p join accounts ac on ac.id = p.account_id left join partners pa on pa.id = p.partner_id left join users u on u.id = p.project_manager_id
      where p.org_id = ${a.orgId} and p.status not in ('closed','cancelled') order by p.target_completion nulls last`,
  },
  {
    key: 'milestone_delays', title: 'Milestone delays', module: 'project', perm: 'reports.project', params: [],
    description: 'Milestones past their planned end date and not completed, with the recorded delay reason.',
    columns: () => [c('project', 'Project'), c('milestone', 'Milestone'), c('status', 'Status'), c('planned_end', 'Planned end', 'date'), c('days_late', 'Days late', 'count'), c('owner', 'Owner'), c('delay_reason', 'Delay reason')],
    query: (a) => sql`select p.number project, m.name milestone, m.status, m.planned_end, (current_date - m.planned_end)::int days_late, u.name owner, m.delay_reason
      from project_milestones m join projects p on p.id = m.project_id left join users u on u.id = m.owner_id
      where p.org_id = ${a.orgId} and m.status not in ('completed','skipped') and m.planned_end < current_date and p.status not in ('completed','closed','cancelled')
      order by days_late desc`,
  },
  {
    key: 'inspection_results', title: 'Inspection results', module: 'project', perm: 'reports.project', params: ['period'],
    description: 'Inspections completed in the period with outcome and defects raised.',
    columns: () => [c('number', 'Inspection'), c('project', 'Project'), c('partner', 'Partner'), c('inspection_type', 'Type'), c('inspector', 'Inspector'), c('status', 'Result'), c('completed_at', 'Completed', 'datetime'), c('defects', 'Defects raised', 'count'), c('reinspection', 'Reinspection', 'boolean')],
    query: (a, p) => sql`select i.number, pr.number project, pa.company_name partner, i.inspection_type, u.name inspector, i.status, i.completed_at,
        (select count(*) from defects d where d.inspection_id = i.id)::int defects, (i.reinspection_of is not null) reinspection
      from inspections i join projects pr on pr.id = i.project_id left join partners pa on pa.id = pr.partner_id left join users u on u.id = i.inspector_id
      where i.org_id = ${a.orgId} and i.completed_at >= ${startOf(p.from)} and i.completed_at < ${endOf(p.to)} order by i.completed_at desc`,
  },
  {
    key: 'collections_register', title: 'Collections register', module: 'finance', perm: 'reports.finance', params: ['period'],
    description: 'Payments verified in the period, including refund reversals (negative), with reconciliation status.',
    columns: () => [c('number', 'Payment'), c('payment_date', 'Payment date', 'date'), c('project', 'Project'), c('account', 'Customer'), c('method', 'Method'), c('transaction_ref', 'Reference'), c('amount', 'Amount', 'money'), c('status', 'Status'), c('verified_by', 'Verified by'), c('reconciled', 'Reconciled', 'boolean')],
    query: (a, p) => sql`select py.number, py.payment_date, pr.number project, ac.name account, py.method, py.transaction_ref, py.amount, py.status, u.name verified_by, py.reconciled
      from payments py join projects pr on pr.id = py.project_id join accounts ac on ac.id = py.account_id left join users u on u.id = py.verified_by
      where py.org_id = ${a.orgId} and py.status in ('verified','reversed') and py.verified_at >= ${startOf(p.from)} and py.verified_at < ${endOf(p.to)} order by py.verified_at`,
  },
  {
    key: 'receivables_aging', title: 'Receivables ageing', module: 'finance', perm: 'reports.finance', params: [],
    description: 'Outstanding customer milestones grouped into ageing buckets by due date.',
    columns: () => [c('project', 'Project'), c('account', 'Customer'), c('milestone', 'Milestone'), c('due_date', 'Due date', 'date'), c('amount_due', 'Amount due', 'money'), c('received', 'Received', 'money'), c('outstanding', 'Outstanding', 'money'), c('days_overdue', 'Days overdue', 'count'), c('bucket', 'Bucket')],
    query: (a) => sql`select pr.number project, ac.name account, s.name milestone, s.due_date, s.amount_due, s.amount_received received, (s.amount_due - s.amount_received) outstanding,
        greatest(0, current_date - s.due_date)::int days_overdue,
        case when s.due_date is null or s.due_date >= current_date then 'Not yet due' when current_date - s.due_date <= 30 then '1–30 days' when current_date - s.due_date <= 60 then '31–60 days'
             when current_date - s.due_date <= 90 then '61–90 days' else 'Over 90 days' end bucket
      from payment_schedules s join projects pr on pr.id = s.project_id join accounts ac on ac.id = pr.account_id
      where s.org_id = ${a.orgId} and s.status <> 'reversed' and s.amount_due > s.amount_received and pr.status <> 'cancelled' order by s.due_date nulls last`,
  },
  {
    key: 'commission_ledger', title: 'Commission ledger', module: 'finance', perm: 'reports.finance', params: ['period'],
    description: 'Every commission accrual, reversal and adjustment posted in the period, with its trigger.',
    columns: () => [c('created_at', 'Posted', 'datetime'), c('partner', 'Partner'), c('project', 'Project'), c('entry_type', 'Type'), c('trigger_type', 'Trigger'), c('basis_amount', 'Basis', 'money'), c('rate_bps', 'Rate', 'percent_bps'), c('amount', 'Commission', 'money'), c('tax_amount', 'Tax', 'money'), c('status', 'Status'), c('statement', 'Statement')],
    query: (a, p) => sql`select cl.created_at, pa.company_name partner, pr.number project, cl.entry_type, cl.trigger_type, cl.basis_amount, cl.rate_bps, cl.amount, cl.tax_amount, cl.status, st.number statement
      from commission_ledger cl join partners pa on pa.id = cl.partner_id join projects pr on pr.id = cl.project_id left join commission_statements st on st.id = cl.statement_id
      where cl.org_id = ${a.orgId} and cl.created_at >= ${startOf(p.from)} and cl.created_at < ${endOf(p.to)} order by cl.created_at`,
  },
  {
    key: 'partner_settlements', title: 'Partner settlements', module: 'finance', perm: 'reports.finance', params: ['period'],
    description: 'Settlements recorded in the period with commission deducted and reconciliation status.',
    columns: () => [c('number', 'Settlement'), c('partner', 'Partner'), c('statement', 'Statement'), c('direction', 'Direction'), c('gross_amount', 'Gross', 'money'), c('commission_deducted', 'Commission deducted', 'money'), c('net_amount', 'Net', 'money'), c('status', 'Status'), c('payment_ref', 'Payment ref'), c('paid_at', 'Paid', 'datetime')],
    query: (a, p) => sql`select po.number, pa.company_name partner, st.number statement, po.direction, po.gross_amount, po.commission_deducted, po.net_amount, po.status, po.payment_ref, po.paid_at
      from partner_payouts po join partners pa on pa.id = po.partner_id left join commission_statements st on st.id = po.statement_id
      where po.org_id = ${a.orgId} and po.created_at >= ${startOf(p.from)} and po.created_at < ${endOf(p.to)} order by po.created_at`,
  },
  {
    key: 'service_sla', title: 'Service SLA performance', module: 'maintenance', perm: 'reports.maintenance', params: ['period'],
    description: 'Service cases reported in the period with response and resolution against target.',
    columns: () => [c('number', 'Case'), c('asset', 'Elevator'), c('account', 'Customer'), c('partner', 'Partner'), c('priority', 'Priority'), c('category', 'Category'), c('status', 'Status'), c('reported_at', 'Reported', 'datetime'),
      c('response_hours', 'Hours to first response', 'number'), c('response_met', 'Response target met', 'boolean'), c('resolution_hours', 'Hours to resolve', 'number'), c('resolution_met', 'Resolution target met', 'boolean'), c('rating', 'Rating', 'number')],
    query: (a, p) => sql`select sc.number, ast.elevator_identifier asset, ac.name account, pa.company_name partner, sc.priority, sc.category, sc.status, sc.reported_at,
        round((extract(epoch from (sc.first_response_at - sc.reported_at)) / 3600)::numeric, 1) response_hours,
        case when sc.target_response_at is null then null when sc.first_response_at is null then (now() <= sc.target_response_at) else sc.first_response_at <= sc.target_response_at end response_met,
        round((extract(epoch from (sc.resolved_at - sc.reported_at)) / 3600)::numeric, 1) resolution_hours,
        case when sc.target_resolution_at is null then null when sc.resolved_at is null then (now() <= sc.target_resolution_at) else sc.resolved_at <= sc.target_resolution_at end resolution_met,
        sc.customer_rating rating
      from service_cases sc join assets ast on ast.id = sc.asset_id join accounts ac on ac.id = sc.account_id left join partners pa on pa.id = sc.assigned_partner_id
      where sc.org_id = ${a.orgId} and sc.reported_at >= ${startOf(p.from)} and sc.reported_at < ${endOf(p.to)} order by sc.reported_at`,
  },
  {
    key: 'contract_renewals', title: 'Contract renewals due', module: 'maintenance', perm: 'reports.maintenance', params: ['days'],
    description: 'Warranty and AMC contracts ending within the chosen number of days, with renewal status.',
    columns: () => [c('number', 'Contract'), c('type', 'Type'), c('asset', 'Elevator'), c('account', 'Customer'), c('partner', 'Partner'), c('end_date', 'Ends', 'date'), c('days_left', 'Days left', 'number'), c('contract_value', 'Value', 'money'), c('renewal_status', 'Renewal status')],
    query: (a, p) => sql`select mc.number, mc.type, ast.elevator_identifier asset, ac.name account, pa.company_name partner, mc.end_date, (mc.end_date - current_date)::int days_left, mc.contract_value, coalesce(mc.renewal_status, 'not_started') renewal_status
      from maintenance_contracts mc join assets ast on ast.id = mc.asset_id join accounts ac on ac.id = mc.account_id left join partners pa on pa.id = mc.partner_id
      where mc.org_id = ${a.orgId} and mc.status in ('active','expiring') and mc.end_date <= current_date + ${p.days}::int order by mc.end_date`,
  },
];

export function listReports(a: Actor) {
  return REPORTS.filter((r) => has(a, r.perm)).map((r) => ({ key: r.key, title: r.title, module: r.module, description: r.description, params: r.params, columns: r.columns(a) }));
}

function parseParams(def: ReportDef, q: Record<string, string | undefined>): Params {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const from = q.from ?? `${today.slice(0, 8)}01`;
  const to = q.to ?? today;
  if (def.params.includes('period')) {
    if (!re.test(from) || !re.test(to)) throw badRequest('Use YYYY-MM-DD for the period');
    if (to < from) throw badRequest('The period end must be on or after its start');
    if (Date.parse(to) - Date.parse(from) > 3 * 366 * 86_400_000) throw badRequest('Choose a period of at most three years');
  }
  const days = q.days ? Number(q.days) : 30;
  if (!Number.isInteger(days) || days < 0 || days > 730) throw badRequest('Days must be between 0 and 730');
  return { from, to, days };
}

export async function runReport(tx: Executor, a: Actor, key: string, q: Record<string, string | undefined>) {
  const def = REPORTS.find((r) => r.key === key);
  if (!def) throw notFound('Report');
  requirePerm(a, def.perm);
  if (a.kind !== 'internal') throw forbidden(); // reports are internal; partner and customer roles never hold report permissions
  const params = parseParams(def, q);
  const result = await tx.execute(sql`${def.query(a, params)} limit 5001`);
  const rows = result.rows as Record<string, unknown>[];
  const truncated = rows.length > 5000;
  return { key: def.key, title: def.title, params: def.params.length ? params : {}, columns: def.columns(a), rows: truncated ? rows.slice(0, 5000) : rows, truncated, generatedAt: new Date().toISOString() };
}

/** CSV with protection against spreadsheet formula injection. */
export function toCsv(columns: Column[], rows: Record<string, unknown>[]) {
  const cell = (v: unknown, type: ColType) => {
    if (v === null || v === undefined) return '';
    let s: string;
    if (type === 'money') s = (Number(v) / 100).toFixed(2);
    else if (type === 'percent_bps') s = (Number(v) / 100).toFixed(2);
    else if (type === 'boolean') s = v ? 'Yes' : 'No';
    else if (v instanceof Date) s = type === 'date' ? v.toISOString().slice(0, 10) : v.toISOString();
    else s = String(v);
    if (/^[=+\-@\t\r]/.test(s) && !(type === 'money' || type === 'number' || type === 'count' || type === 'percent_bps')) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = columns.map((col) => cell(col.type === 'money' ? `${col.label} (₹)` : col.type === 'percent_bps' ? `${col.label} (%)` : col.label, 'text')).join(',');
  return [header, ...rows.map((r) => columns.map((col) => cell(r[col.key], col.type)).join(','))].join('\r\n');
}
