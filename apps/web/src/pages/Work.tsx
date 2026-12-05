import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, Download, RefreshCw, Upload } from 'lucide-react';
import { api, errorMessage, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatINR, formatBps, fmtDate, fmtDateTime, fmtNumber, fmtRelative, todayIST } from '../lib/format';
import { humanize, useMeta } from '../lib/meta';
import { FieldValue } from '../lib/fields';
import { listPending, pushPending, removePending, useOnline, usePendingCount, type PendingOp } from '../lib/offline';
import { useActionDialog } from '../components/form';
import { Badge, Button, Card, DataTable, EmptyState, ErrorBox, KeyValues, Notice, PageHeader, Spinner, StatusBadge, Tabs, cx, useToast } from '../components/ui';

const refLink = (recordType: string | null, recordId: string | null, label?: string) =>
  recordType && recordId ? <Link className="text-brand-700 hover:underline" to={`/r/${recordType}/${recordId}`}>{label ?? humanize(recordType)}</Link> : null;

// ---------------------------------------------------------------------------
// My tasks
// ---------------------------------------------------------------------------
export function TasksPage() {
  const [status, setStatus] = useState('open');
  const toast = useToast();
  const qc = useQueryClient();
  const { me } = useAuth();
  const { open, element } = useActionDialog();
  const q = useQuery({ queryKey: ['tasks-mine', status], queryFn: () => api.get<{ rows: any[]; refs: any }>('/api/tasks/mine', { status }) });
  const update = async (t: any, s: string) => {
    try { await api.patch(`/api/tasks/${t.id}`, { status: s, version: t.version }); await qc.invalidateQueries(); toast('success', s === 'done' ? 'Task completed' : 'Task updated'); } catch (e) { toast('error', errorMessage(e)); }
  };
  const now = Date.now();
  return (
    <div>
      {element}
      <PageHeader title="My tasks" subtitle="Tasks assigned to you, plus unclaimed tasks for your roles." actions={me?.user.kind === 'internal' && <Button variant="primary" onClick={() => open({ title: 'New task', path: '/api/tasks', initial: { priority: 'medium' }, success: 'Task created', fields: [{ name: 'title', label: 'Title', required: true }, { name: 'assigneeId', label: 'Assignee', type: 'user' }, { name: 'dueAt', label: 'Due', type: 'datetime' }, { name: 'priority', label: 'Priority', type: 'select', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['urgent', 'Urgent']] }, { name: 'completionCriteria', label: 'Done when', type: 'textarea' }, { name: 'description', label: 'Details', type: 'textarea' }] })}>New task</Button>} />
      <Tabs tabs={[{ key: 'open', label: 'Open' }, { key: 'done', label: 'Completed' }, { key: 'all', label: 'All' }]} active={status} onChange={setStatus} />
      <Card className="mt-4" bodyClass="p-0">
        {q.isLoading ? <Spinner /> : q.error ? <div className="p-4"><ErrorBox error={q.error} /></div> : (
          <DataTable rows={q.data!.rows} empty={status === 'open' ? 'Nothing open — you are up to date' : 'No tasks'} columns={[
            { key: 'title', label: 'Task', render: (t) => <div><div className="font-medium">{t.title}</div>{t.completionCriteria && <div className="text-xs text-slate-500">Done when: {t.completionCriteria}</div>}</div> },
            { key: 'record', label: 'Record', render: (t) => refLink(t.recordType, t.recordId, q.data!.refs?.[t.recordType]?.[t.recordId]) },
            { key: 'assignee', label: 'Owner', render: (t) => t.assigneeId ? <FieldValue field="assigneeId" value={t.assigneeId} refs={q.data!.refs} /> : <Badge tone="info">{humanize(t.assigneeRole ?? 'unassigned')} queue</Badge> },
            { key: 'priority', label: 'Priority', render: (t) => <StatusBadge value={t.priority} /> },
            { key: 'dueAt', label: 'Due', render: (t) => t.dueAt ? <span className={cx(new Date(t.dueAt).getTime() < now && !['done', 'cancelled'].includes(t.status) && 'font-medium text-red-700')}>{fmtDateTime(t.dueAt)}</span> : '—' },
            { key: 'status', label: 'Status', render: (t) => <StatusBadge machine="task" value={t.status} /> },
            { key: 'act', label: '', render: (t) => t.status === 'open' || t.status === 'in_progress' ? (
              <div className="flex justify-end gap-1">
                {t.status === 'open' && <Button size="sm" onClick={() => update(t, 'in_progress')}>{t.assigneeId ? 'Start' : 'Claim'}</Button>}
                {t.recordType !== 'approval_request' && <Button size="sm" variant="primary" onClick={() => update(t, 'done')}>Done</Button>}
                {t.recordType === 'approval_request' && <Link to={`/approvals/${t.recordId}`}><Button size="sm" variant="primary">Review</Button></Link>}
              </div>
            ) : null },
          ]} />
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Approvals inbox & detail
// ---------------------------------------------------------------------------
export function ApprovalsPage() {
  const q = useQuery({ queryKey: ['approvals-pending'], queryFn: () => api.get<{ rows: any[]; refs: any }>('/api/approvals/pending') });
  const nav = useNavigate();
  return (
    <div>
      <PageHeader title="Approvals" subtitle="Requests waiting at an approval level you hold. Decisions are permanent and recorded in the audit trail." />
      <Card bodyClass="p-0">
        {q.isLoading ? <Spinner /> : q.error ? <div className="p-4"><ErrorBox error={q.error} /></div> : (
          <DataTable rows={q.data!.rows} onRowClick={(r) => nav(`/approvals/${r.id}`)} empty="No approvals waiting for you" columns={[
            { key: 'number', label: 'Request' }, { key: 'title', label: 'Subject', render: (r) => <span className="font-medium">{r.title}</span> },
            { key: 'type', label: 'Type', render: (r) => humanize(r.type) },
            { key: 'amount', label: 'Amount', align: 'right', render: (r) => (r.amount != null ? formatINR(r.amount) : '—') },
            { key: 'level', label: 'Level', render: (r) => `${r.currentLevel + 1} of ${r.levels.length} · ${r.levels[r.currentLevel]?.label ?? ''}` },
            { key: 'requestedAt', label: 'Waiting', render: (r) => fmtRelative(r.requestedAt) },
          ]} />
        )}
      </Card>
    </div>
  );
}

export function ApprovalDetailPage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['approval', id], queryFn: () => api.get<any>(`/api/approvals/${id}`) });
  const { open, element } = useActionDialog();
  const nav = useNavigate();
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const { record: r, decisions, refs } = q.data;
  const decide = (decision: 'approved' | 'rejected') => open({ title: decision === 'approved' ? 'Approve request' : 'Reject request', path: `/api/approvals/${r.id}/decide`, extra: { decision, version: r.version }, danger: decision === 'rejected', fields: [{ name: 'comment', label: decision === 'approved' ? 'Comment' : 'Reason for rejection', type: 'textarea', required: true }], success: decision === 'approved' ? 'Approved' : 'Rejected' }, () => nav('/approvals'));
  return (
    <div className="space-y-4">
      {element}
      <PageHeader title={r.title} subtitle={<span className="flex items-center gap-2">{r.number} <StatusBadge machine="approval_request" value={r.status} /></span>} actions={r.status === 'pending' && <><Button variant="danger" onClick={() => decide('rejected')}>Reject</Button><Button variant="primary" onClick={() => decide('approved')}>Approve</Button></>} />
      <KeyValues items={[
        { label: 'Record', value: refLink(r.recordType, r.recordId, `Open ${humanize(r.recordType)}`) }, { label: 'Type', value: humanize(r.type) }, { label: 'Amount', value: r.amount != null ? formatINR(r.amount) : '—' },
        { label: 'Requested by', value: <FieldValue field="requestedBy" value={r.requestedBy} refs={refs} /> }, { label: 'Requested', value: fmtDateTime(r.requestedAt) }, { label: 'Summary', value: r.summary ?? '—', wide: true },
      ]} />
      {Array.isArray(r.reasons) && r.reasons.length > 0 && (
        <Notice tone="warning"><div className="font-medium">Why approval is needed</div><ul className="mt-1 list-disc pl-5">{r.reasons.map((x: any, i: number) => <li key={i}>{typeof x === 'string' ? x : x.message ?? JSON.stringify(x)}</li>)}</ul></Notice>
      )}
      <Card title="Approval chain">
        <ol className="space-y-2">
          {r.levels.map((l: any, i: number) => {
            const d = decisions.find((x: any) => x.level === i);
            return (
              <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="w-6 text-slate-500">{i + 1}.</span><span className="font-medium">{l.label}</span>
                {d ? <><StatusBadge value={d.decision} /><span className="text-slate-600">by <FieldValue field="decidedBy" value={d.decidedBy} refs={refs} /> · {fmtDateTime(d.decidedAt)}</span>{d.comment && <span className="italic text-slate-600">“{d.comment}”</span>}</>
                  : i === r.currentLevel && r.status === 'pending' ? <Badge tone="warning">Waiting</Badge> : <Badge>Not reached</Badge>}
              </li>
            );
          })}
        </ol>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
export function NotificationsPage() {
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<{ rows: any[]; unread: number }>('/api/notifications') });
  const qc = useQueryClient();
  const markRead = async (ids?: string[]) => { await api.post('/api/notifications/read', { ids }); await qc.invalidateQueries({ queryKey: ['notifications'] }); };
  return (
    <div>
      <PageHeader title="Notifications" subtitle={q.data ? `${q.data.unread} unread` : undefined} actions={!!q.data?.unread && <Button onClick={() => markRead()}><CheckCheck className="h-4 w-4" /> Mark all read</Button>} />
      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : !q.data!.rows.length ? <EmptyState title="No notifications yet" /> : (
        <Card bodyClass="p-0">
          <ul className="divide-y divide-slate-100">
            {q.data!.rows.map((n) => (
              <li key={n.id} className={cx('flex items-start gap-3 px-4 py-3', !n.readAt && 'bg-brand-50/50')}>
                <StatusBadge value={n.severity} />
                <div className="min-w-0 flex-1">
                  <div className={cx('text-sm', !n.readAt && 'font-semibold')}>{n.recordType && n.recordId ? <Link className="hover:underline" to={`/r/${n.recordType}/${n.recordId}`} onClick={() => !n.readAt && markRead([n.id])}>{n.title}</Link> : n.title}</div>
                  {n.body && <div className="text-sm text-slate-600">{n.body}</div>}
                  <div className="text-xs text-slate-500">{fmtDateTime(n.createdAt)}</div>
                </div>
                {!n.readAt && <Button size="sm" variant="ghost" onClick={() => markRead([n.id])}>Mark read</Button>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
function fmtCell(type: string, v: any) {
  if (v == null || v === '') return '—';
  switch (type) {
    case 'money': return formatINR(Number(v));
    case 'date': return fmtDate(v);
    case 'datetime': return fmtDateTime(v);
    case 'count': case 'number': return fmtNumber(Number(v));
    case 'percent_bps': return formatBps(Number(v));
    case 'boolean': return v ? 'Yes' : 'No';
    default: return String(v).includes('_') && !String(v).includes(' ') ? humanize(String(v)) : String(v);
  }
}

export function ReportsPage() {
  const list = useQuery({ queryKey: ['reports'], queryFn: () => api.get<{ rows: any[] } | any[]>('/api/reports') });
  const reports: any[] = Array.isArray(list.data) ? list.data : (list.data as any)?.rows ?? [];
  const [key, setKey] = useState<string>('');
  const today = todayIST();
  const [params, setParams] = useState({ from: `${today.slice(0, 8)}01`, to: today, days: '30' });
  const [applied, setApplied] = useState<typeof params | null>(null);
  const def = reports.find((r) => r.key === key);
  const query = def && applied ? { ...(def.params.includes('period') ? { from: applied.from, to: applied.to } : {}), ...(def.params.includes('days') ? { days: applied.days } : {}) } : null;
  const run = useQuery({ queryKey: ['report', key, query], queryFn: () => api.get<any>(`/api/reports/${key}`, query!), enabled: !!query });
  const modules = [...new Set(reports.map((r) => r.module))];
  return (
    <div>
      <PageHeader title="Reports" subtitle="Generated live from records you are allowed to see. Export to CSV for further analysis." />
      {list.isLoading ? <Spinner /> : list.error ? <ErrorBox error={list.error} /> : !reports.length ? <EmptyState title="No reports available for your role" /> : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_1fr]">
          <Card bodyClass="p-2">
            {modules.map((m) => (
              <div key={m} className="mb-2">
                <div className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{humanize(m)}</div>
                {reports.filter((r) => r.module === m).map((r) => (
                  <button key={r.key} type="button" onClick={() => { setKey(r.key); setApplied(params); }} className={cx('block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-slate-100', key === r.key && 'bg-brand-50 font-medium text-brand-800')}>{r.title}</button>
                ))}
              </div>
            ))}
          </Card>
          <div className="min-w-0 space-y-3">
            {!def ? <EmptyState title="Choose a report" /> : (
              <>
                <Card>
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="min-w-0 flex-1"><div className="font-semibold">{def.title}</div>{def.description && <div className="text-sm text-slate-600">{def.description}</div>}</div>
                    {def.params.includes('period') && <>
                      <div><label className="label" htmlFor="rp-from">From</label><input id="rp-from" type="date" className="input" value={params.from} onChange={(e) => setParams({ ...params, from: e.target.value })} /></div>
                      <div><label className="label" htmlFor="rp-to">To</label><input id="rp-to" type="date" className="input" value={params.to} onChange={(e) => setParams({ ...params, to: e.target.value })} /></div>
                    </>}
                    {def.params.includes('days') && <div><label className="label" htmlFor="rp-days">Next (days)</label><input id="rp-days" type="number" className="input w-24" value={params.days} onChange={(e) => setParams({ ...params, days: e.target.value })} /></div>}
                    <Button variant="primary" onClick={() => setApplied({ ...params })}><RefreshCw className="h-4 w-4" /> Run</Button>
                    {query && <a className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50" href={`/api/reports/${key}/export.csv${qs(query)}`}><Download className="h-4 w-4" /> CSV</a>}
                  </div>
                </Card>
                <Card bodyClass="p-0">
                  {run.isLoading ? <Spinner /> : run.error ? <div className="p-4"><ErrorBox error={run.error} /></div> : run.data && (
                    <>
                      <div className="flex justify-between border-b border-slate-100 px-4 py-2 text-xs text-slate-500"><span>{fmtNumber(run.data.rows.length)} rows{run.data.truncated && ' (first 5,000 — export CSV for all)'}</span><span>Generated {fmtDateTime(run.data.generatedAt)}</span></div>
                      <DataTable rows={run.data.rows} rowKey={(r: any) => r.id ?? JSON.stringify(r)} empty="No data for these parameters" columns={run.data.columns.map((c: any) => ({ key: c.key, label: c.label, align: ['money', 'count', 'number', 'percent_bps'].includes(c.type) ? 'right' : undefined, render: (row: any) => fmtCell(c.type, row[c.key]) }))} />
                    </>
                  )}
                </Card>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Field sync centre
// ---------------------------------------------------------------------------
export function SyncPage() {
  const online = useOnline();
  const count = usePendingCount();
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const pending = useQuery({ queryKey: ['pending-ops', count], queryFn: listPending });
  const conflicts = useQuery({ queryKey: ['sync-conflicts'], queryFn: () => api.get<{ rows: any[] }>('/api/sync/conflicts'), enabled: online });
  const push = async () => {
    setBusy(true);
    try {
      const res = await pushPending();
      const applied = res.filter((r) => r.result === 'applied').length;
      const conflictsN = res.filter((r) => r.result === 'conflict').length;
      const rejected = res.filter((r) => r.result === 'rejected');
      toast(conflictsN || rejected.length ? 'info' : 'success', `${applied} applied, ${conflictsN} conflict(s), ${rejected.length} rejected`);
      if (rejected.length) toast('error', rejected.map((r) => r.error).filter(Boolean).join('; ') || 'Some changes were rejected');
      await qc.invalidateQueries();
    } catch (e) { toast('error', errorMessage(e)); } finally { setBusy(false); }
  };
  const resolve = async (op: any, resolution: 'keep_server' | 'apply_mine') => {
    try { await api.post(`/api/sync/conflicts/${op.id}/resolve`, { resolution, version: op.serverVersion }); await qc.invalidateQueries(); toast('success', resolution === 'apply_mine' ? 'Your change was applied' : 'Kept the server version'); } catch (e) { toast('error', errorMessage(e)); }
  };
  const discard = async (op: PendingOp) => { if (confirm('Discard this unsynced change from the device?')) await removePending([op.clientOpId]); };
  return (
    <div className="space-y-4">
      <PageHeader title="Field sync" subtitle="Changes saved without a connection wait here. The server applies a change only if nobody else edited the record since; otherwise it becomes a conflict for you to resolve." actions={<Button variant="primary" disabled={!online || !count} loading={busy} onClick={push}><Upload className="h-4 w-4" /> Sync now</Button>} />
      {!online && <Notice tone="warning">You are offline. Changes stay on this device until you reconnect.</Notice>}
      <Card title={`On this device (${count})`} bodyClass="p-0">
        <DataTable rows={pending.data ?? []} rowKey={(o) => o.clientOpId} empty="Nothing waiting to sync" columns={[
          { key: 'label', label: 'Change', render: (o) => <>{o.label} · {refLink(o.recordType, o.recordId, 'open record')}</> },
          { key: 'baseVersion', label: 'Based on version' }, { key: 'createdAt', label: 'Saved', render: (o) => fmtDateTime(o.createdAt) },
          { key: 'act', label: '', render: (o) => <Button size="sm" variant="ghost" onClick={() => discard(o)}>Discard</Button> },
        ]} />
      </Card>
      <Card title="Conflicts to resolve" bodyClass="p-0">
        {conflicts.isLoading ? <Spinner /> : conflicts.error ? <div className="p-4"><ErrorBox error={conflicts.error} /></div> : (
          <DataTable rows={conflicts.data?.rows ?? []} empty="No conflicts" columns={[
            { key: 'record', label: 'Record', render: (o) => refLink(o.recordType, o.recordId) },
            { key: 'versions', label: 'Versions', render: (o) => `yours based on v${o.baseVersion}, server now v${o.serverVersion}` },
            { key: 'payload', label: 'Your change', render: (o) => <code className="block max-w-md truncate text-xs" title={JSON.stringify(o.payload)}>{Object.keys(o.payload).join(', ')}</code> },
            { key: 'createdAt', label: 'Pushed', render: (o) => fmtDateTime(o.createdAt) },
            { key: 'act', label: '', render: (o) => <div className="flex justify-end gap-1"><Button size="sm" onClick={() => resolve(o, 'keep_server')}>Keep server</Button><Button size="sm" variant="primary" onClick={() => resolve(o, 'apply_mine')}>Apply mine</Button></div> },
          ]} />
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Profile & password
// ---------------------------------------------------------------------------
export function ProfilePage() {
  const { me } = useAuth();
  const { open, element } = useActionDialog();
  if (!me) return null;
  return (
    <div className="space-y-4">
      {element}
      <PageHeader title="My profile" actions={<Button onClick={() => open({ title: 'Change password', path: '/api/auth/password/change', fields: [{ name: 'currentPassword', label: 'Current password', type: 'password', required: true }, { name: 'newPassword', label: 'New password', type: 'password', required: true, help: 'At least 10 characters, not a common password.' }], success: 'Password changed' })}>Change password</Button>} />
      <KeyValues items={[
        { label: 'Name', value: me.user.name }, { label: 'Email', value: me.user.email }, { label: 'Account type', value: humanize(me.user.kind) },
        { label: 'Roles', value: me.user.roleLabels.join(', ') || '—', wide: true },
        ...(me.user.partnerName ? [{ label: 'Partner company', value: me.user.partnerName }] : []),
        { label: 'Organisation', value: me.organization },
      ]} />
      <Card title="What you can do"><div className="flex flex-wrap gap-1">{me.permissions.map((p) => <Badge key={p}>{p}</Badge>)}</div></Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lead import (validate first, then import)
// ---------------------------------------------------------------------------
export function LeadImportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const qc = useQueryClient();
  const meta = useMeta();
  const go = async (dryRun: boolean) => {
    if (!file) return;
    setBusy(true);
    try {
      const res = await api.upload<any>('/api/leads/import', file, { dryRun: String(dryRun) });
      setResult(res);
      if (!dryRun && res.imported) { toast('success', `${res.imported} leads imported`); await qc.invalidateQueries(); }
    } catch (e) { toast('error', errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <PageHeader title="Import leads" subtitle="Upload a CSV. Every row is validated first; nothing is imported unless all rows are valid." />
      <Card>
        <p className="text-sm text-slate-600">Columns: <code>customer_name, mobile, alt_mobile, email, customer_type, building_name, site_address, city, state, pincode, source, elevator_category, floors, lifts_required, estimated_budget_inr, expected_purchase_date, requirements, priority, owner_email, notes</code> (header row required). Allowed sources: {meta.data?.picklists?.lead_source?.map((p: any) => p.value).join(', ') ?? '…'}.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input type="file" accept=".csv,text/csv" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }} aria-label="CSV file" />
          <Button disabled={!file} loading={busy} onClick={() => go(true)}>Validate</Button>
          <Button variant="primary" disabled={!file || !result || result.invalid > 0 || !result.dryRun} loading={busy} onClick={() => go(false)}>Import {result?.total ?? ''} rows</Button>
        </div>
      </Card>
      {result && (
        <Card title={result.dryRun ? `Validation: ${result.total - result.invalid} valid, ${result.invalid} with errors` : `Imported ${result.imported} of ${result.total}`} bodyClass="p-0">
          <DataTable rows={result.report} rowKey={(r: any) => String(r.row)} columns={[
            { key: 'row', label: 'Row' }, { key: 'ok', label: 'Result', render: (r: any) => (r.ok ? <Badge tone="success">{r.number ?? 'Valid'}</Badge> : <Badge tone="danger">Error</Badge>) },
            { key: 'errors', label: 'Errors', render: (r: any) => r.errors.join('; ') }, { key: 'warnings', label: 'Warnings', render: (r: any) => r.warnings.join('; ') },
          ]} />
        </Card>
      )}
    </div>
  );
}
