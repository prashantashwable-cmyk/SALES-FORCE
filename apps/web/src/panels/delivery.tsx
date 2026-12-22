import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, CheckCircle2, Circle } from 'lucide-react';
import { api, openDocument } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useMeta, humanize } from '../lib/meta';
import { formatINR, formatBps, fmtDate, fmtDateTime } from '../lib/format';
import { FieldValue } from '../lib/fields';
import { saveWorkOrderOffline, useOnline } from '../lib/offline';
import { Badge, Button, Card, DataTable, EmptyState, ErrorBox, KeyValues, Notice, Spinner, StatusBadge, cx, useToast } from '../components/ui';
import type { PanelProps } from '../pages/RecordPage';
import { ProjectCommissionCard } from './finance';
import { tr, tf } from '../i18n';

const PRIORITY: [string, string][] = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['urgent', 'Urgent']];

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------
export function ProjectActions(p: PanelProps) {
  const { can } = useAuth();
  const r = p.data.record;
  const templates = useQuery({ queryKey: ['insp-templates'], queryFn: () => api.get<{ rows: any[] }>('/api/inspection-templates'), enabled: can('inspection.schedule') });
  const active = !['completed', 'closed', 'cancelled'].includes(r.status);
  return (
    <>
      {r.status === 'on_hold' && can('project.manage') && <Button variant="primary" onClick={() => p.openAction({ title: 'Resume project', path: `/api/projects/${r.id}/resume`, extra: { version: r.version }, fields: [{ name: 'comment', label: 'Why work can resume', type: 'textarea', required: true }], success: 'Project resumed' })}>Resume</Button>}
      {active && can('workorder.manage') && <Button onClick={() => p.openAction({
        title: 'New work order', path: '/api/work-orders', extra: { projectId: r.id }, success: 'Work order created', wide: true, initial: { priority: 'medium' },
        intro: 'Safety checklist and required photo evidence default from the project template in Business Settings.',
        fields: [
          { name: 'category', label: 'Category', type: 'picklist', list: 'installation_task_category', required: true }, { name: 'title', label: 'Title', required: true },
          { name: 'priority', label: 'Priority', type: 'select', options: PRIORITY }, { name: 'teamName', label: 'Team name' },
          { name: 'startDate', label: 'Start', type: 'date' }, { name: 'dueDate', label: 'Due', type: 'date' },
          { name: 'completionCriteria', label: 'Completion criteria', type: 'textarea', required: true }, { name: 'description', label: 'Instructions', type: 'textarea' },
          { name: 'isCriticalMilestone', label: 'Critical milestone (requires QA inspection)', type: 'boolean' },
          ...(r.partnerId ? [{ name: 'technicianIds', label: 'Assign partner technicians now (optional)', type: 'users' as const, partnerId: r.partnerId }] : []),
        ],
      }, (wo) => wo?.id && p.navigate(`/r/work_order/${wo.id}`))}>New work order</Button>}
      {active && can('inspection.schedule') && <Button onClick={() => p.openAction({
        title: 'Schedule inspection', path: '/api/inspections', extra: { projectId: r.id }, success: 'Inspection scheduled', fields: [
          { name: 'templateId', label: 'Checklist template', type: 'select', required: true, options: (templates.data?.rows ?? []).map((t) => [t.id, `${t.name} (${humanize(t.inspectionType)})`]) },
          { name: 'inspectorId', label: 'Inspector', type: 'user', role: 'qa_inspector', required: true }, { name: 'scheduledAt', label: 'When', type: 'datetime', required: true },
          { name: 'workOrderId', label: 'Work order (optional)', type: 'ref', object: 'work_order', filters: { projectId: r.id } },
        ],
      })}>Schedule inspection</Button>}
      {active && can('issue.manage') && <Button onClick={() => p.openAction({ title: 'Raise issue / blocker', path: '/api/issues', extra: { projectId: r.id }, success: 'Issue raised', initial: { severity: 'medium' }, fields: [{ name: 'title', label: 'Title', required: true }, { name: 'severity', label: 'Severity', type: 'select', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['critical', 'Critical']] }, { name: 'isBlocker', label: 'Blocks progress', type: 'boolean' }, { name: 'ownerId', label: 'Owner', type: 'user' }, { name: 'description', label: 'Description', type: 'textarea' }] })}>Raise issue</Button>}
      {active && can('project.change_request') && <Button onClick={() => p.openAction({ title: 'Change / variation request', path: '/api/change-requests', extra: { projectId: r.id }, success: 'Change request submitted for approval', initial: { type: 'variation', direction: 'increase', scheduleDeltaDays: '0' }, transform: ({ direction, ...b }) => ({ ...b, amountDelta: (b.amountDelta ?? 0) * (direction === 'decrease' ? -1 : 1) }), fields: [{ name: 'type', label: 'Type', type: 'select', options: [['change', 'Scope change'], ['variation', 'Variation (changes contract value)']] }, { name: 'title', label: 'Title', required: true }, { name: 'direction', label: 'Value change', type: 'select', options: [['increase', 'Increase'], ['decrease', 'Decrease']] }, { name: 'amountDelta', label: 'Amount (₹, before tax)', type: 'money', help: 'Leave blank for no value change. Approved variations update the contract value.' }, { name: 'scheduleDeltaDays', label: 'Schedule change (days)', type: 'number', step: '1' }, { name: 'description', label: 'Description', type: 'textarea', required: true }] })}>Change request</Button>}
      {active && can('material.manage') && <Button onClick={() => p.openAction({ title: 'Plan material', path: '/api/materials', extra: { projectId: r.id }, success: 'Material added', initial: { unit: 'nos' }, fields: [{ name: 'item', label: 'Item', required: true }, { name: 'qty', label: 'Quantity', type: 'number', required: true }, { name: 'unit', label: 'Unit' }, { name: 'supplier', label: 'Supplier' }, { name: 'expectedDate', label: 'Expected', type: 'date' }] })}>Add material</Button>}
      {r.status === 'completed' && can('project.close') && <Button variant="primary" onClick={() => p.openAction({ title: 'Request project closure', path: `/api/projects/${r.id}/request-closure`, fields: [{ name: 'note', label: 'Closure note', type: 'textarea', required: true }], intro: 'Closure is refused until every checklist item is satisfied, and then goes through the configured approval chain.', success: 'Closure requested' })}>Request closure</Button>}
    </>
  );
}

