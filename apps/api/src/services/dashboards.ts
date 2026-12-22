/**
 * Role dashboards. Every figure is computed from live records at request time, scoped to what
 * the viewer may see, and carries a drill-down to the list it was counted from. No figure is
 * stored, estimated or hard-coded; an empty organisation shows zeros.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { Executor } from '../db';
import { has, type Actor } from '../lib/actor';
import { getSetting } from '../lib/settings';

type Format = 'count' | 'money' | 'percent_bps' | 'rating';
export interface Kpi { key: string; label: string; value: number | null; format: Format; tone?: 'neutral' | 'good' | 'warning' | 'danger'; drill?: { object: string; filters: Record<string, string> } | null; hint?: string }
export interface Chart { key: string; title: string; kind: 'bar' | 'line'; format: Format; series: { label: string; value: number }[]; drill?: { object: string; field: string } }
export interface Section { key: string; title: string; kpis: Kpi[]; charts: Chart[] }

const IST = sql.raw(`'Asia/Kolkata'`);
const monthStart = sql`(date_trunc('month', now() at time zone ${IST}) at time zone ${IST})`;
const todayEnd = sql`((date_trunc('day', now() at time zone ${IST}) + interval '1 day') at time zone ${IST})`;
const todayIso = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function row(tx: Executor, q: SQL): Promise<Record<string, any>> {
  return ((await tx.execute(q)).rows[0] as Record<string, any>) ?? {};
}
async function rows(tx: Executor, q: SQL): Promise<Record<string, any>[]> {
  return (await tx.execute(q)).rows as Record<string, any>[];
}
const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const tone = (v: number, warnAt = 1): Kpi['tone'] => (v >= warnAt ? 'warning' : 'neutral');

/** Lead ownership condition for the viewer (own + direct reports, or all). */
function leadScope(a: Actor, alias = 'l'): SQL {
  if (has(a, 'lead.read_all')) return sql`true`;
  return sql`(${sql.raw(alias)}.owner_id = ${a.userId} or ${sql.raw(alias)}.owner_id in (select id from users where manager_id = ${a.userId}))`;
}
function projectScope(a: Actor, alias = 'p'): SQL {
  if (has(a, 'project.read_all')) return sql`true`;
  return sql`${sql.raw(alias)}.project_manager_id = ${a.userId}`;
}

