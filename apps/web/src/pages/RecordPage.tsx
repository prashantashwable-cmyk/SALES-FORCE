import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, FileUp, Paperclip } from 'lucide-react';
import { api, openDocument } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useMeta, humanize, picklistLabel } from '../lib/meta';
import { fmtDateTime, fmtRelative } from '../lib/format';
import { FieldValue, fieldLabel, isHiddenField } from '../lib/fields';
import { OBJECT_UI } from '../lib/objects';
import { useActionDialog, type ActionSpec, type FieldDef } from '../components/form';
import { Badge, Button, Card, DataTable, EmptyState, ErrorBox, KeyValues, PageHeader, Spinner, StatusBadge, Tabs, useToast } from '../components/ui';
import { PANELS, HEADER_ACTIONS, TRANSITION_OVERRIDES } from '../panels';
import { tr, tf } from '../i18n';

export interface RecordData {
  object: string; label: string; title: string; record: any; refs: Record<string, Record<string, string>>;
  transitions: { action: string; label: string; requires: ('reason' | 'comment')[]; intent: 'primary' | 'danger' | 'default'; to: string }[];
  related: { key: string; label: string; object: string; fk: string; objectLabel: string }[];
  editable: boolean;
}

export interface PanelProps { data: RecordData; openAction: (spec: ActionSpec, done?: (r: any) => void) => void; navigate: (to: string) => void }

const DETAIL_SKIP = new Set(['createdBy', 'updatedBy', 'createdAt', 'updatedAt', 'report', 'specs', 'checklistState', 'safetyChecklist', 'requiredEvidence', 'requiredMaterials', 'calcSnapshot', 'levels', 'reasons', 'paymentMilestones', 'complianceReview', 'authorizedRepresentatives', 'milestoneRates', 'paymentSchedule', 'checklist', 'meta']);

export function useRecord(object: string, id: string) {
  return useQuery({ queryKey: ['record', object, id], queryFn: () => api.get<RecordData>(`/api/records/${object}/${id}`) });
}