export function ProjectPanel({ data, openAction }: PanelProps) {
  const r = data.record;
  const { can, me } = useAuth();
  const q = useQuery({ queryKey: ['project-overview', r.id], queryFn: () => api.get<any>(`/api/projects/${r.id}/overview`) });
  const fin = useQuery({ queryKey: ['project-finance', r.id], queryFn: () => api.get<any>(`/api/projects/${r.id}/finance`), enabled: me?.user.kind !== 'partner' && (can('finance.read', 'portal.customer')) });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title="Milestones" className="lg:col-span-2" bodyClass="p-0">
          <DataTable rows={d.milestones} empty="No milestones" columns={[
            { key: 'name', label: 'Phase' }, { key: 'status', label: 'Status', render: (m) => <StatusBadge value={m.status} /> },
            { key: 'planned', label: 'Planned', render: (m) => `${fmtDate(m.plannedStart)} → ${fmtDate(m.plannedEnd)}` },
            { key: 'actual', label: 'Actual', render: (m) => m.actualStart ? `${fmtDate(m.actualStart)} → ${fmtDate(m.actualEnd)}` : '—' },
            { key: 'delayReason', label: 'Delay reason', render: (m) => m.delayReason ?? '' },
            { key: 'act', label: '', render: (m) => can('project.manage') ? <Button size="sm" onClick={() => openAction({ title: `Update ${m.name}`, method: 'patch', path: `/api/milestones/${m.id}`, extra: { version: m.version }, initial: m, success: 'Milestone updated', fields: [{ name: 'status', label: 'Status', type: 'select', options: [['pending', 'Pending'], ['in_progress', 'In progress'], ['completed', 'Completed'], ['blocked', 'Blocked'], ['skipped', 'Skipped']] }, { name: 'plannedStart', label: 'Planned start', type: 'date' }, { name: 'plannedEnd', label: 'Planned end', type: 'date' }, { name: 'ownerId', label: 'Owner', type: 'user' }, { name: 'delayReason', label: 'Delay reason (required when late)', type: 'textarea' }] })}>Update</Button> : null },
          ]} />
        </Card>
        {d.closure && (
          <Card title="Closure checklist">
            <ul className="space-y-1.5">
              {d.closure.items.map((i: any) => (
                <li key={i.key} className="flex items-start gap-2 text-sm">
                  {i.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-label="Done" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-label="Not done" />}
                  <span>{i.label}{i.detail && <span className="text-slate-500"> — {i.detail}</span>}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3">{d.closure.ready ? <Badge tone="success">Ready to close</Badge> : <Badge tone="warning">Not ready</Badge>}</div>
          </Card>
        )}
      </div>
      {d.tasks.length > 0 || can('project.manage') ? (
        <Card title="Project tasks" bodyClass="p-0" actions={can('project.manage') && <Button size="sm" onClick={() => openAction({ title: 'New project task', path: `/api/projects/${r.id}/tasks`, success: 'Task added', initial: { priority: 'medium' }, fields: [{ name: 'title', label: 'Title', required: true }, { name: 'ownerId', label: 'Owner', type: 'user', required: true }, { name: 'milestoneId', label: 'Milestone', type: 'select', options: d.milestones.map((m: any) => [m.id, m.name]) }, { name: 'priority', label: 'Priority', type: 'select', options: PRIORITY }, { name: 'plannedStart', label: 'Start', type: 'date' }, { name: 'dueDate', label: 'Due', type: 'date' }, { name: 'completionCriteria', label: 'Completion criteria', type: 'textarea', required: true }] })}>Add task</Button>}>
          <DataTable rows={d.tasks} empty="No project tasks" columns={[
            { key: 'title', label: 'Task' }, { key: 'status', label: 'Status', render: (t) => <StatusBadge value={t.status} /> }, { key: 'dueDate', label: 'Due', render: (t) => fmtDate(t.dueDate) },
            { key: 'completionCriteria', label: 'Done when' },
            { key: 'act', label: '', render: (t) => can('project.manage') && !['done', 'cancelled'].includes(t.status) ? <Button size="sm" onClick={() => openAction({ title: `Update task`, method: 'patch', path: `/api/project-tasks/${t.id}`, extra: { version: t.version }, initial: t, success: 'Task updated', fields: [{ name: 'status', label: 'Status', type: 'select', options: [['open', 'Open'], ['in_progress', 'In progress'], ['blocked', 'Blocked'], ['done', 'Done'], ['cancelled', 'Cancelled']] }, { name: 'dueDate', label: 'Due', type: 'date' }, { name: 'delayReason', label: 'Delay reason', type: 'textarea' }] })}>Update</Button> : null },
          ]} />
        </Card>
      ) : null}
      {fin.data && (
        <Card title="Collections" bodyClass="p-0">
          <div className="grid grid-cols-2 gap-3 p-4 md:grid-cols-4">
            {[['Billed by schedule', fin.data.totals.due], ['Collected (verified)', fin.data.totals.collected], ['Outstanding', fin.data.totals.outstanding], ['Awaiting verification', fin.data.totals.pendingVerification]].map(([l, v]) => (
              <div key={l as string}><div className="text-xs text-slate-500">{l}</div><div className="text-lg font-semibold tabular-nums">{formatINR(v as number)}</div></div>
            ))}
          </div>
          <DataTable rows={fin.data.schedules} columns={[
            { key: 'name', label: 'Milestone', render: (m) => <Link className="text-brand-700 hover:underline" to={`/r/payment_schedule/${m.id}`}>{m.name}</Link> }, { key: 'percentageBps', label: 'Share', align: 'right', render: (m) => formatBps(m.percentageBps) },
            { key: 'amountDue', label: 'Due', align: 'right', render: (m) => formatINR(m.amountDue) }, { key: 'amountReceived', label: 'Received', align: 'right', render: (m) => formatINR(m.amountReceived) },
            { key: 'dueDate', label: 'Due date', render: (m) => fmtDate(m.dueDate) }, { key: 'status', label: 'Status', render: (m) => <StatusBadge machine="payment_schedule" value={m.status} /> },
          ]} />
        </Card>
      )}
      <HandoverCard projectId={r.id} status={r.status} openAction={openAction} />
      {me?.user.kind === 'internal' && <ProjectCommissionCard projectId={r.id} openAction={openAction} />}
    </div>
  );
}

function HandoverCard({ projectId, status, openAction }: { projectId: string; status: string; openAction: PanelProps['openAction'] }) {
  const { can, me } = useAuth();
  const q = useQuery({ queryKey: ['handover', projectId], queryFn: () => api.get<any>(`/api/projects/${projectId}/handover`) });
  const qc = useQueryClient();
  const toast = useToast();
  if (!q.data) return null;
  const h = q.data.handover;
  if (!h && !['handover_pending', 'completed', 'closed'].includes(status)) return null;
  const toggle = async (key: string, done: boolean) => {
    try { await api.put(`/api/projects/${projectId}/handover`, { checklist: h.checklist.map((c: any) => (c.key === key ? { ...c, done } : c)), version: h.version }); await qc.invalidateQueries(); } catch (e: any) { toast('error', e.message); }
  };
  const canManage = can('handover.manage');
  return (
    <Card title="Handover" actions={h && !h.customerAccepted && (canManage || me?.user.kind === 'customer') && <Button size="sm" variant="primary" onClick={() => openAction({ title: 'Record customer acceptance', path: `/api/projects/${projectId}/handover/accept`, extra: { version: h.version }, intro: 'Upload the signed acceptance in Documents (category “Signed customer acceptance”) before recording it.', fields: [{ name: 'customerAcceptedBy', label: 'Accepted by (customer name & designation)', required: true }], success: 'Customer acceptance recorded' })}>Record acceptance</Button>}>
      {!h ? <EmptyState title="Handover record is created when the project reaches handover" /> : (
        <div className="space-y-2">
          {(h.checklist ?? []).map((c: any) => (
            <label key={c.key} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={c.done} disabled={!canManage || h.customerAccepted} onChange={(e) => toggle(c.key, e.target.checked)} /> {c.label}
            </label>
          ))}
          <div className="pt-2 text-sm">{h.customerAccepted ? <Badge tone="success">Accepted by {h.customerAcceptedBy} on {fmtDateTime(h.customerAcceptedAt)}</Badge> : <Badge tone="warning">Customer acceptance pending</Badge>}</div>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Work order: assignment, field execution (offline-capable), evidence, review
// ---------------------------------------------------------------------------
export function WorkOrderActions(p: PanelProps) {
  const { can, me } = useAuth();
  const r = p.data.record;
  const det = useQuery({ queryKey: ['wo', r.id], queryFn: () => api.get<any>(`/api/work-orders/${r.id}/detail`) });
  const mine = det.data?.assignments?.find((a: any) => a.userId === me?.user.id && a.active);
  const partnerAdmin = me?.user.kind === 'partner' && me.user.partnerRole === 'admin';
  return (
    <>
      {(can('workorder.manage') || partnerAdmin) && ['not_started', 'assigned', 'rework_required', 'blocked'].includes(r.status) && <Button onClick={() => p.openAction({ title: 'Assign technicians', path: `/api/work-orders/${r.id}/assign`, extra: { version: r.version }, success: 'Technicians assigned', fields: [{ name: 'technicianIds', label: 'Technicians', type: 'users', required: true, partnerId: me?.user.kind === 'internal' ? r.partnerId ?? undefined : undefined }, { name: 'teamName', label: 'Team name' }] })}>Assign</Button>}
      {mine && !mine.acceptedAt && <Button variant="primary" onClick={() => p.openAction({ title: 'Accept assignment', path: `/api/work-orders/${r.id}/accept`, fields: [], submitLabel: 'Accept', success: 'Assignment accepted' })}>Accept assignment</Button>}
      {det.data?.canExecute && ['in_progress', 'rework_required'].includes(r.status) && <Button variant="primary" onClick={() => p.openAction({ title: 'Submit for review', path: `/api/work-orders/${r.id}/submit`, extra: { version: r.version }, fields: [], intro: 'Submission is refused until every mandatory safety item is checked and every required photo is uploaded.', submitLabel: 'Submit', success: 'Submitted for AIEC review' })}>Submit for review</Button>}
    </>
  );
}

export function WorkOrderPanel({ data, openAction }: PanelProps) {
  const r = data.record;
  const { can } = useAuth();
  const online = useOnline();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['wo', r.id], queryFn: () => api.get<any>(`/api/work-orders/${r.id}/detail`) });
  const [state, setState] = useState<Record<string, { done: boolean; note?: string | null }> | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [evKey, setEvKey] = useState('');
  const [decisions, setDecisions] = useState<Record<string, 'accepted' | 'rejected'>>({});
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data;
  const w = d.workOrder;
  const st = state ?? (w.checklistState ?? {});
  const progress = pct ?? w.progressPct ?? 0;
  const exec = d.canExecute && ['in_progress', 'rework_required'].includes(w.status);
  // The safety checklist must be completed *before* Start Work (the server refuses to start
  // otherwise), so it is editable from assignment onwards — same statuses the server accepts.
  const canChecklist = d.canExecute && ['assigned', 'in_progress', 'blocked', 'rework_required'].includes(w.status);
  const save = async () => {
    setBusy(true);
    try {
      if (!online) { await saveWorkOrderOffline(w.id, w.version, { checklistState: st, progressPct: progress }); toast('info', 'Saved on this device; it will sync from Field Sync when online.'); }
      else { await api.put(`/api/work-orders/${w.id}/progress`, { checklistState: st, progressPct: progress, version: w.version }); await qc.invalidateQueries(); toast('success', 'Progress saved'); setState(null); setPct(null); }
    } catch (e: any) { toast('error', e.message); } finally { setBusy(false); }
  };
  const upload = async (file: File) => {
    setBusy(true);
    const pos = await new Promise<GeolocationPosition | null>((res) => (navigator.geolocation ? navigator.geolocation.getCurrentPosition(res, () => res(null), { timeout: 4000 }) : res(null)));
    try {
      await api.upload(`/api/work-orders/${w.id}/evidence`, file, { evidenceKey: evKey, capturedAt: new Date().toISOString(), latitude: pos?.coords.latitude.toFixed(6), longitude: pos?.coords.longitude.toFixed(6) });
      await qc.invalidateQueries(); toast('success', 'Evidence uploaded');
    } catch (e: any) { toast('error', e.message); } finally { setBusy(false); }
  };
  const evidenceFor = (key: string) => d.evidence.filter((e: any) => e.evidenceKey === key);
  return (
    <div className="space-y-4">
      {!online && <Notice tone="warning">Offline: checklist progress is saved on this device and synced later. Photos need a connection.</Notice>}
      {d.missingSafety?.length > 0 && canChecklist && <Notice tone="warning">{w.status === 'assigned' ? 'Before you can start work, tick and save the mandatory safety items: ' : 'Mandatory safety items outstanding: '}{d.missingSafety.map(tr).join(', ')}</Notice>}
      {w.reviewComment && <Notice tone={w.status === 'rework_required' ? 'warning' : 'info'}><span className="font-medium">{tr('Reviewer')}: </span>{w.reviewComment}</Notice>}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Safety checklist" actions={canChecklist && <Button size="sm" variant="primary" loading={busy} onClick={save}>{online ? 'Save progress' : 'Save on device'}</Button>}>
          {!(w.safetyChecklist ?? []).length ? <EmptyState title="No safety checklist" /> : (
            <ul className="space-y-2">
              {w.safetyChecklist.map((c: any) => (
                <li key={c.key}>
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5" disabled={!canChecklist} checked={!!st[c.key]?.done} onChange={(e) => setState({ ...st, [c.key]: { ...st[c.key], done: e.target.checked } })} />
                    <span>{tr(c.label)}{c.mandatory && <span className="text-red-700"> *</span>}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4">
            <label className="label" htmlFor="pct">{tf('Progress: {n}%', { n: progress })}</label>
            <input id="pct" type="range" min={0} max={100} step={5} value={progress} disabled={!canChecklist} onChange={(e) => setPct(Number(e.target.value))} className="w-full accent-brand-700" />
          </div>
        </Card>
        <Card title="Required photo evidence" actions={exec && online && (
          <div className="flex items-center gap-2">
            <select className="input w-auto" value={evKey} onChange={(e) => setEvKey(e.target.value)} aria-label="Evidence item"><option value="">Evidence item…</option>{(w.requiredEvidence ?? []).map((e: any) => <option key={e.key} value={e.key}>{tr(e.label)}</option>)}</select>
            <label className={cx('inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium', (!evKey || busy) && 'pointer-events-none opacity-50')}>
              <Camera className="h-4 w-4" /> Capture<input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f); }} />
            </label>
          </div>
        )}>
          <ul className="space-y-2">
            {(w.requiredEvidence ?? []).map((req: any) => {
              const ev = evidenceFor(req.key);
              return (
                <li key={req.key} className="rounded-md border border-slate-200 p-2">
                  <div className="flex items-center justify-between gap-2 text-sm"><span>{req.label}{req.mandatory && <span className="text-red-700"> *</span>}</span>{ev.length ? <Badge tone="success">{ev.length} photo{ev.length > 1 ? 's' : ''}</Badge> : <Badge tone="warning">Missing</Badge>}</div>
                  {ev.map((e: any) => (
                    <div key={e.id} className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <button type="button" className="text-brand-700 hover:underline" onClick={() => openDocument(e.documentId)}>{e.name ?? 'Photo'}</button>
                      <span>{fmtDateTime(e.capturedAt)}</span><StatusBadge value={e.status} />
                      {w.status === 'submitted_for_review' && can('workorder.review') && (
                        <select className="input w-auto py-0.5 text-xs" value={decisions[e.id] ?? ''} onChange={(ev2) => setDecisions({ ...decisions, [e.id]: ev2.target.value as any })} aria-label="Evidence decision"><option value="">Decide…</option><option value="accepted">Accept</option><option value="rejected">Reject</option></select>
                      )}
                      {e.reviewerComment && <span className="italic">“{e.reviewerComment}”</span>}
                    </div>
                  ))}
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
      {w.status === 'submitted_for_review' && can('workorder.review') && (
        <Card title="AIEC review">
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => openAction({ title: 'Approve work order', path: `/api/work-orders/${w.id}/review`, extra: { decision: 'approve', version: w.version, evidenceDecisions: decisions }, fields: [{ name: 'comment', label: 'Review comment', type: 'textarea', required: true }], success: 'Work order approved' })}>Approve</Button>
            <Button variant="danger" onClick={() => openAction({ title: 'Return for rework', path: `/api/work-orders/${w.id}/review`, extra: { decision: 'rework', version: w.version, evidenceDecisions: decisions }, danger: true, fields: [{ name: 'comment', label: 'What must be corrected', type: 'textarea', required: true }], success: 'Returned for rework' })}>Return for rework</Button>
          </div>
          <p className="mt-2 text-xs text-slate-500">Reused photos (same file hash as other evidence) are flagged automatically on upload.</p>
        </Card>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Assigned team" bodyClass="p-0"><DataTable rows={d.assignments} empty="Not assigned" columns={[{ key: 'userId', label: 'Technician', render: (a) => a.name ?? <FieldValue field="userId" value={a.userId} refs={data.refs} /> }, { key: 'acceptedAt', label: 'Accepted', render: (a) => a.acceptedAt ? fmtDateTime(a.acceptedAt) : <Badge tone="warning">Pending</Badge> }, { key: 'active', label: 'Active', render: (a) => (a.active ? 'Yes' : 'No') }]} /></Card>
        <Card title="Materials" bodyClass="p-0"><DataTable rows={d.materials} empty="No materials linked" columns={[{ key: 'item', label: 'Item' }, { key: 'qty', label: 'Qty', render: (m) => `${Number(m.qty)} ${m.unit}` }, { key: 'status', label: 'Status', render: (m) => <StatusBadge value={m.status} /> }]} /></Card>
      </div>
      <KeyValues items={[{ label: 'Completion criteria', value: w.completionCriteria, wide: true }, { label: 'Instructions', value: w.description, wide: true }]} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Inspection & defects
// ---------------------------------------------------------------------------
export function InspectionActions(p: PanelProps) {
  const { can } = useAuth();
  const r = p.data.record;
  return <>{r.status === 'failed' && can('inspection.schedule') && <Button onClick={() => p.openAction({ title: 'Schedule re-inspection', path: `/api/inspections/${r.id}/reinspect`, success: 'Re-inspection scheduled', fields: [{ name: 'inspectorId', label: 'Inspector', type: 'user', role: 'qa_inspector', required: true }, { name: 'scheduledAt', label: 'When', type: 'datetime', required: true }] })}>Schedule re-inspection</Button>}</>;
}

export function InspectionPanel({ data, openAction }: PanelProps) {
  const r = data.record;
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['insp', r.id], queryFn: () => api.get<any>(`/api/inspections/${r.id}/detail`) });
  const [res, setRes] = useState<Record<string, { result: string | null; comment: string; severity: string }> | null>(null);
  const [busy, setBusy] = useState(false);
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data;
  const editable = d.canRecord && d.inspection.status === 'in_progress';
  const cur = res ?? Object.fromEntries(d.items.map((i: any) => [i.key, { result: i.result, comment: i.comment ?? '', severity: i.severity ?? '' }]));
  const set = (k: string, patch: any) => setRes({ ...cur, [k]: { ...cur[k], ...patch } });
  const save = async () => {
    setBusy(true);
    try { await api.put(`/api/inspections/${r.id}/results`, { items: d.items.map((i: any) => ({ key: i.key, result: cur[i.key].result, comment: cur[i.key].comment || null, severity: cur[i.key].result === 'fail' ? cur[i.key].severity || 'major' : null })), version: d.inspection.version }); await qc.invalidateQueries(); setRes(null); toast('success', 'Results saved'); } catch (e: any) { toast('error', e.message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      {!d.canRecord && d.inspection.status === 'in_progress' && <Notice>Only the assigned inspector records results.</Notice>}
      <Card title="Checklist" bodyClass="p-0" actions={editable && <><Button size="sm" loading={busy} onClick={save}>Save results</Button><Button size="sm" variant="primary" onClick={() => openAction({ title: 'Complete inspection', path: `/api/inspections/${r.id}/complete`, extra: { version: d.inspection.version }, intro: 'Every mandatory item needs a result. Any failed item fails the inspection and opens a defect automatically.', fields: [{ name: 'summary', label: 'Summary', type: 'textarea', required: true }], success: 'Inspection completed' })}>Complete</Button></>}>
        <DataTable rows={d.items} columns={[
          { key: 'label', label: 'Item', render: (i) => <div>{i.label}{i.mandatory && <span className="text-red-700"> *</span>}{i.guidance && <div className="text-xs text-slate-500">{i.guidance}</div>}</div> },
          { key: 'result', label: 'Result', render: (i) => editable ? (
            <div className="flex gap-1" role="radiogroup" aria-label={`Result for ${i.label}`}>
              {(['pass', 'fail', 'na'] as const).map((v) => <button key={v} type="button" role="radio" aria-checked={cur[i.key].result === v} onClick={() => set(i.key, { result: v })} className={cx('rounded border px-2 py-0.5 text-xs', cur[i.key].result === v ? (v === 'pass' ? 'border-emerald-600 bg-emerald-50 text-emerald-800' : v === 'fail' ? 'border-red-600 bg-red-50 text-red-800' : 'border-slate-500 bg-slate-100') : 'border-slate-300')}>{v === 'na' ? 'N/A' : humanize(v)}</button>)}
            </div>
          ) : i.result ? <Badge tone={i.result === 'pass' ? 'success' : i.result === 'fail' ? 'danger' : 'neutral'}>{i.result === 'na' ? 'N/A' : humanize(i.result)}</Badge> : <span className="text-slate-400">—</span> },
          { key: 'severity', label: 'Severity', render: (i) => editable && cur[i.key].result === 'fail' ? <select className="input w-auto" value={cur[i.key].severity} onChange={(e) => set(i.key, { severity: e.target.value })}><option value="">Major</option><option value="minor">Minor</option><option value="major">Major</option><option value="critical">Critical</option></select> : i.severity ? <StatusBadge value={i.severity} /> : '' },
          { key: 'comment', label: 'Comment', render: (i) => editable ? <input className="input" value={cur[i.key].comment} onChange={(e) => set(i.key, { comment: e.target.value })} aria-label="Comment" /> : i.comment ?? '' },
        ]} />
      </Card>
      {d.defects.length > 0 && <Card title="Defects raised" bodyClass="p-0"><DataTable rows={d.defects} columns={[{ key: 'number', label: 'Defect', render: (x) => <Link className="text-brand-700 hover:underline" to={`/r/defect/${x.id}`}>{x.number} · {x.title}</Link> }, { key: 'severity', label: 'Severity', render: (x) => <StatusBadge value={x.severity} /> }, { key: 'status', label: 'Status', render: (x) => <StatusBadge machine="defect" value={x.status} /> }]} /></Card>}
    </div>
  );
}

export function DefectActions(p: PanelProps) {
  const { can } = useAuth();
  const r = p.data.record;
  return <>{can('defect.manage') && ['open', 'assigned', 'rejected'].includes(r.status) && <Button onClick={() => p.openAction({ title: 'Assign defect', path: `/api/defects/${r.id}/assign`, extra: { version: r.version }, initial: r, success: 'Defect assigned', fields: [{ name: 'ownerId', label: 'Owner', type: 'user', required: true }, { name: 'targetDate', label: 'Target date', type: 'date', required: true }] })}>Assign</Button>}</>;
}

export function DefectPanel({ data, openAction }: PanelProps) {
  const r = data.record;
  const { can, me } = useAuth();
  const q = useQuery({ queryKey: ['defect-actions', r.id], queryFn: () => api.get<{ rows: any[] }>(`/api/defects/${r.id}/actions`) });
  const canAct = can('defect.manage') || me?.user.kind === 'partner';
  return (
    <Card title="Corrective actions" bodyClass="p-0" actions={canAct && !['verified', 'closed'].includes(r.status) && <Button size="sm" onClick={() => openAction({ title: 'Add corrective action', path: `/api/defects/${r.id}/actions`, success: 'Corrective action added', fields: [{ name: 'action', label: 'Action', type: 'textarea', required: true }, { name: 'ownerId', label: 'Owner', type: 'user' }, { name: 'targetDate', label: 'Target date', type: 'date' }] })}>Add action</Button>}>
      {q.isLoading ? <Spinner /> : q.error ? <div className="p-3"><ErrorBox error={q.error} /></div> : (
        <DataTable rows={q.data!.rows} empty="No corrective actions yet. A defect cannot be resubmitted for re-inspection without one." columns={[
          { key: 'action', label: 'Action' }, { key: 'targetDate', label: 'Target', render: (a) => fmtDate(a.targetDate) }, { key: 'status', label: 'Status', render: (a) => <StatusBadge value={a.status} /> },
          { key: 'completionNote', label: 'Completion note', render: (a) => a.completionNote ?? '' },
          { key: 'act', label: '', render: (a) => canAct && a.status !== 'completed' ? <Button size="sm" onClick={() => openAction({ title: 'Complete corrective action', path: `/api/corrective-actions/${a.id}/complete`, fields: [{ name: 'note', label: 'What was done', type: 'textarea', required: true }], success: 'Corrective action completed' })}>Complete</Button> : null },
        ]} />
      )}
    </Card>
  );
}