async function salesSection(tx: Executor, a: Actor): Promise<Section> {
  const sla = await getSetting(tx, a.orgId, 'sla');
  const own = !has(a, 'lead.read_all');
  const ownerFilter: Record<string, string> = own ? { ownerId: a.userId } : {};
  const lc = leadScope(a);
  const k = await row(tx, sql`select
      count(*) filter (where l.status not in ('won','lost')) open_leads,
      count(*) filter (where l.created_at >= ${monthStart}) new_this_month,
      count(*) filter (where l.status = 'new' and l.created_at < now() - make_interval(hours => ${sla.leadFirstContactHours})) uncontacted,
      count(*) filter (where l.status not in ('won','lost') and l.next_follow_up_at < ${todayEnd}) followups_due,
      count(*) filter (where l.status = 'won' and l.closed_at > now() - interval '90 days') won90,
      count(*) filter (where l.status = 'lost' and l.closed_at > now() - interval '90 days') lost90
    from leads l where l.org_id = ${a.orgId} and l.deleted_at is null and ${lc}`);
  const q = await row(tx, sql`select
      count(*) filter (where q.status in ('sent','viewed')) awaiting,
      count(*) filter (where q.status = 'pending_approval') pending_approval,
      coalesce(sum(q.grand_total) filter (where q.status = 'accepted' and q.decided_at >= ${monthStart}), 0) accepted_value
    from quotations q where q.org_id = ${a.orgId} and ${has(a, 'quotation.read_all') ? sql`true` : sql`q.owner_id = ${a.userId}`}`);
  const won = n(k.won90), lost = n(k.lost90);
  const bySource = await rows(tx, sql`select coalesce(source, 'unspecified') label, count(*)::int value from leads l
    where l.org_id = ${a.orgId} and l.deleted_at is null and l.created_at > now() - interval '90 days' and ${lc} group by 1 order by 2 desc limit 10`);
  const pipeline = await rows(tx, sql`select o.stage label, coalesce(sum(o.amount), 0)::bigint value from opportunities o
    where o.org_id = ${a.orgId} and o.deleted_at is null and o.stage not in ('closed_won','closed_lost')
      and ${has(a, 'opportunity.read_all') ? sql`true` : sql`o.owner_id = ${a.userId}`} group by 1 order by 2 desc`);
  return {
    key: 'sales', title: own ? 'My sales' : 'Sales',
    kpis: [
      { key: 'open_leads', label: 'Open leads', value: n(k.open_leads), format: 'count', drill: { object: 'lead', filters: { ...ownerFilter, status: 'ne:won' } } },
      { key: 'new_leads', label: 'New leads this month', value: n(k.new_this_month), format: 'count', drill: { object: 'lead', filters: { ...ownerFilter } } },
      { key: 'uncontacted', label: `Not contacted within ${sla.leadFirstContactHours} h`, value: n(k.uncontacted), format: 'count', tone: n(k.uncontacted) ? 'danger' : 'good', drill: { object: 'lead', filters: { ...ownerFilter, status: 'new' } } },
      { key: 'followups_due', label: 'Follow-ups due today or overdue', value: n(k.followups_due), format: 'count', tone: tone(n(k.followups_due)), drill: { object: 'lead', filters: { ...ownerFilter, nextFollowUpAt: `lte:${new Date().toISOString()}` } } },
      { key: 'quotes_awaiting', label: 'Quotations awaiting customer', value: n(q.awaiting), format: 'count', drill: { object: 'quotation', filters: { status: 'in:sent,viewed' } } },
      { key: 'quotes_pending_approval', label: 'Quotations pending approval', value: n(q.pending_approval), format: 'count', tone: tone(n(q.pending_approval)), drill: { object: 'quotation', filters: { status: 'pending_approval' } } },
      { key: 'accepted_value', label: 'Accepted this month', value: n(q.accepted_value), format: 'money', drill: { object: 'quotation', filters: { status: 'accepted' } } },
      { key: 'win_rate', label: 'Win rate (90 days)', value: won + lost ? Math.round((won / (won + lost)) * 10000) : null, format: 'percent_bps', hint: won + lost ? `${won} won of ${won + lost} closed` : 'No leads closed in the last 90 days' },
    ],
    charts: [
      { key: 'leads_by_source', title: 'Leads by source (90 days)', kind: 'bar', format: 'count', series: bySource.map((r) => ({ label: r.label, value: n(r.value) })), drill: { object: 'lead', field: 'source' } },
      { key: 'pipeline_by_stage', title: 'Open pipeline by stage', kind: 'bar', format: 'money', series: pipeline.map((r) => ({ label: r.label, value: n(r.value) })), drill: { object: 'opportunity', field: 'stage' } },
    ],
  };
}

