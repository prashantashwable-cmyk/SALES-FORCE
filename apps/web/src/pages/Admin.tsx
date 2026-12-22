import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, RotateCcw, Save } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDateTime, fmtNumber, fmtRelative } from '../lib/format';
import { humanize, useMeta } from '../lib/meta';
import { useActionDialog } from '../components/form';
import { Badge, Button, Card, DataTable, EmptyState, ErrorBox, KeyValues, Modal, Notice, PageHeader, Spinner, StatusBadge, Tabs, cx, useToast } from '../components/ui';

const TABS = [
  { key: 'users', label: 'Users', perm: 'admin.users' }, { key: 'roles', label: 'Roles & permissions', perm: 'admin.roles' },
  { key: 'settings', label: 'Business settings', perm: 'admin.settings' }, { key: 'workflows', label: 'Automation & templates', perm: 'admin.workflows' },
  { key: 'audit', label: 'Audit log', perm: 'admin.audit' }, { key: 'system', label: 'System & integrations', perm: 'admin.system' },
] as const;

export function AdminPage() {
  const { section = 'users' } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const tabs = TABS.filter((t) => can(t.perm as any));
  if (!tabs.length) return <EmptyState title="You do not have administration access" />;
  const active = tabs.find((t) => t.key === section)?.key ?? tabs[0].key;
  return (
    <div>
      <PageHeader title="Administration" subtitle="Every change here is permission-checked on the server and recorded in the audit log with your name and reason." />
      <Tabs tabs={tabs.map((t) => ({ key: t.key, label: t.label }))} active={active} onChange={(k) => nav(`/admin/${k}`)} />
      <div className="mt-4">
        {active === 'users' && <UsersAdmin />}
        {active === 'roles' && <RolesAdmin />}
        {active === 'settings' && <SettingsAdmin />}
        {active === 'workflows' && <WorkflowsAdmin />}
        {active === 'audit' && <AuditAdmin />}
        {active === 'system' && <SystemAdmin />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
function UsersAdmin() {
  const [search, setSearch] = useState('');
  const q = useQuery({ queryKey: ['admin-users', search], queryFn: () => api.get<{ rows: any[] }>('/api/admin/users', { search: search || undefined }) });
  const meta = useMeta();
  const { open, element } = useActionDialog();
  const toast = useToast();
  const qc = useQueryClient();
  const internalRoles: [string, string][] = (meta.data?.roles ?? []).filter((r: any) => r.kind === 'internal').map((r: any) => [r.key, r.label]);
  const roleField = { name: 'roleKeys', label: 'Roles', type: 'select' as const, options: internalRoles, required: true };
  const unlock = async (u: any) => { try { await api.post(`/api/admin/users/${u.id}/unlock`, {}); await qc.invalidateQueries(); toast('success', 'Account unlocked'); } catch (e) { toast('error', errorMessage(e)); } };
  return (
    <Card bodyClass="p-0" title={<input className="input w-72" placeholder="Search name or email…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search users" />} actions={
      <Button variant="primary" onClick={() => open({ title: 'Add internal user', path: '/api/admin/users', transform: (b) => ({ ...b, roleKeys: [b.roleKeys] }), intro: 'Leave the password blank to have the user set one with “Forgot password” or OTP sign-in. Partner users are added from the partner record; customer users from the account.', success: 'User created', fields: [{ name: 'name', label: 'Name', required: true }, { name: 'email', label: 'Email', type: 'email', required: true }, { name: 'phone', label: 'Mobile', type: 'tel' }, { name: 'title', label: 'Job title' }, roleField, { name: 'managerId', label: 'Manager', type: 'user' }, { name: 'password', label: 'Initial password (optional)', type: 'password' }] })}>Add user</Button>}>
      {element}
      {q.isLoading ? <Spinner /> : q.error ? <div className="p-4"><ErrorBox error={q.error} /></div> : (
        <DataTable rows={q.data!.rows} columns={[
          { key: 'name', label: 'Name', render: (u) => <div><div className="font-medium">{u.name}</div><div className="text-xs text-slate-500">{u.email}</div></div> },
          { key: 'userType', label: 'Type', render: (u) => humanize(u.userType) },
          { key: 'roles', label: 'Roles', render: (u) => <div className="flex flex-wrap gap-1">{u.roles.map((r: any) => <Badge key={r.key}>{r.name}</Badge>)}{u.partner && <Badge tone="info">{u.partner.partner} ({u.partner.role})</Badge>}</div> },
          { key: 'status', label: 'Status', render: (u) => <span className="flex items-center gap-1"><StatusBadge value={u.status} />{u.locked && <Badge tone="danger"><Lock className="h-3 w-3" /> Locked</Badge>}</span> },
          { key: 'lastLoginAt', label: 'Last sign-in', render: (u) => (u.lastLoginAt ? fmtRelative(u.lastLoginAt) : 'Never') },
          { key: 'act', label: '', render: (u) => (
            <div className="flex justify-end gap-1">
              {u.locked && <Button size="sm" onClick={() => unlock(u)}>Unlock</Button>}
              <Button size="sm" onClick={() => open({ title: `Edit ${u.name}`, method: 'patch', path: `/api/admin/users/${u.id}`, extra: { version: u.version }, initial: { ...u, roleKeys: u.roles[0]?.key }, transform: (b) => (u.userType === 'internal' && b.roleKeys ? { ...b, roleKeys: [b.roleKeys] } : { ...b, roleKeys: undefined }), success: 'User updated', intro: 'Disabling a user ends their sessions immediately. Users are never deleted, so their history stays attributable.', fields: [{ name: 'name', label: 'Name' }, { name: 'phone', label: 'Mobile', type: 'tel' }, { name: 'title', label: 'Job title' }, ...(u.userType === 'internal' ? [roleField] : []), { name: 'status', label: 'Status', type: 'select', options: [['active', 'Active'], ['disabled', 'Disabled']] }] })}>Edit</Button>
            </div>
          ) },
        ]} />
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
function RolesAdmin() {
  const q = useQuery({ queryKey: ['admin-roles'], queryFn: () => api.get<any>('/api/admin/roles') });
  const [roleId, setRoleId] = useState<string>('');
  const [draft, setDraft] = useState<Set<string> | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const qc = useQueryClient();
  const { open, element } = useActionDialog();
  const modules = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const p of q.data?.permissions ?? []) m.set(p.module, [...(m.get(p.module) ?? []), p]);
    return [...m.entries()];
  }, [q.data]);
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const roles: any[] = q.data.roles;
  const role = roles.find((r) => r.id === roleId) ?? roles[0];
  const current: Set<string> = draft ?? new Set(role.permissions);
  const dirty = draft !== null && (draft.size !== role.permissions.length || role.permissions.some((p: string) => !draft.has(p)));
  const toggle = (k: string) => { const n = new Set(current); n.has(k) ? n.delete(k) : n.add(k); setDraft(n); };
  const save = async () => {
    setBusy(true);
    try { await api.put(`/api/admin/roles/${role.id}/permissions`, { permissions: [...current], reason }); await qc.invalidateQueries(); setDraft(null); setReason(''); toast('success', 'Permissions saved'); } catch (e) { toast('error', errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_1fr]">
      {element}
      <Card bodyClass="p-2" title="Roles" actions={<Button size="sm" onClick={() => open({ title: 'New role', path: '/api/admin/roles', success: 'Role created', fields: [{ name: 'key', label: 'Key (lowercase, e.g. regional_sales_head)', required: true }, { name: 'name', label: 'Name', required: true }, { name: 'description', label: 'Description', type: 'textarea' }, { name: 'copyFrom', label: 'Copy permissions from', type: 'select', options: roles.map((r) => [r.key, r.name]) }] })}>New</Button>}>
        {roles.map((r) => (
          <button key={r.id} type="button" onClick={() => { setRoleId(r.id); setDraft(null); }} className={cx('flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-sm hover:bg-slate-100', r.id === role.id && 'bg-brand-50 font-medium text-brand-800')}>
            <span>{r.name}</span><span className="text-xs text-slate-500">{r.userCount}</span>
          </button>
        ))}
      </Card>
      <Card title={<span>{role.name} <Badge>{role.kind}</Badge>{role.isSystem && <Badge tone="info">system</Badge>}</span>} actions={dirty && <div className="flex items-center gap-2"><input className="input w-64" placeholder="Reason for change (required)" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason" /><Button size="sm" onClick={() => setDraft(null)}>Discard</Button><Button size="sm" variant="primary" disabled={!reason.trim()} loading={busy} onClick={save}><Save className="h-4 w-4" /> Save</Button></div>}>
        {role.description && <p className="mb-3 text-sm text-slate-600">{role.description}</p>}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {modules.map(([m, perms]) => (
            <fieldset key={m} className="rounded-md border border-slate-200 p-3">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{humanize(m)}</legend>
              {perms.map((p) => (
                <label key={p.key} className="flex items-start gap-2 py-0.5 text-sm" title={p.key}>
                  <input type="checkbox" className="mt-0.5" checked={current.has(p.key)} onChange={() => toggle(p.key)} />
                  <span>{p.description}</span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
function SettingsAdmin() {
  const q = useQuery({ queryKey: ['admin-settings'], queryFn: () => api.get<{ rows: any[] }>('/api/admin/settings') });
  const [editing, setEditing] = useState<any>(null);
  const [historyKey, setHistoryKey] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <Notice>Pricing, tax, approval thresholds, commission defaults, SLAs and checklists are all configured here. Changes apply to new transactions; documents already issued keep the values they were calculated with.</Notice>
      <SettingsList q={q} onEdit={setEditing} onHistory={setHistoryKey} />
      <PicklistsAdmin />
      {editing && <SettingEditor setting={editing} onClose={() => setEditing(null)} />}
      {historyKey && <SettingHistory k={historyKey} onClose={() => setHistoryKey(null)} />}
    </div>
  );
}

function SettingsList({ q, onEdit, onHistory }: { q: any; onEdit: (s: any) => void; onHistory: (k: string) => void }) {
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  return (
    <Card bodyClass="p-0" title="Business settings">
      <DataTable rows={q.data.rows} rowKey={(r: any) => r.key} columns={[
        { key: 'label', label: 'Setting', render: (r: any) => <div><div className="font-medium">{r.label}</div><div className="text-xs text-slate-500">{r.description}</div></div> },
        { key: 'isDefault', label: 'Source', render: (r: any) => (r.isDefault ? <Badge>Default</Badge> : <Badge tone="info">Saved {fmtRelative(r.updatedAt)}</Badge>) },
        { key: 'act', label: '', render: (r: any) => <div className="flex justify-end gap-1"><Button size="sm" variant="ghost" onClick={() => onHistory(r.key)}>History</Button><Button size="sm" onClick={() => onEdit(r)}>Edit</Button></div> },
      ]} />
    </Card>
  );
}

function SettingEditor({ setting, onClose }: { setting: any; onClose: () => void }) {
  const [text, setText] = useState(JSON.stringify(setting.value, null, 2));
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const qc = useQueryClient();
  const save = async () => {
    let value: unknown;
    try { value = JSON.parse(text); } catch { setErr(new Error('The value is not valid JSON')); return; }
    setBusy(true); setErr(null);
    try { await api.put(`/api/admin/settings/${setting.key}`, { value, reason }); await qc.invalidateQueries(); toast('success', `${setting.label} saved`); onClose(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open wide title={`Edit: ${setting.label}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!reason.trim()} onClick={save}>Save</Button></>}>
      <p className="mb-2 text-sm text-slate-600">{setting.description} Amounts are in paise and rates in basis points (100 bps = 1%). The server validates the structure before saving.</p>
      {!!err && <div className="mb-2"><ErrorBox error={err} /></div>}
      <textarea className="input h-96 font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Setting value (JSON)" />
      <label className="label mt-3" htmlFor="set-reason">Reason for change *</label>
      <input id="set-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
    </Modal>
  );
}

function SettingHistory({ k, onClose }: { k: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['setting-history', k], queryFn: () => api.get<{ rows: any[] }>(`/api/admin/settings/${k}/history`) });
  return (
    <Modal open wide title={`Change history: ${humanize(k)}`} onClose={onClose}>
      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : !q.data!.rows.length ? <EmptyState title="Never changed — using defaults" /> : (
        <div className="space-y-3">{q.data!.rows.map((h) => (
          <div key={h.id} className="rounded border border-slate-200 p-3 text-sm">
            <div className="flex justify-between"><span className="font-medium">{h.reason}</span><span className="text-xs text-slate-500">{fmtDateTime(h.changedAt)}</span></div>
            <details className="mt-1"><summary className="cursor-pointer text-xs text-brand-700">Show values</summary><div className="mt-2 grid grid-cols-2 gap-2"><pre className="overflow-auto rounded bg-slate-50 p-2 text-xs">{JSON.stringify(h.before, null, 2)}</pre><pre className="overflow-auto rounded bg-slate-50 p-2 text-xs">{JSON.stringify(h.after, null, 2)}</pre></div></details>
          </div>
        ))}</div>
      )}
    </Modal>
  );
}

function PicklistsAdmin() {
  const q = useQuery({ queryKey: ['admin-picklists'], queryFn: () => api.get<{ rows: any[] }>('/api/admin/picklists') });
  const [list, setList] = useState('');
  const { open, element } = useActionDialog();
  const lists = [...new Set((q.data?.rows ?? []).map((r) => r.list))].sort();
  const sel = list || lists[0];
  const fields = [{ name: 'label', label: 'Label', required: true }, { name: 'sort', label: 'Sort order', type: 'number' as const, step: '1' }, { name: 'active', label: 'Active', type: 'boolean' as const }];
  return (
    <Card title="Picklists" bodyClass="p-0" actions={<div className="flex items-center gap-2">
      <select className="input w-64" value={sel} onChange={(e) => setList(e.target.value)} aria-label="Picklist">{lists.map((l) => <option key={l} value={l}>{humanize(l)}</option>)}</select>
      <Button size="sm" onClick={() => open({ title: `Add value to ${humanize(sel)}`, path: '/api/admin/picklists', extra: { list: sel }, initial: { sort: '0', active: true }, success: 'Value added', fields: [{ name: 'value', label: 'Stored value (lowercase_with_underscores)', required: true }, ...fields] })}>Add value</Button>
    </div>}>
      {element}
      {q.isLoading ? <Spinner /> : q.error ? <div className="p-4"><ErrorBox error={q.error} /></div> : (
        <DataTable rows={(q.data!.rows).filter((r) => r.list === sel)} rowKey={(r: any) => r.list + r.value} columns={[
          { key: 'value', label: 'Value', render: (r: any) => <code className="text-xs">{r.value}</code> }, { key: 'label', label: 'Label' }, { key: 'sort', label: 'Sort' },
          { key: 'active', label: 'Active', render: (r: any) => (r.active ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge>) },
          { key: 'act', label: '', render: (r: any) => <Button size="sm" onClick={() => open({ title: `Edit ${r.label}`, path: '/api/admin/picklists', extra: { list: r.list, value: r.value }, initial: r, intro: 'Values are never deleted (existing records reference them). Deactivate to hide from new entries.', success: 'Value updated', fields })}>Edit</Button> },
        ]} />
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
function WorkflowsAdmin() {
  const q = useQuery({ queryKey: ['admin-rules'], queryFn: () => api.get<{ rows: any[] }>('/api/admin/workflow-rules') });
  const t = useQuery({ queryKey: ['admin-templates'], queryFn: () => api.get<{ rows: any[] }>('/api/admin/notification-templates') });
  const meta = useMeta();
  const { open, element } = useActionDialog();
  const roleOpts: [string, string][] = (meta.data?.roles ?? []).filter((r: any) => r.kind === 'internal').map((r: any) => [r.key, r.label]);
  return (
    <div className="space-y-4">
      {element}
      <Card title="Automation rules" bodyClass="p-0">
        {q.isLoading ? <Spinner /> : q.error ? <div className="p-4"><ErrorBox error={q.error} /></div> : (
          <DataTable rows={q.data!.rows} columns={[
            { key: 'name', label: 'Rule', render: (r) => <div><div className="font-medium">{r.name}</div><div className="text-xs text-slate-500">{r.description}</div></div> },
            { key: 'trigger', label: 'When', render: (r) => <code className="text-xs">{r.trigger}</code> },
            { key: 'actions', label: 'Does', render: (r) => (r.actions ?? []).map((a: any) => humanize(a.type)).join(', ') },
            { key: 'slaHours', label: 'SLA', render: (r) => (r.slaHours ? `${r.slaHours} h → ${humanize(r.escalationRole ?? '')}` : '—') },
            { key: 'last30Days', label: 'Last 30 days', render: (r) => (r.last30Days ? `${fmtNumber(r.last30Days.processed ?? 0)} runs${r.last30Days.failed ? `, ${r.last30Days.failed} failed` : ''}` : '—') },
            { key: 'enabled', label: 'Status', render: (r) => (r.enabled ? <Badge tone="success">Enabled</Badge> : <Badge>Disabled</Badge>) },
            { key: 'act', label: '', render: (r) => <Button size="sm" onClick={() => open({ title: `Edit rule: ${r.name}`, method: 'patch', path: `/api/admin/workflow-rules/${r.id}`, extra: { version: r.version }, initial: r, wide: true, success: 'Rule updated', fields: [{ name: 'enabled', label: 'Enabled', type: 'boolean' }, { name: 'name', label: 'Name' }, { name: 'slaHours', label: 'SLA (hours)', type: 'number', step: '1' }, { name: 'escalationRole', label: 'Escalate to', type: 'select', options: roleOpts }, { name: 'conditions', label: 'Conditions (JSON: [{field, op, value}])', type: 'json' }, { name: 'actions', label: 'Actions (JSON)', type: 'json' }] })}>Edit</Button> },
          ]} />
        )}
      </Card>
      <Card title="Notification templates" bodyClass="p-0" actions={<Button size="sm" onClick={() => open({ title: 'New template', path: '/api/admin/notification-templates', initial: { channel: 'in_app', active: true }, wide: true, success: 'Template saved', fields: [{ name: 'key', label: 'Event key', required: true }, { name: 'channel', label: 'Channel', type: 'select', options: [['in_app', 'In-app'], ['email', 'Email'], ['sms', 'SMS'], ['whatsapp', 'WhatsApp']] }, { name: 'subject', label: 'Subject' }, { name: 'body', label: 'Body ({{placeholders}} allowed)', type: 'textarea', required: true }, { name: 'active', label: 'Active', type: 'boolean' }] })}>New template</Button>}>
        {t.isLoading ? <Spinner /> : t.error ? <div className="p-4"><ErrorBox error={t.error} /></div> : (
          <DataTable rows={t.data!.rows} empty="No custom templates — built-in wording is used" columns={[
            { key: 'key', label: 'Event', render: (x) => <code className="text-xs">{x.key}</code> }, { key: 'channel', label: 'Channel', render: (x) => humanize(x.channel) }, { key: 'subject', label: 'Subject' },
            { key: 'active', label: 'Active', render: (x) => (x.active ? 'Yes' : 'No') },
            { key: 'act', label: '', render: (x) => <Button size="sm" onClick={() => open({ title: `Edit template ${x.key}`, path: '/api/admin/notification-templates', extra: { key: x.key, channel: x.channel }, initial: x, wide: true, success: 'Template saved', fields: [{ name: 'subject', label: 'Subject' }, { name: 'body', label: 'Body', type: 'textarea', required: true }, { name: 'active', label: 'Active', type: 'boolean' }] })}>Edit</Button> },
          ]} />
        )}
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
function AuditAdmin() {
  const [f, setF] = useState({ action: '', recordType: '', recordId: '', from: '', to: '' });
  const [applied, setApplied] = useState(f);
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<any>(null);
  const clean = Object.fromEntries(Object.entries(applied).filter(([, v]) => v));
  const q = useQuery({ queryKey: ['audit', clean, page], queryFn: () => api.get<{ rows: any[]; page: number }>('/api/admin/audit', { ...clean, page }) });
  return (
    <div className="space-y-3">
      <Card>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(f); }}>
          {([['action', 'Action starts with'], ['recordType', 'Record type'], ['recordId', 'Record ID']] as const).map(([k, l]) => <div key={k}><label className="label" htmlFor={`a-${k}`}>{l}</label><input id={`a-${k}`} className="input w-48" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>)}
          <div><label className="label" htmlFor="a-from">From</label><input id="a-from" type="date" className="input" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>
          <div><label className="label" htmlFor="a-to">To</label><input id="a-to" type="date" className="input" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></div>
          <Button type="submit" variant="primary">Search</Button>
        </form>
      </Card>
      <Card bodyClass="p-0">
        {q.isLoading ? <Spinner /> : q.error ? <div className="p-4"><ErrorBox error={q.error} /></div> : (
          <>
            <DataTable rows={q.data!.rows} onRowClick={setDetail} rowKey={(r: any) => String(r.id)} empty="No audit entries match" columns={[
              { key: 'createdAt', label: 'When', render: (r) => fmtDateTime(r.createdAt) }, { key: 'userName', label: 'Who' },
              { key: 'action', label: 'Action', render: (r) => <code className="text-xs">{r.action}</code> },
              { key: 'record', label: 'Record', render: (r) => `${humanize(r.recordType)}${r.recordId ? ` · ${String(r.recordId).slice(0, 8)}` : ''}` },
              { key: 'reason', label: 'Reason', render: (r) => r.reason ?? '' }, { key: 'ip', label: 'IP', render: (r) => r.ip ?? '' },
            ]} />
            <div className="flex items-center justify-end gap-2 border-t border-slate-100 p-2 text-sm"><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {page}</span><Button size="sm" disabled={q.data!.rows.length < 100} onClick={() => setPage(page + 1)}>Next</Button></div>
          </>
        )}
      </Card>
      {detail && (
        <Modal open wide title={`${detail.action} · ${fmtDateTime(detail.createdAt)}`} onClose={() => setDetail(null)}>
          <KeyValues items={[{ label: 'User', value: detail.userName }, { label: 'Record', value: `${detail.recordType} ${detail.recordId ?? ''}` }, { label: 'IP', value: detail.ip ?? '—' }, { label: 'Reason', value: detail.reason ?? '—', wide: true }]} />
          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
            <div><div className="label">Before</div><pre className="max-h-96 overflow-auto rounded bg-slate-50 p-2 text-xs">{JSON.stringify(detail.before, null, 2) ?? '—'}</pre></div>
            <div><div className="label">After</div><pre className="max-h-96 overflow-auto rounded bg-slate-50 p-2 text-xs">{JSON.stringify(detail.after, null, 2) ?? '—'}</pre></div>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
const INTEGRATION_TONE: Record<string, { tone: 'success' | 'danger' | 'warning' | 'neutral'; label: string }> = {
  working: { tone: 'success', label: 'Working (last call succeeded)' }, failing: { tone: 'danger', label: 'Failing' },
  configured_untested: { tone: 'warning', label: 'Configured, not yet used' }, not_configured: { tone: 'neutral', label: 'Not configured' },
};

function bytes(n: number) { return n > 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`; }

function SystemAdmin() {
  const sys = useQuery({ queryKey: ['admin-system'], queryFn: () => api.get<any>('/api/admin/system') });
  const ints = useQuery({ queryKey: ['admin-integrations'], queryFn: () => api.get<{ rows: any[] }>('/api/admin/integrations') });
  const toast = useToast();
  const qc = useQueryClient();
  const retry = async () => { try { const r = await api.post<{ requeued: number }>('/api/admin/system/retry-failed-events', {}); toast('success', `${r.requeued} event(s) re-queued`); await qc.invalidateQueries(); } catch (e) { toast('error', errorMessage(e)); } };
  return (
    <div className="space-y-4">
      <DemoResetCard />
      {sys.isLoading ? <Spinner /> : sys.error ? <ErrorBox error={sys.error} /> : (() => {
        const d = sys.data;
        return (
          <>
            {d.environment.dataMode !== 'live' && <Notice tone="warning">This organisation is in <b>{d.environment.dataMode}</b> data mode. Records here are not live business information.</Notice>}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              <Card title="Database"><KeyValues cols={2} items={[{ label: 'Status', value: <Badge tone="success">Up · {d.database.latencyMs} ms</Badge> }, { label: 'Size', value: bytes(d.database.sizeBytes) }, { label: 'Migrations applied', value: d.database.migrationsApplied }, { label: 'Last migration', value: fmtDateTime(d.database.lastMigrationAt) }]} /></Card>
              <Card title="Workflow engine" actions={d.workflow.failedEvents > 0 && <Button size="sm" onClick={retry}><RotateCcw className="h-4 w-4" /> Retry failed</Button>}><KeyValues cols={2} items={[{ label: 'Pending events', value: d.workflow.pendingEvents }, { label: 'Failed events', value: d.workflow.failedEvents ? <Badge tone="danger">{d.workflow.failedEvents}</Badge> : 0 }, { label: 'Oldest pending', value: d.workflow.oldestPendingAt ? fmtRelative(d.workflow.oldestPendingAt) : '—' }, { label: 'Scheduler last run', value: d.scheduler.lastRunAt ? fmtRelative(d.scheduler.lastRunAt) : 'Never' }]} /></Card>
              <Card title="Environment"><KeyValues cols={2} items={[{ label: 'Mode', value: d.environment.nodeEnv }, { label: 'Data', value: d.environment.dataMode }, { label: 'Documents', value: `${fmtNumber(d.storage.files)} · ${bytes(d.storage.bytes)}` }, { label: 'Message queue', value: `${d.messaging.queued} queued, ${d.messaging.failed} failed` }]} /></Card>
            </div>
            <Notice>{d.backup.note}</Notice>
            {d.workflow.recentFailures?.length > 0 && <Card title="Recent workflow failures" bodyClass="p-0"><DataTable rows={d.workflow.recentFailures} columns={[{ key: 'event', label: 'Event' }, { key: 'attempts', label: 'Attempts' }, { key: 'error', label: 'Error' }, { key: 'createdAt', label: 'At', render: (r) => fmtDateTime(r.createdAt) }]} /></Card>}
          </>
        );
      })()}
      <Card title="Integrations" bodyClass="p-0">
        {ints.isLoading ? <Spinner /> : ints.error ? <div className="p-4"><ErrorBox error={ints.error} /></div> : (
          <DataTable rows={ints.data!.rows} rowKey={(r: any) => r.key} columns={[
            { key: 'label', label: 'Integration', render: (r) => <span className="font-medium">{r.label}</span> },
            { key: 'status', label: 'Status', render: (r) => <Badge tone={INTEGRATION_TONE[r.status]?.tone}>{INTEGRATION_TONE[r.status]?.label ?? r.status}</Badge> },
            { key: 'lastCall', label: 'Last call', render: (r) => (r.lastCall ? <span className={cx(!r.lastCall.success && 'text-red-700')}>{fmtRelative(r.lastCall.at)} — {r.lastCall.error ?? r.lastCall.summary ?? ''}</span> : '—') },
            { key: 'env', label: 'Configured by', render: (r) => <code className="text-xs">{(r.env ?? []).join(', ')}</code> },
          ]} />
        )}
      </Card>
    </div>
  );
}

/** Demo instances only: reload the sample data so testers start from a clean state. */
function DemoResetCard() {
  const { me, can } = useAuth();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (!me?.demoMode || !can('admin.system')) return null;
  const reset = async () => {
    setBusy(true); setError(null);
    try {
      await api.post('/api/admin/demo/reset', {});
      // Signed out by the reset: mark the session gone first (keeps the auth observer attached),
      // then drop everything cached for the old data.
      qc.setQueryData(['me'], null);
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
      nav('/');
    } catch (e) { setError(e); setBusy(false); }
  };
  return (
    <Card title="Demo data">
      <div className="space-y-2 text-sm text-slate-700">
        <p>This is a demonstration instance. Resetting deletes every record in this sample organisation — including anything testers created, approved or paid — and reloads the original sample set. Everyone is signed out.</p>
        <p className="text-slate-500">{me.demoResetHours ? `It also resets automatically when the sample data is more than ${me.demoResetHours} hours old.` : 'Automatic reset is off (set DEMO_RESET_HOURS to enable it).'} Not available for live organisations.</p>
        <Button variant="danger" onClick={() => setOpen(true)}><RotateCcw className="h-4 w-4" /> Reset demo data</Button>
      </div>
      <Modal title="Reset demo data?" open={open} onClose={() => !busy && setOpen(false)}
        footer={<><Button onClick={() => setOpen(false)} disabled={busy}>Cancel</Button><Button variant="danger" loading={busy} onClick={reset}>Reset and sign out</Button></>}>
        <div className="space-y-3 text-sm">
          <ErrorBox error={error} />
          <p>All sample records will be removed and the original sample set loaded again. This takes up to a minute. You will be signed out and can pick a role again from the login page.</p>
        </div>
      </Modal>
    </Card>
  );
}