export function RecordPage() {
  const { object = '', id = '' } = useParams();
  const q = useRecord(object, id);
  const meta = useMeta();
  const { me } = useAuth();
  const dialog = useActionDialog();
  const [tab, setTab] = useState('overview');
  const nav = useNavigate();
  useEffect(() => setTab('overview'), [object, id]);
  const def = meta.data?.objects.find((o) => o.key === object);

  if (q.isLoading) return <Spinner />;
  if (q.error) return <div className="mx-auto max-w-3xl"><ErrorBox error={q.error} /><Link to={`/o/${object}`} className="mt-3 inline-block text-sm text-brand-700">Back to {def?.plural ?? 'list'}</Link></div>;
  const data = q.data!;
  const r = data.record;
  const Panel = PANELS[object];
  const status = def?.statusField ? r[def.statusField] : null;
  const internal = me?.user.kind === 'internal';

  const transitionSpec = (t: RecordData['transitions'][number]): ActionSpec => {
    const fields: FieldDef[] = [];
    if (t.requires.includes('reason')) fields.push(object === 'lead' && t.action === 'mark_lost' ? { name: 'reason', label: 'Reason', type: 'picklist', list: 'lost_reason', required: true } : { name: 'reason', label: 'Reason', type: 'textarea', required: true });
    if (t.requires.includes('comment')) fields.push({ name: 'comment', label: 'Comment', type: 'textarea', required: true });
    if (!fields.length) fields.push({ name: 'comment', label: 'Comment (optional)', type: 'textarea' });
    return { title: `${tr(t.label)}: ${data.title}`, path: `/api/records/${object}/${id}/transition`, fields, extra: { action: t.action, version: r.version }, submitLabel: tr(t.label), danger: t.intent === 'danger', success: `${t.label} — done` };
  };

  const tabs = [
    { key: 'overview', label: 'Overview' },
    ...(Panel ? [{ key: 'work', label: Panel.label }] : []),
    ...data.related.map((rl) => ({ key: `rel:${rl.key}`, label: rl.label })),
    { key: 'activity', label: 'Activity' },
    { key: 'documents', label: 'Documents' },
    ...(internal ? [{ key: 'tasks', label: 'Tasks & approvals' }, { key: 'history', label: 'History' }] : []),
  ];
  const overrides = TRANSITION_OVERRIDES[object] ?? {};
  const panelProps: PanelProps = { data, openAction: dialog.open, navigate: nav };

  return (
    <div className="mx-auto max-w-7xl">
      <Link to={`/o/${object}`} className="mb-2 inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900"><ChevronLeft className="h-4 w-4" />{tr(def?.plural ?? 'Back')}</Link>
      <PageHeader title={data.title} subtitle={<span className="flex flex-wrap items-center gap-2">{tr(data.label)}{status && <StatusBadge machine={def?.machine} value={status} />}{r.health && <StatusBadge value={r.health} />}{r.updatedAt && <span className="text-xs text-slate-500">{tr('Updated')} {fmtRelative(r.updatedAt)}</span>}</span>}
        actions={<>
          {HEADER_ACTIONS[object] && (() => { const HA = HEADER_ACTIONS[object]; return <HA {...panelProps} />; })()}
          {data.transitions.map((t) => {
            const ov = overrides[t.action];
            if (ov === null) return null;
            return <Button key={t.action} variant={t.intent === 'primary' ? 'primary' : t.intent === 'danger' ? 'danger' : 'default'} onClick={() => (ov ? ov(panelProps) : dialog.open(transitionSpec(t)))}>{t.label}</Button>;
          })}
        </>} />
      <Tabs tabs={tabs} active={tab} onChange={setTab} />
      <div className="mt-4">
        {tab === 'overview' && <Overview data={data} machine={def?.machine} />}
        {tab === 'work' && Panel && <Panel.Component {...panelProps} />}
        {tab.startsWith('rel:') && <RelatedList object={object} id={id} rel={data.related.find((x) => `rel:${x.key}` === tab)!} />}
        {tab === 'activity' && <ActivityTab object={object} id={id} />}
        {tab === 'documents' && <DocumentsTab object={object} id={id} />}
        {tab === 'tasks' && <TasksTab object={object} id={id} />}
        {tab === 'history' && <HistoryTab object={object} id={id} />}
      </div>
      {dialog.element}
    </div>
  );
}

function Overview({ data, machine }: { data: RecordData; machine?: string | null }) {
  const r = data.record;
  const keys = Object.keys(r).filter((k) => !isHiddenField(k) && !DETAIL_SKIP.has(k) && !(r[k] !== null && typeof r[k] === 'object' && !Array.isArray(r[k])));
  const long = keys.filter((k) => typeof r[k] === 'string' && r[k].length > 120);
  const short = keys.filter((k) => !long.includes(k));
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Card title="Details" className="lg:col-span-2">
        <KeyValues items={[...short.map((k) => ({ label: fieldLabel(k), value: <FieldValue field={k} value={r[k]} refs={data.refs} machine={machine} /> })), ...long.map((k) => ({ label: fieldLabel(k), value: <FieldValue field={k} value={r[k]} refs={data.refs} />, wide: true }))]} />
      </Card>
      <Card title="Record">
        <KeyValues cols={2} items={[
          { label: 'Created', value: fmtDateTime(r.createdAt) },
          { label: 'Created by', value: <FieldValue field="createdBy" value={r.createdBy} refs={data.refs} /> },
          { label: 'Last updated', value: fmtDateTime(r.updatedAt) },
          { label: 'Updated by', value: <FieldValue field="updatedBy" value={r.updatedBy} refs={data.refs} /> },
          { label: 'Version', value: r.version },
          { label: 'Editable by you', value: <Badge tone={data.editable ? 'success' : 'neutral'}>{tr(data.editable ? 'Yes' : 'Read only')}</Badge> },
        ]} />
      </Card>
    </div>
  );
}