async function projectSection(tx: Executor, a: Actor): Promise<Section> {
  const pc = projectScope(a);
  const today = todayIso();
  const k = await row(tx, sql`select
      count(*) filter (where p.status not in ('completed','closed','cancelled')) active,
      count(*) filter (where p.status not in ('completed','closed','cancelled') and p.health in ('at_risk','delayed','blocked')) at_risk,
      count(*) filter (where p.status = 'on_hold') on_hold
    from projects p where p.org_id = ${a.orgId} and ${pc}`);
  const m = await row(tx, sql`select count(*) c from project_milestones m join projects p on p.id = m.project_id
    where p.org_id = ${a.orgId} and ${pc} and m.status not in ('completed','skipped') and m.planned_end < ${today} and p.status not in ('completed','closed','cancelled','on_hold')`);
  const w = await row(tx, sql`select count(*) filter (where w.status = 'submitted_for_review') review, count(*) filter (where w.status = 'blocked') blocked
    from work_orders w join projects p on p.id = w.project_id where w.org_id = ${a.orgId} and ${pc}`);
  const d = await row(tx, sql`select count(*) c from defects d join projects p on p.id = d.project_id where d.org_id = ${a.orgId} and ${pc} and d.status not in ('verified','closed')`);
  const ins = await row(tx, sql`select count(*) c from inspections i join projects p on p.id = i.project_id where i.org_id = ${a.orgId} and ${pc} and i.status = 'scheduled' and i.scheduled_at < now() + interval '7 days'`);
  const byStatus = await rows(tx, sql`select p.status label, count(*)::int value from projects p where p.org_id = ${a.orgId} and ${pc} and p.status not in ('closed','cancelled') group by 1 order by 2 desc`);
  const pmFilter: Record<string, string> = has(a, 'project.read_all') ? {} : { projectManagerId: a.userId };
  return {
    key: 'projects', title: has(a, 'project.read_all') ? 'Projects' : 'My projects',
    kpis: [
      { key: 'active', label: 'Active projects', value: n(k.active), format: 'count', drill: { object: 'project', filters: { ...pmFilter, status: 'in:draft,confirmed,planning,site_readiness,procurement,ready_for_installation,installation_in_progress,qa_pending,handover_pending,on_hold' } } },
      { key: 'at_risk', label: 'At risk, delayed or blocked', value: n(k.at_risk), format: 'count', tone: n(k.at_risk) ? 'danger' : 'good', drill: { object: 'project', filters: { ...pmFilter, health: 'in:at_risk,delayed,blocked' } } },
      { key: 'overdue_milestones', label: 'Overdue milestones', value: n(m.c), format: 'count', tone: tone(n(m.c)), drill: { object: 'project', filters: { ...pmFilter, health: 'in:at_risk,delayed,blocked' } } },
      { key: 'wo_review', label: 'Work orders awaiting review', value: n(w.review), format: 'count', tone: tone(n(w.review)), drill: { object: 'work_order', filters: { status: 'submitted_for_review' } } },
      { key: 'wo_blocked', label: 'Blocked work orders', value: n(w.blocked), format: 'count', tone: n(w.blocked) ? 'danger' : 'neutral', drill: { object: 'work_order', filters: { status: 'blocked' } } },
      { key: 'open_defects', label: 'Open defects', value: n(d.c), format: 'count', tone: tone(n(d.c)), drill: { object: 'defect', filters: { status: 'in:open,assigned,correction_in_progress,submitted_for_reinspection,rejected' } } },
      { key: 'inspections_week', label: 'Inspections due in 7 days', value: n(ins.c), format: 'count', drill: { object: 'inspection', filters: { status: 'scheduled' } } },
      { key: 'on_hold', label: 'On hold', value: n(k.on_hold), format: 'count', drill: { object: 'project', filters: { ...pmFilter, status: 'on_hold' } } },
    ],
    charts: [{ key: 'projects_by_status', title: 'Projects by status', kind: 'bar', format: 'count', series: byStatus.map((r) => ({ label: r.label, value: n(r.value) })), drill: { object: 'project', field: 'status' } }],
  };
}

