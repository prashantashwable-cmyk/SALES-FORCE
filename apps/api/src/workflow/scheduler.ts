import { sql } from 'drizzle-orm';
import { getDb, schema as s, type Executor } from '../db';
import { systemActor, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { getSetting } from '../lib/settings';
import { applyTransition } from '../lib/transition';
import { getHooks } from '../lib/hooks';

/** Scheduler-driven transitions run the same extra/after hooks as user transitions (guards are for user actions). */
async function systemTransition(tx: Executor, actor: Actor, object: string, row: any, action: string, comment?: string) {
  const hooks = getHooks(object, action);
  const body = { comment: comment ?? null };
  const extra = hooks.extra ? hooks.extra(row, body) : undefined;
  const updated = await applyTransition(tx, actor, object, row, action, { system: true, authorized: true, comment, extra });
  if (hooks.after) await hooks.after(tx, actor, row, body, updated);
  return updated;
}
import { addDaysIso, isoDate } from '../lib/util';
import { emit } from './engine';

/**
 * Time-based automation: SLA breaches, reminders and expiries. Every emitted event carries a
 * dedupe key, so running the scheduler repeatedly (or on several workers) never duplicates
 * tasks or notifications. Only status changes the business rules define as automatic are made
 * here (quotation/proposal/contract expiry, payment milestone due/overdue, missed visits).
 */

type Job = (tx: Executor, actor: Actor) => Promise<number>;
const rows = async <T = any>(tx: Executor, q: any): Promise<T[]> => (await tx.execute(q)).rows as T[];

const jobs: Record<string, Job> = {
  async leadUntouched(tx, actor) {
    const { leadUntouchedHours: h } = await getSetting(tx, actor.orgId, 'sla');
    const list = await rows(tx, sql`
      select l.id, l.number, l.customer_name, l.owner_id, l.last_activity_at, u.name owner_name,
             floor(extract(epoch from (now() - coalesce(l.last_activity_at, l.assigned_at, l.created_at))) / ${h * 3600})::int bucket
      from leads l left join users u on u.id = l.owner_id
      where l.org_id = ${actor.orgId} and l.deleted_at is null and l.status not in ('won','lost','on_hold')
        and coalesce(l.last_activity_at, l.assigned_at, l.created_at) < now() - make_interval(hours => ${h})`);
    for (const r of list) {
      await emit(tx, actor, 'sla.lead_untouched', {
        recordType: 'lead', recordId: r.id, dedupeKey: `lead_untouched:${r.id}:${r.last_activity_at ?? 'none'}:${r.bucket}`,
        payload: { number: r.number, customerName: r.customer_name, ownerId: r.owner_id, ownerName: r.owner_name ?? 'Unassigned', hours: h * r.bucket, lastActivityAt: r.last_activity_at ? new Date(r.last_activity_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'never' },
      });
    }
    return list.length;
  },

  async leadFollowUpDue(tx, actor) {
    const list = await rows(tx, sql`select id, number, customer_name, owner_id, next_follow_up_at from leads
      where org_id = ${actor.orgId} and deleted_at is null and status not in ('won','lost') and next_follow_up_at is not null and next_follow_up_at <= now()`);
    for (const r of list) {
      await emit(tx, actor, 'sla.lead_followup_due', { recordType: 'lead', recordId: r.id, dedupeKey: `lead_followup:${r.id}:${new Date(r.next_follow_up_at).toISOString()}`, payload: { number: r.number, customerName: r.customer_name, ownerId: r.owner_id } });
    }
    return list.length;
  },

  async quotationExpiry(tx, actor) {
    const list = await rows(tx, sql`select * from quotations where org_id = ${actor.orgId} and valid_until is not null and valid_until < ${isoDate()}
      and status in ('draft','under_review','approval_pending','approved','sent','viewed','negotiation')`);
    for (const r of list) {
      const q = await tx.query.quotations.findFirst({ where: (t, { eq }) => eq(t.id, r.id) });
      if (q) await systemTransition(tx, actor, 'quotation', q, 'expire', `Validity ended on ${r.valid_until}`);
    }
    return list.length;
  },

  async proposalExpiry(tx, actor) {
    const list = await rows(tx, sql`select id from partner_proposals where org_id = ${actor.orgId} and status = 'invited' and response_due_at is not null and response_due_at < now()`);
    for (const r of list) {
      const p = await tx.query.partnerProposals.findFirst({ where: (t, { eq }) => eq(t.id, r.id) });
      if (p) await systemTransition(tx, actor, 'partner_proposal', p, 'expire', 'Response deadline passed without a submission');
    }
    return list.length;
  },

  async partnerDocumentExpiry(tx, actor) {
    const { reminderDays } = await getSetting(tx, actor.orgId, 'document_expiry');
    const maxDays = Math.max(0, ...reminderDays);
    const today = isoDate();
    const list = await rows(tx, sql`select d.id, d.partner_id, d.doc_type, d.expires_on, p.company_name from partner_documents d join partners p on p.id = d.partner_id
      where p.org_id = ${actor.orgId} and d.status = 'verified' and d.expires_on is not null and d.expires_on <= ${addDaysIso(today, maxDays)}`);
    for (const r of list) {
      const daysLeft = Math.round((Date.parse(r.expires_on) - Date.parse(today)) / 86_400_000);
      const bucket = daysLeft < 0 ? 'expired' : String(reminderDays.filter((d) => daysLeft <= d).sort((a, b) => a - b)[0]);
      await emit(tx, actor, 'sla.partner_document_expiring', { recordType: 'partner', recordId: r.partner_id, dedupeKey: `pdoc_expiry:${r.id}:${bucket}`, payload: { partnerId: r.partner_id, companyName: r.company_name, docType: r.doc_type, expiresOn: r.expires_on, daysLeft } });
    }
    return list.length;
  },

  async milestoneOverdue(tx, actor) {
    const list = await rows(tx, sql`select m.id, m.name, m.planned_end, m.owner_id, p.id project_id, p.number project_number, p.project_manager_id, p.partner_id from project_milestones m join projects p on p.id = m.project_id
      where p.org_id = ${actor.orgId} and p.status not in ('draft','completed','closed','cancelled','on_hold') and m.status not in ('completed','skipped') and m.planned_end is not null and m.planned_end < ${isoDate()}`);
    for (const r of list) {
      await emit(tx, actor, 'sla.milestone_overdue', { recordType: 'project', recordId: r.project_id, dedupeKey: `milestone_overdue:${r.id}:${r.planned_end}`, payload: { name: r.name, projectNumber: r.project_number, ownerId: r.owner_id ?? r.project_manager_id, projectManagerId: r.project_manager_id, partnerId: r.partner_id } });
    }
    return list.length;
  },

  async workOrderOverdue(tx, actor) {
    const list = await rows(tx, sql`select w.id, w.number, w.due_date, w.partner_id, p.project_manager_id from work_orders w join projects p on p.id = w.project_id
      where w.org_id = ${actor.orgId} and w.status in ('assigned','in_progress','blocked','rework_required') and w.due_date is not null and w.due_date < ${isoDate()}`);
    for (const r of list) {
      await emit(tx, actor, 'sla.workorder_overdue', { recordType: 'work_order', recordId: r.id, dedupeKey: `wo_overdue:${r.id}:${r.due_date}`, payload: { number: r.number, partnerId: r.partner_id, ownerId: r.project_manager_id, projectManagerId: r.project_manager_id } });
    }
    return list.length;
  },

  async paymentMilestones(tx, actor) {
    const today = isoDate();
    let n = 0;
    const due = await rows(tx, sql`update payment_schedules set status = 'due', updated_at = now() where org_id = ${actor.orgId} and status = 'pending' and due_date is not null and due_date <= ${today} returning id, name, project_id`);
    const overdue = await rows(tx, sql`update payment_schedules set status = 'overdue', updated_at = now() where org_id = ${actor.orgId} and status in ('due','partially_paid') and due_date is not null and due_date < ${today} and amount_received < amount_due returning id, name, project_id, due_date`);
    for (const [event, list, status] of [['sla.payment_due', due, 'due'], ['sla.payment_overdue', overdue, 'overdue']] as const) {
      for (const r of list as any[]) {
        n++;
        const [p] = await rows(tx, sql`select number, account_id, project_manager_id from projects where id = ${r.project_id}`);
        await audit(tx, actor, { action: `payment_schedule.${status}`, recordType: 'payment_schedule', recordId: r.id, after: { status }, reason: 'Due date reached' });
        await emit(tx, actor, event, { recordType: 'payment_schedule', recordId: r.id, dedupeKey: `${event}:${r.id}`, payload: { name: r.name, projectNumber: p?.number, accountId: p?.account_id, ownerId: p?.project_manager_id } });
      }
    }
    return n;
  },

  async serviceSla(tx, actor) {
    const list = await rows(tx, sql`select id, number, assigned_partner_id, account_id,
        (first_response_at is null and target_response_at < now()) response_breached,
        (resolved_at is null and target_resolution_at < now()) resolution_breached
      from service_cases where org_id = ${actor.orgId} and status not in ('resolved','customer_confirmation','closed','cancelled')
        and ((first_response_at is null and target_response_at < now()) or (resolved_at is null and target_resolution_at < now()))`);
    for (const r of list) {
      const breach = r.resolution_breached ? 'resolution' : 'response';
      await tx.execute(sql`update service_cases set sla_breached = true, updated_at = now() where id = ${r.id} and not sla_breached`);
      await emit(tx, actor, 'sla.service_breached', { recordType: 'service_case', recordId: r.id, dedupeKey: `service_sla:${r.id}:${breach}`, payload: { number: r.number, breach: `${breach} SLA`, partnerId: r.assigned_partner_id, accountId: r.account_id } });
    }
    return list.length;
  },

  async contractExpiry(tx, actor) {
    const today = isoDate();
    const { renewalNoticeDays } = await getSetting(tx, actor.orgId, 'maintenance');
    const maxDays = Math.max(0, ...renewalNoticeDays);
    const list = await rows(tx, sql`select id, number, end_date, account_id, partner_id, status from maintenance_contracts where org_id = ${actor.orgId} and status in ('active','expiring') and end_date <= ${addDaysIso(today, maxDays)}`);
    for (const r of list) {
      const c = await tx.query.maintenanceContracts.findFirst({ where: (t, { eq }) => eq(t.id, r.id) });
      if (!c) continue;
      if (r.end_date < today) { await systemTransition(tx, actor, 'maintenance_contract', c, 'expire', `Ended on ${r.end_date}`); continue; }
      if (r.status === 'active') await systemTransition(tx, actor, 'maintenance_contract', c, 'mark_expiring');
      const daysLeft = Math.round((Date.parse(r.end_date) - Date.parse(today)) / 86_400_000);
      const bucket = renewalNoticeDays.filter((d) => daysLeft <= d).sort((a, b) => a - b)[0];
      await emit(tx, actor, 'sla.contract_expiring', { recordType: 'maintenance_contract', recordId: r.id, dedupeKey: `contract_expiring:${r.id}:${bucket}`, payload: { number: r.number, endDate: r.end_date, accountId: r.account_id, partnerId: r.partner_id, daysLeft } });
    }
    return list.length;
  },

  async visitMissed(tx, actor) {
    const list = await rows(tx, sql`update service_visits v set status = 'missed' from assets a where a.id = v.asset_id and v.org_id = ${actor.orgId} and v.status = 'scheduled' and v.scheduled_date < ${isoDate()}
      returning v.id, v.scheduled_date, v.partner_id, a.number asset_number, a.account_id`);
    for (const r of list) {
      await audit(tx, actor, { action: 'service_visit.missed', recordType: 'service_visit', recordId: r.id, after: { status: 'missed' }, reason: 'Scheduled date passed without completion' });
      await emit(tx, actor, 'sla.visit_missed', { recordType: 'service_visit', recordId: r.id, dedupeKey: `visit_missed:${r.id}`, payload: { assetNumber: r.asset_number, scheduledDate: r.scheduled_date, partnerId: r.partner_id, accountId: r.account_id } });
    }
    return list.length;
  },
};

export const JOB_NAMES = Object.keys(jobs);

/** Run every scheduled job for every organisation. Each job runs in its own transaction. */
export async function runScheduledJobs(only?: string[]) {
  const db = getDb();
  const orgs = await db.select({ id: s.organizations.id }).from(s.organizations);
  const results: Record<string, number | string> = {};
  for (const org of orgs) {
    const actor = systemActor(org.id);
    const summary: Record<string, number | string> = {};
    let ok = true;
    for (const [name, job] of Object.entries(jobs)) {
      if (only && !only.includes(name)) continue;
      try {
        summary[name] = await db.transaction((tx) => job(tx, actor));
      } catch (e: any) {
        ok = false;
        summary[name] = `error: ${e?.message ?? e}`;
      }
      results[`${org.id}:${name}`] = summary[name];
    }
    // Run record for the system health screen.
    await db.insert(s.integrationLogs).values({
      orgId: org.id, integration: 'scheduler', direction: 'internal', operation: only ? only.join(',') : 'all', success: ok,
      summary: JSON.stringify(summary).slice(0, 2000), error: ok ? null : 'One or more jobs failed',
    });
  }
  return results;
}

/** Postgres advisory lock so only one worker runs the scheduler at a time. */
export async function withSchedulerLock<T>(fn: () => Promise<T>): Promise<T | null> {
  const pool = (await import('../db')).getPool();
  const client = await pool.connect();
  try {
    const { rows: r } = await client.query('select pg_try_advisory_lock(727001) as ok');
    if (!r[0].ok) return null;
    try { return await fn(); } finally { await client.query('select pg_advisory_unlock(727001)'); }
  } finally {
    client.release();
  }
}