function RelatedList({ object, id, rel }: { object: string; id: string; rel: RecordData['related'][number] }) {
  const meta = useMeta();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['related', object, id, rel.key], queryFn: () => api.get<{ rows: any[]; total: number; refs: any }>(`/api/records/${object}/${id}/related/${rel.key}`, { pageSize: 100 }) });
  const cols = (OBJECT_UI[rel.object]?.columns ?? ['_title']).filter((c) => c !== rel.fk);
  const machine = meta.data?.objects.find((o) => o.key === rel.object)?.machine;
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  return (
    <Card title={`${tr(rel.label)} (${q.data!.total})`} bodyClass="p-0">
      <DataTable rows={q.data!.rows} empty={tf('No {what} yet', { what: tr(rel.label).toLowerCase() })} onRowClick={(row) => nav(`/r/${rel.object}/${row.id}`)}
        columns={cols.map((c) => ({ key: c, label: c === '_title' ? tr('Name') : fieldLabel(c), render: (row: any) => c === '_title' ? row._title : <FieldValue field={c} value={row[c]} refs={q.data!.refs} machine={machine} /> }))} />
    </Card>
  );
}

function ActivityTab({ object, id }: { object: string; id: string }) {
  const { can, me } = useAuth();
  const meta = useMeta();
  const dialog = useActionDialog();
  const tl = useQuery({ queryKey: ['timeline', object, id], queryFn: () => api.get<{ rows: any[]; refs: any }>(`/api/records/${object}/${id}/timeline`) });
  const notes = useQuery({ queryKey: ['notes', object, id], queryFn: () => api.get<{ rows: any[]; refs: any }>(`/api/records/${object}/${id}/notes`) });
  const internal = me?.user.kind === 'internal';
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card title="Timeline" actions={can('activity.create') && (
        <Button size="sm" onClick={() => dialog.open({
          title: 'Log activity', path: `/api/records/${object}/${id}/activities`, success: 'Activity logged', initial: { type: 'call' }, fields: [
            { name: 'type', label: 'Type', type: 'picklist', list: 'activity_type', required: true }, { name: 'subject', label: 'Subject', required: true },
            { name: 'outcome', label: 'Outcome' }, { name: 'occurredAt', label: 'When', type: 'datetime' }, { name: 'body', label: 'Details', type: 'textarea' },
            ...(object === 'lead' ? [{ name: 'nextAction', label: 'Next action' }, { name: 'nextFollowUpAt', label: 'Next follow-up', type: 'datetime' as const }] : []),
          ],
        })}>Log activity</Button>
      )}>
        {tl.isLoading ? <Spinner /> : tl.error ? <ErrorBox error={tl.error} /> : !tl.data!.rows.length ? <EmptyState title="No activity recorded yet" /> : (
          <ol className="space-y-3">
            {tl.data!.rows.map((a) => (
              <li key={a.id} className="border-l-2 border-slate-200 pl-3">
                <div className="flex flex-wrap items-center gap-2 text-sm"><Badge>{picklistLabel(meta.data, 'activity_type', a.type) || humanize(a.type)}</Badge><span className="font-medium">{a.subject}</span></div>
                {a.body && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{a.body}</p>}
                {a.outcome && <p className="mt-1 text-sm text-slate-600">Outcome: {a.outcome}</p>}
                <div className="mt-1 text-xs text-slate-500">{fmtDateTime(a.occurredAt)} · <FieldValue field="userId" value={a.userId} refs={tl.data!.refs} /></div>
              </li>
            ))}
          </ol>
        )}
      </Card>
      <Card title="Notes" actions={<Button size="sm" onClick={() => dialog.open({
        title: 'Add note', path: `/api/records/${object}/${id}/notes`, success: 'Note added', initial: { visibility: 'internal' }, fields: [
          { name: 'body', label: 'Note', type: 'textarea', required: true },
          ...(internal ? [{ name: 'visibility', label: 'Visible to', type: 'select' as const, options: [['internal', 'AIEC staff only'], ['partner', 'AIEC staff and assigned partner'], ['customer', 'AIEC staff and customer']] as [string, string][] }] : []),
        ],
      })}>Add note</Button>}>
        {notes.isLoading ? <Spinner /> : notes.error ? <ErrorBox error={notes.error} /> : !notes.data!.rows.length ? <EmptyState title="No notes yet" /> : (
          <ul className="space-y-3">
            {notes.data!.rows.map((n) => (
              <li key={n.id} className="rounded-md bg-slate-50 p-3">
                <p className="whitespace-pre-wrap text-sm">{n.body}</p>
                <div className="mt-1 flex items-center gap-2 text-xs text-slate-500"><FieldValue field="createdBy" value={n.createdBy} refs={notes.data!.refs} /> · {fmtDateTime(n.createdAt)} {internal && <Badge>{humanize(n.visibility)}</Badge>}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {dialog.element}
    </div>
  );
}

export function UploadButton({ object, id, category, label = 'Upload document', extra, onDone }: { object: string; id: string; category?: string; label?: string; extra?: Record<string, string>; onDone?: (doc: any) => void }) {
  const meta = useMeta();
  const qc = useQueryClient();
  const toast = useToast();
  const [cat, setCat] = useState(category ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const upload = async (file: File) => {
    setBusy(true); setErr(null);
    try {
      const doc = await api.upload(`/api/records/${object}/${id}/documents`, file, { category: cat || 'other', capturedAt: new Date().toISOString(), ...extra });
      await qc.invalidateQueries();
      toast('success', `Uploaded ${file.name}`);
      onDone?.(doc);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {!category && (
          <select className="input w-auto" value={cat} onChange={(e) => setCat(e.target.value)} aria-label={tr('Document category')}>
            <option value="">Category…</option>
            {(meta.data?.picklists.document_category ?? []).map((p) => <option key={p.value} value={p.value}>{tr(p.label)}</option>)}
          </select>
        )}
        <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50 ${busy || (!category && !cat) ? 'pointer-events-none opacity-50' : ''}`}>
          <FileUp className="h-4 w-4" /> {tr(busy ? 'Uploading…' : label)}
          <input type="file" className="sr-only" disabled={busy || (!category && !cat)} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f); }} />
        </label>
      </div>
      <ErrorBox error={err} />
    </div>
  );
}

function DocumentsTab({ object, id }: { object: string; id: string }) {
  const { can, me } = useAuth();
  const meta = useMeta();
  const toast = useToast();
  const q = useQuery({ queryKey: ['documents', object, id], queryFn: () => api.get<{ rows: any[]; refs: any }>(`/api/records/${object}/${id}/documents`) });
  return (
    <Card title="Documents" actions={(can('document.upload') || me?.user.kind !== 'internal') && <UploadButton object={object} id={id} />}>
      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : (
        <DataTable rows={q.data!.rows} empty="No documents uploaded"
          columns={[
            { key: 'name', label: 'File', render: (d) => <button type="button" className="inline-flex items-center gap-1 text-brand-700 hover:underline" onClick={() => openDocument(d.id).catch((e) => toast('error', e.message))}><Paperclip className="h-3.5 w-3.5" />{d.name}</button> },
            { key: 'category', label: 'Category', render: (d) => picklistLabel(meta.data, 'document_category', d.category) },
            { key: 'versionNo', label: 'Version', render: (d) => `v${d.versionNo}${d.isLatest ? '' : ' (superseded)'}` },
            { key: 'reviewStatus', label: 'Review', render: (d) => <StatusBadge value={d.reviewStatus} /> },
            { key: 'expiresOn', label: 'Expires', render: (d) => <FieldValue field="expiresOn" value={d.expiresOn} /> },
            { key: 'uploadedAt', label: 'Uploaded', render: (d) => <>{fmtDateTime(d.uploadedAt)} · <FieldValue field="uploadedBy" value={d.uploadedBy} refs={q.data!.refs} /></> },
          ]} />
      )}
    </Card>
  );
}

function TasksTab({ object, id }: { object: string; id: string }) {
  const dialog = useActionDialog();
  const tasks = useQuery({ queryKey: ['rtasks', object, id], queryFn: () => api.get<{ rows: any[]; refs: any }>(`/api/records/${object}/${id}/tasks`) });
  const appr = useQuery({ queryKey: ['rappr', object, id], queryFn: () => api.get<{ rows: any[]; refs: any }>(`/api/records/${object}/${id}/approvals`) });
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card title="Tasks" bodyClass="p-0" actions={<Button size="sm" onClick={() => dialog.open({
        title: 'New task', path: '/api/tasks', success: 'Task created', extra: { recordType: object, recordId: id }, initial: { priority: 'medium' }, fields: [
          { name: 'title', label: 'Title', required: true }, { name: 'assigneeId', label: 'Assignee', type: 'user' }, { name: 'dueAt', label: 'Due', type: 'datetime' },
          { name: 'priority', label: 'Priority', type: 'select', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['urgent', 'Urgent']] },
          { name: 'completionCriteria', label: 'Done when', type: 'textarea' }, { name: 'description', label: 'Description', type: 'textarea' },
        ],
      })}>New task</Button>}>
        {tasks.isLoading ? <Spinner /> : tasks.error ? <ErrorBox error={tasks.error} /> : (
          <DataTable rows={tasks.data!.rows} empty="No tasks for this record" columns={[
            { key: 'title', label: 'Task', render: (t) => <Link className="text-brand-700 hover:underline" to={`/r/task/${t.id}`}>{t.title}</Link> },
            { key: 'status', label: 'Status', render: (t) => <StatusBadge machine="task" value={t.status} /> },
            { key: 'assigneeId', label: 'Owner', render: (t) => t.assigneeId ? <FieldValue field="assigneeId" value={t.assigneeId} refs={tasks.data!.refs} /> : humanize(t.assigneeRole) },
            { key: 'dueAt', label: 'Due', render: (t) => fmtDateTime(t.dueAt) },
          ]} />
        )}
      </Card>
      <Card title="Approvals" bodyClass="p-0">
        {appr.isLoading ? <Spinner /> : appr.error ? <ErrorBox error={appr.error} /> : (
          <DataTable rows={appr.data!.rows} empty="No approvals requested for this record" columns={[
            { key: 'title', label: 'Request', render: (a) => <Link className="text-brand-700 hover:underline" to={`/approvals/${a.id}`}>{a.number} · {a.title}</Link> },
            { key: 'status', label: 'Status', render: (a) => <StatusBadge machine="approval_request" value={a.status} /> },
            { key: 'requestedAt', label: 'Requested', render: (a) => fmtDateTime(a.requestedAt) },
          ]} />
        )}
      </Card>
      {dialog.element}
    </div>
  );
}

function HistoryTab({ object, id }: { object: string; id: string }) {
  const q = useQuery({ queryKey: ['audit', object, id], queryFn: () => api.get<{ rows: any[]; refs: any }>(`/api/records/${object}/${id}/audit`) });
  return (
    <Card title="Audit history (immutable)" bodyClass="p-0">
      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : (
        <DataTable rows={q.data!.rows} empty="No audit events" columns={[
          { key: 'createdAt', label: 'When', render: (a) => fmtDateTime(a.createdAt) },
          { key: 'userId', label: 'Who', render: (a) => <FieldValue field="userId" value={a.userId} refs={q.data!.refs} /> },
          { key: 'action', label: 'Action', render: (a) => <code className="text-xs">{a.action}</code> },
          { key: 'reason', label: 'Reason', render: (a) => a.reason ?? '' },
          { key: 'change', label: 'Change', render: (a) => <ChangeSummary before={a.before} after={a.after} /> },
        ]} />
      )}
    </Card>
  );
}

function ChangeSummary({ before, after }: { before: any; after: any }): ReactNode {
  if (!after && !before) return null;
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].slice(0, 8);
  return (
    <ul className="space-y-0.5 text-xs">
      {keys.map((k) => {
        const b = before?.[k]; const a = after?.[k];
        const s = (v: any) => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v).slice(0, 60) : String(v).slice(0, 60));
        return <li key={k}><span className="text-slate-500">{fieldLabel(k)}:</span> {before ? <><span className="line-through decoration-slate-400">{s(b)}</span> → </> : null}{s(a)}</li>;
      })}
    </ul>
  );
}