async function financeSection(tx: Executor, a: Actor): Promise<Section> {
  const today = todayIso();
  const pay = await row(tx, sql`select
      coalesce(sum(amount) filter (where status in ('verified','reversed') and verified_at >= ${monthStart}), 0) collected_month,
      count(*) filter (where status = 'pending_verification') pending,
      coalesce(sum(amount) filter (where status = 'pending_verification'), 0) pending_amount
    from payments where org_id = ${a.orgId}`);
  const rec = await row(tx, sql`select coalesce(sum(amount_due - amount_received), 0) outstanding,
      coalesce(sum(amount_due - amount_received) filter (where due_date < ${today}), 0) overdue,
      count(*) filter (where due_date < ${today} and amount_due > amount_received) overdue_count
    from payment_schedules where org_id = ${a.orgId} and status <> 'reversed'`);
  const com = await row(tx, sql`select coalesce(sum(amount) filter (where created_at >= ${monthStart}), 0) recognised_month,
      coalesce(sum(amount) filter (where status = 'open'), 0) unbilled from commission_ledger where org_id = ${a.orgId}`);
  const st = await row(tx, sql`select count(*) filter (where status = 'under_review') review, count(*) filter (where status = 'payable') payable from commission_statements where org_id = ${a.orgId}`);
  const trend = await rows(tx, sql`select to_char(date_trunc('month', verified_at at time zone ${IST}), 'Mon YYYY') label, date_trunc('month', verified_at at time zone ${IST}) m, coalesce(sum(amount), 0)::bigint value
    from payments where org_id = ${a.orgId} and status in ('verified','reversed') and verified_at > now() - interval '6 months' group by 1, 2 order by 2`);
  return {
    key: 'finance', title: 'Finance',
    kpis: [
      { key: 'collected_month', label: 'Collected this month (net of refunds)', value: n(pay.collected_month), format: 'money', drill: { object: 'payment', filters: { status: 'in:verified,reversed' } } },
      { key: 'outstanding', label: 'Outstanding receivable', value: n(rec.outstanding), format: 'money', drill: { object: 'payment_schedule', filters: { status: 'in:pending,due,overdue,partially_paid' } } },
      { key: 'overdue', label: 'Overdue receivable', value: n(rec.overdue), format: 'money', tone: n(rec.overdue) ? 'danger' : 'good', hint: `${n(rec.overdue_count)} milestone(s)`, drill: { object: 'payment_schedule', filters: { dueDate: `lte:${addDays(today, -1)}`, status: 'ne:paid' } } },
      { key: 'pending_verification', label: 'Payments awaiting verification', value: n(pay.pending), format: 'count', tone: tone(n(pay.pending)), hint: n(pay.pending) ? `Amount pending: ₹${(n(pay.pending_amount) / 100).toLocaleString('en-IN')}` : undefined, drill: { object: 'payment', filters: { status: 'pending_verification' } } },
      { key: 'commission_month', label: 'Commission recognised this month', value: n(com.recognised_month), format: 'money', drill: { object: 'commission_ledger', filters: {} } },
      { key: 'commission_unbilled', label: 'Commission not yet billed', value: n(com.unbilled), format: 'money', drill: { object: 'commission_ledger', filters: { status: 'open' } } },
      { key: 'statements_review', label: 'Statements under review', value: n(st.review), format: 'count', drill: { object: 'commission_statement', filters: { status: 'under_review' } } },
      { key: 'statements_payable', label: 'Statements payable', value: n(st.payable), format: 'count', tone: tone(n(st.payable)), drill: { object: 'commission_statement', filters: { status: 'payable' } } },
    ],
    charts: [{ key: 'collections_trend', title: 'Verified collections, last 6 months', kind: 'line', format: 'money', series: trend.map((r) => ({ label: r.label, value: n(r.value) })) }],
  };
}

async function serviceSection(tx: Executor, a: Actor): Promise<Section> {
  const today = todayIso();
  const c = await row(tx, sql`select count(*) filter (where status not in ('resolved','closed','customer_confirmation')) open,
      count(*) filter (where status not in ('resolved','closed','customer_confirmation') and (sla_breached or target_resolution_at < now())) breached,
      count(*) filter (where status not in ('resolved','closed','customer_confirmation') and priority = 'critical') critical,
      avg(customer_rating) filter (where closed_at > now() - interval '90 days') rating
    from service_cases where org_id = ${a.orgId}`);
  const v = await row(tx, sql`select count(*) filter (where status = 'scheduled' and scheduled_date between ${today} and ${addDays(today, 7)}) due7, count(*) filter (where status = 'missed') missed from service_visits where org_id = ${a.orgId}`);
  const k = await row(tx, sql`select count(*) c from maintenance_contracts where org_id = ${a.orgId} and status in ('active','expiring') and end_date <= ${addDays(today, 60)}`);
  const byCat = await rows(tx, sql`select category label, count(*)::int value from service_cases where org_id = ${a.orgId} and reported_at > now() - interval '90 days' group by 1 order by 2 desc`);
  return {
    key: 'service', title: 'Maintenance & service',
    kpis: [
      { key: 'open_cases', label: 'Open service cases', value: n(c.open), format: 'count', drill: { object: 'service_case', filters: { status: 'in:new,assigned,accepted,in_progress,waiting_for_parts,reopened' } } },
      { key: 'breached', label: 'Past resolution target', value: n(c.breached), format: 'count', tone: n(c.breached) ? 'danger' : 'good', drill: { object: 'service_case', filters: { slaBreached: 'true' } } },
      { key: 'critical', label: 'Critical cases open', value: n(c.critical), format: 'count', tone: n(c.critical) ? 'danger' : 'neutral', drill: { object: 'service_case', filters: { priority: 'critical', status: 'in:new,assigned,accepted,in_progress,waiting_for_parts,reopened' } } },
      { key: 'visits_due', label: 'Preventive visits due in 7 days', value: n(v.due7), format: 'count', drill: { object: 'service_visit', filters: { status: 'scheduled' } } },
      { key: 'visits_missed', label: 'Missed visits', value: n(v.missed), format: 'count', tone: tone(n(v.missed)), drill: { object: 'service_visit', filters: { status: 'missed' } } },
      { key: 'renewals', label: 'Contracts ending in 60 days', value: n(k.c), format: 'count', tone: tone(n(k.c)), drill: { object: 'maintenance_contract', filters: { status: 'in:active,expiring', endDate: `lte:${addDays(today, 60)}` } } },
      { key: 'rating', label: 'Customer rating (90 days)', value: c.rating === null || c.rating === undefined ? null : Math.round(Number(c.rating) * 10) / 10, format: 'rating', hint: c.rating == null ? 'No rated cases yet' : 'Out of 5' },
    ],
    charts: [{ key: 'cases_by_category', title: 'Cases by category (90 days)', kind: 'bar', format: 'count', series: byCat.map((r) => ({ label: r.label, value: n(r.value) })), drill: { object: 'service_case', field: 'category' } }],
  };
}

async function partnerNetworkSection(tx: Executor, a: Actor): Promise<Section> {
  const today = todayIso();
  const p = await row(tx, sql`select count(*) filter (where status = 'active') active,
      count(*) filter (where status in ('application_submitted','document_review','verification_pending','more_info_required')) onboarding,
      count(*) filter (where status = 'suspended') suspended from partners where org_id = ${a.orgId} and deleted_at is null`);
  const d = await row(tx, sql`select count(*) c from partner_documents d join partners p on p.id = d.partner_id where p.org_id = ${a.orgId} and p.status = 'active' and d.status = 'verified' and d.expires_on <= ${addDays(today, 30)}`);
  const pr = await row(tx, sql`select count(*) filter (where status = 'invited' and response_due_at < now() + interval '2 days') due_soon, count(*) filter (where status = 'submitted') to_review from partner_proposals where org_id = ${a.orgId}`);
  return {
    key: 'partners', title: 'Partner network',
    kpis: [
      { key: 'active', label: 'Active licensed partners', value: n(p.active), format: 'count', drill: { object: 'partner', filters: { status: 'active' } } },
      { key: 'onboarding', label: 'In onboarding / verification', value: n(p.onboarding), format: 'count', drill: { object: 'partner', filters: { status: 'in:application_submitted,document_review,verification_pending,more_info_required' } } },
      { key: 'doc_expiry', label: 'Verified documents expiring in 30 days', value: n(d.c), format: 'count', tone: n(d.c) ? 'warning' : 'good', drill: { object: 'partner', filters: { status: 'active' } } },
      { key: 'proposals_review', label: 'Proposals awaiting review', value: n(pr.to_review), format: 'count', tone: tone(n(pr.to_review)), drill: { object: 'partner_proposal', filters: { status: 'submitted' } } },
      { key: 'proposals_due', label: 'Invitations due within 2 days', value: n(pr.due_soon), format: 'count', drill: { object: 'partner_proposal', filters: { status: 'invited' } } },
      { key: 'suspended', label: 'Suspended partners', value: n(p.suspended), format: 'count', drill: { object: 'partner', filters: { status: 'suspended' } } },
    ],
    charts: [],
  };
}

/** Licensed partner portal: confined to the user's partner company (technicians to their own assignments). */
async function partnerPortalSection(tx: Executor, a: Actor): Promise<Section> {
  const pid = a.partnerIds[0] ?? '00000000-0000-0000-0000-000000000000';
  const tech = a.partnerRole !== 'admin';
  const mine = tech ? sql`and w.id in (select work_order_id from work_order_assignments where user_id = ${a.userId} and active)` : sql``;
  const w = await row(tx, sql`select count(*) filter (where w.status in ('assigned','in_progress','rework_required','blocked')) open,
      count(*) filter (where w.status = 'rework_required') rework, count(*) filter (where w.status = 'submitted_for_review') review
    from work_orders w where w.partner_id = ${pid} ${mine}`);
  const sc = await row(tx, sql`select count(*) c from service_cases where assigned_partner_id = ${pid} and status in ('assigned','accepted','in_progress','waiting_for_parts','reopened') ${tech ? sql`and assigned_technician_id = ${a.userId}` : sql``}`);
  const df = await row(tx, sql`select count(*) c from defects where partner_id = ${pid} and status in ('assigned','correction_in_progress','rejected') ${tech ? sql`and owner_id = ${a.userId}` : sql``}`);
  const kpis: Kpi[] = [
    { key: 'open_work', label: tech ? 'My open work orders' : 'Open work orders', value: n(w.open), format: 'count', drill: { object: 'work_order', filters: { status: 'in:assigned,in_progress,rework_required,blocked' } } },
    { key: 'rework', label: 'Rework requested', value: n(w.rework), format: 'count', tone: n(w.rework) ? 'danger' : 'good', drill: { object: 'work_order', filters: { status: 'rework_required' } } },
    { key: 'review', label: 'Submitted, awaiting AIEC review', value: n(w.review), format: 'count', drill: { object: 'work_order', filters: { status: 'submitted_for_review' } } },
    { key: 'service', label: tech ? 'My service cases' : 'Open service cases', value: n(sc.c), format: 'count', tone: tone(n(sc.c)), drill: { object: 'service_case', filters: {} } },
    { key: 'defects', label: tech ? 'Defects assigned to me' : 'Defects to correct', value: n(df.c), format: 'count', tone: tone(n(df.c)), drill: { object: 'defect', filters: {} } },
  ];
  if (!tech) {
    const pr = await row(tx, sql`select count(*) filter (where status = 'invited') invited, count(*) filter (where status in ('submitted','shortlisted','selection_pending')) pending from partner_proposals where partner_id = ${pid}`);
    const pj = await row(tx, sql`select count(*) c from projects where partner_id = ${pid} and status not in ('completed','closed','cancelled')`);
    const st = await row(tx, sql`select count(*) filter (where status = 'under_review') review, coalesce(sum(total_payable) filter (where status = 'payable'), 0) payable from commission_statements where partner_id = ${pid}`);
    kpis.unshift(
      { key: 'invitations', label: 'Open invitations to quote', value: n(pr.invited), format: 'count', tone: tone(n(pr.invited)), drill: { object: 'partner_proposal', filters: { status: 'invited' } } },
      { key: 'proposals', label: 'Proposals under evaluation', value: n(pr.pending), format: 'count', drill: { object: 'partner_proposal', filters: { status: 'in:submitted,shortlisted,selection_pending' } } },
      { key: 'projects', label: 'Active projects', value: n(pj.c), format: 'count', drill: { object: 'project', filters: {} } },
    );
    kpis.push(
      { key: 'statements', label: 'Commission statements to review', value: n(st.review), format: 'count', drill: { object: 'commission_statement', filters: { status: 'under_review' } } },
      { key: 'payable', label: 'Commission statements payable', value: n(st.payable), format: 'money', drill: { object: 'commission_statement', filters: { status: 'payable' } } },
    );
  }
  return { key: 'partner_portal', title: tech ? 'My work' : 'Partner overview', kpis, charts: [] };
}

async function customerPortalSection(tx: Executor, a: Actor): Promise<Section> {
  const ids = a.accountIds.length ? a.accountIds : ['00000000-0000-0000-0000-000000000000'];
  const list = sql.join(ids.map((x) => sql`${x}`), sql`, `);
  const today = todayIso();
  const q = await row(tx, sql`select count(*) c from quotations where account_id in (${list}) and status in ('sent','viewed')`);
  const pj = await row(tx, sql`select count(*) c from projects where account_id in (${list}) and status not in ('closed','cancelled')`);
  const due = await row(tx, sql`select coalesce(sum(amount_due - amount_received), 0) amt, count(*) c from payment_schedules where project_id in (select id from projects where account_id in (${list})) and status <> 'reversed' and amount_due > amount_received and (due_date is null or due_date <= ${addDays(today, 30)})`);
  const sc = await row(tx, sql`select count(*) filter (where status not in ('closed')) open, count(*) filter (where status in ('resolved','customer_confirmation')) confirm from service_cases where account_id in (${list})`);
  const ho = await row(tx, sql`select count(*) c from projects p join handover_records h on h.project_id = p.id where p.account_id in (${list}) and p.status = 'handover_pending' and not h.customer_accepted`);
  return {
    key: 'customer_portal', title: 'My elevators',
    kpis: [
      { key: 'quotes', label: 'Quotations awaiting your decision', value: n(q.c), format: 'count', tone: tone(n(q.c)), drill: { object: 'quotation', filters: { status: 'in:sent,viewed' } } },
      { key: 'projects', label: 'Projects in progress', value: n(pj.c), format: 'count', drill: { object: 'project', filters: {} } },
      { key: 'handover', label: 'Handovers awaiting your acceptance', value: n(ho.c), format: 'count', tone: tone(n(ho.c)), drill: { object: 'project', filters: { status: 'handover_pending' } } },
      { key: 'payments_due', label: 'Payments due in the next 30 days', value: n(due.amt), format: 'money', hint: `${n(due.c)} milestone(s)`, drill: { object: 'payment_schedule', filters: {} } },
      { key: 'service_open', label: 'Open service requests', value: n(sc.open), format: 'count', drill: { object: 'service_case', filters: {} } },
      { key: 'service_confirm', label: 'Resolved, awaiting your confirmation', value: n(sc.confirm), format: 'count', tone: tone(n(sc.confirm)), drill: { object: 'service_case', filters: { status: 'in:resolved,customer_confirmation' } } },
    ],
    charts: [],
  };
}

export async function myDashboard(tx: Executor, a: Actor) {
  const sections: Section[] = [];
  if (a.kind === 'partner') sections.push(await partnerPortalSection(tx, a));
  else if (a.kind === 'customer') sections.push(await customerPortalSection(tx, a));
  else {
    if (has(a, 'lead.read_all') || has(a, 'lead.read_own')) sections.push(await salesSection(tx, a));
    if (has(a, 'project.read_all') || has(a, 'project.read_own')) sections.push(await projectSection(tx, a));
    if (has(a, 'finance.read')) sections.push(await financeSection(tx, a));
    if (has(a, 'service.read_all')) sections.push(await serviceSection(tx, a));
    if (has(a, 'partner.read_all') && (has(a, 'dashboard.executive') || has(a, 'partner.onboard') || has(a, 'proposal.invite'))) sections.push(await partnerNetworkSection(tx, a));
  }
  const work = a.kind === 'internal' ? await row(tx, sql`select
      count(*) filter (where status in ('open','in_progress') and assignee_id = ${a.userId}) open,
      count(*) filter (where status in ('open','in_progress') and assignee_id = ${a.userId} and due_at < now()) overdue
    from tasks where org_id = ${a.orgId}`) : {};
  const approvals = a.kind === 'internal' && has(a, 'approvals.decide')
    ? await row(tx, sql`select count(*) c from approval_requests where org_id = ${a.orgId} and status = 'pending'
        and requested_by is distinct from ${a.userId}
        and ${a.roles.includes('super_admin') ? sql`true` : sql`(levels -> current_level ->> 'role') in (${sql.join(a.roles.map((r) => sql`${r}`), sql`, `)})`}`)
    : {};
  return {
    generatedAt: new Date().toISOString(),
    myWork: a.kind === 'internal' ? { openTasks: n(work.open), overdueTasks: n(work.overdue), approvalsWaiting: n(approvals.c) } : null,
    sections,
  };
}
