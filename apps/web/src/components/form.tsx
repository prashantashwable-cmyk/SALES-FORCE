import { tr, tf } from '../i18n';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import { useMeta } from '../lib/meta';
import { fromLocalInput, paiseToRupeesInput, rupeesToPaiseInput, toLocalInput } from '../lib/format';
import { Button, ErrorBox, Modal, cx, useToast } from './ui';

export type FieldType = 'text' | 'textarea' | 'number' | 'money' | 'percent' | 'date' | 'datetime' | 'select' | 'picklist' | 'ref' | 'refs' | 'user' | 'users' | 'boolean' | 'email' | 'tel' | 'password' | 'json';

export interface FieldDef {
  name: string;
  label: string;
  type?: FieldType;
  required?: boolean;
  /** For select. */
  options?: [string, string][];
  /** For picklist. */
  list?: string;
  /** For ref/refs: object key; filters are list-query filters (f.<field>). */
  object?: string;
  filters?: Record<string, string>;
  /** For user/users: restrict to a role. */
  role?: string;
  /** For user/users: list this partner's active users instead (internal managers assigning partner staff). */
  partnerId?: string;
  help?: ReactNode;
  /** For ref: shown when nothing at all is available to pick (explains why, instead of "No matches"). */
  emptyText?: string;
  placeholder?: string;
  wide?: boolean;
  /** Integer step for number. */
  step?: string;
  hidden?: boolean;
}

export type FormValues = Record<string, any>;

/** Convert server-shaped values into input state. */
export function toInputs(fields: FieldDef[], data: Record<string, any> = {}): FormValues {
  const out: FormValues = {};
  for (const f of fields) {
    const v = data[f.name];
    switch (f.type) {
      case 'money': out[f.name] = paiseToRupeesInput(v); break;
      case 'percent': out[f.name] = v === null || v === undefined ? '' : String(v / 100); break;
      case 'datetime': out[f.name] = toLocalInput(v); break;
      case 'boolean': out[f.name] = !!v; break;
      case 'refs': case 'users': out[f.name] = Array.isArray(v) ? v : []; break;
      case 'json': out[f.name] = v === undefined ? '' : JSON.stringify(v, null, 2); break;
      default: out[f.name] = v === null || v === undefined ? '' : String(v);
    }
  }
  return out;
}

/** Convert input state into the API payload. Blank optional fields become null. */
export function toPayload(fields: FieldDef[], values: FormValues): { payload: Record<string, any>; errors: Record<string, string> } {
  const payload: Record<string, any> = {};
  const errors: Record<string, string> = {};
  for (const f of fields) {
    const raw = values[f.name];
    const blank = raw === '' || raw === undefined || raw === null || (Array.isArray(raw) && raw.length === 0);
    if (f.required && blank && f.type !== 'boolean') { errors[f.name] = tf('{label} is required', { label: tr(f.label) }); continue; }
    switch (f.type) {
      case 'money': {
        const p = rupeesToPaiseInput(String(raw ?? ''));
        if (Number.isNaN(p)) errors[f.name] = tr('Enter an amount in rupees, up to 2 decimals');
        else payload[f.name] = p;
        break;
      }
      case 'percent': {
        if (blank) { payload[f.name] = null; break; }
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0 || n > 100) errors[f.name] = tr('Enter a percentage between 0 and 100');
        else payload[f.name] = Math.round(n * 100);
        break;
      }
      case 'number': {
        if (blank) { payload[f.name] = null; break; }
        const n = Number(raw);
        if (!Number.isFinite(n)) errors[f.name] = tr('Enter a number');
        else payload[f.name] = n;
        break;
      }
      case 'datetime': payload[f.name] = blank ? null : fromLocalInput(raw); break;
      case 'boolean': payload[f.name] = !!raw; break;
      case 'refs': case 'users': payload[f.name] = Array.isArray(raw) ? raw : []; break;
      case 'json': {
        if (blank) { payload[f.name] = undefined; break; }
        try { payload[f.name] = JSON.parse(raw); } catch { errors[f.name] = 'Invalid JSON'; }
        break;
      }
      default: payload[f.name] = blank ? null : String(raw).trim();
    }
  }
  return { payload, errors };
}

export function FormFields({ fields, values, onChange, errors = {}, disabled }: {
  fields: FieldDef[]; values: FormValues; onChange: (name: string, v: any) => void; errors?: Record<string, string>; disabled?: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {fields.filter((f) => !f.hidden).map((f) => (
        <div key={f.name} className={cx(f.wide || f.type === 'textarea' || f.type === 'json' || f.type === 'refs' || f.type === 'users' ? 'sm:col-span-2' : '')}>
          {f.type === 'boolean' ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={!!values[f.name]} disabled={disabled} onChange={(e) => onChange(f.name, e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-700" />
              {tr(f.label)}
            </label>
          ) : (
            <>
              <label className="label" htmlFor={`f-${f.name}`}>{tr(f.label)}{f.required && <span className="text-red-600"> *</span>}</label>
              <FieldInput f={f} value={values[f.name]} onChange={(v) => onChange(f.name, v)} disabled={disabled} />
            </>
          )}
          {f.help && <p className="mt-1 text-xs text-slate-500">{typeof f.help === 'string' ? tr(f.help) : f.help}</p>}
          {errors[f.name] && <p className="mt-1 text-xs text-red-700">{errors[f.name]}</p>}
        </div>
      ))}
    </div>
  );
}

function FieldInput({ f, value, onChange, disabled }: { f: FieldDef; value: any; onChange: (v: any) => void; disabled?: boolean }) {
  const meta = useMeta();
  const id = `f-${f.name}`;
  switch (f.type) {
    case 'textarea': return <textarea id={id} className="input min-h-[80px]" value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} placeholder={f.placeholder ? tr(f.placeholder) : undefined} />;
    case 'json': return <textarea id={id} className="input min-h-[160px] font-mono text-xs" value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} spellCheck={false} />;
    case 'select': return (
      <select id={id} className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
        <option value="">{tr('Select…')}</option>
        {f.options?.map(([v, l]) => <option key={v} value={v}>{tr(l)}</option>)}
      </select>
    );
    case 'picklist': return (
      <select id={id} className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
        <option value="">{tr('Select…')}</option>
        {(meta.data?.picklists[f.list!] ?? []).map((p) => <option key={p.value} value={p.value}>{tr(p.label)}</option>)}
      </select>
    );
    case 'money': return (
      <div className="relative">
        <span className="pointer-events-none absolute left-2.5 top-1.5 text-sm text-slate-500">₹</span>
        <input id={id} inputMode="decimal" className="input pl-6 tabular-nums" value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} placeholder="0.00" />
      </div>
    );
    case 'percent': return (
      <div className="relative">
        <input id={id} inputMode="decimal" className="input pr-7 tabular-nums" value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} />
        <span className="pointer-events-none absolute right-2.5 top-1.5 text-sm text-slate-500">%</span>
      </div>
    );
    case 'number': return <input id={id} type="number" step={f.step ?? 'any'} className="input tabular-nums" value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} />;
    case 'date': return <input id={id} type="date" className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} />;
    case 'datetime': return <input id={id} type="datetime-local" className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} />;
    case 'ref': return <RefPicker id={id} object={f.object!} filters={f.filters} emptyText={f.emptyText} value={value || null} onChange={(v) => onChange(v ?? '')} disabled={disabled} />;
    case 'refs': return <MultiRefPicker object={f.object!} filters={f.filters} value={value ?? []} onChange={onChange} disabled={disabled} />;
    case 'user': return <UserPicker id={id} role={f.role} partnerId={f.partnerId} value={value || null} onChange={(v) => onChange(v ?? '')} disabled={disabled} />;
    case 'users': return <MultiUserPicker role={f.role} partnerId={f.partnerId} value={value ?? []} onChange={onChange} disabled={disabled} />;
    default: return <input id={id} type={f.type === 'email' ? 'email' : f.type === 'tel' ? 'tel' : f.type === 'password' ? 'password' : 'text'} className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} placeholder={f.placeholder} autoComplete={f.type === 'password' ? 'new-password' : undefined} />;
  }
}

// ---------------------------------------------------------------------------
// Reference pickers — options come from the scoped list API, so a user only
// ever sees records they are allowed to see.
// ---------------------------------------------------------------------------
function useRefOptions(object: string, search: string, filters?: Record<string, string>) {
  const query: Record<string, string> = { search, pageSize: '30' };
  for (const [k, v] of Object.entries(filters ?? {})) query[`f.${k}`] = v;
  return useQuery({
    queryKey: ['refopts', object, search, filters],
    queryFn: () => api.get<{ rows: any[] }>(`/api/records/${object}`, query),
    staleTime: 30_000,
  });
}

export function RefPicker({ id, object, value, onChange, filters, disabled, emptyText }: { id?: string; object: string; value: string | null; onChange: (v: string | null) => void; filters?: Record<string, string>; disabled?: boolean; emptyText?: string }) {
  const [search, setSearch] = useState('');
  const opts = useRefOptions(object, search, filters);
  const selected = useQuery({
    queryKey: ['reftitle', object, value],
    queryFn: () => api.get<{ title: string }>(`/api/records/${object}/${value}`),
    enabled: !!value && !opts.data?.rows.some((r) => r.id === value),
    staleTime: 60_000,
  });
  const rows = opts.data?.rows ?? [];
  const hasSelected = value && rows.some((r) => r.id === value);
  return (
    <div className="flex flex-col gap-1">
      <input aria-label="Search" className="input" placeholder={tr('Type to search…')} value={search} onChange={(e) => setSearch(e.target.value)} disabled={disabled} />
      <select id={id} className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} disabled={disabled}>
        <option value="">{tr(opts.isLoading ? 'Loading…' : opts.isError ? 'Not available' : rows.length ? 'Select…' : 'No matches')}</option>
        {value && !hasSelected && <option value={value}>{selected.data?.title ?? 'Selected record'}</option>}
        {rows.map((r) => <option key={r.id} value={r.id}>{r._title}</option>)}
      </select>
      {emptyText && !search && !value && opts.isSuccess && !rows.length && <p className="text-xs text-amber-800">{tr(emptyText)}</p>}
    </div>
  );
}

function MultiRefPicker({ object, value, onChange, filters, disabled }: { object: string; value: string[]; onChange: (v: string[]) => void; filters?: Record<string, string>; disabled?: boolean }) {
  const [search, setSearch] = useState('');
  const opts = useRefOptions(object, search, filters);
  const rows = opts.data?.rows ?? [];
  return (
    <div className="rounded-md border border-slate-300 p-2">
      <input aria-label="Search" className="input mb-2" placeholder={tr('Type to search…')} value={search} onChange={(e) => setSearch(e.target.value)} disabled={disabled} />
      <div className="max-h-48 space-y-1 overflow-y-auto">
        {opts.isLoading && <div className="text-xs text-slate-500">{tr('Loading…')}</div>}
        {!opts.isLoading && !rows.length && <div className="text-xs text-slate-500">{tr('No matches')}</div>}
        {rows.map((r) => (
          <label key={r.id} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={value.includes(r.id)} disabled={disabled} onChange={(e) => onChange(e.target.checked ? [...value, r.id] : value.filter((x) => x !== r.id))} />
            {r._title}
          </label>
        ))}
      </div>
      <div className="mt-1 text-xs text-slate-500">{value.length} selected</div>
    </div>
  );
}

export function useDirectory(role?: string, partnerId?: string) {
  return useQuery({ queryKey: ['directory', role, partnerId], queryFn: () => api.get<{ rows: { id: string; name: string; title: string | null; email: string }[] }>('/api/directory/users', { role, partnerId }), staleTime: 60_000 });
}

export function UserPicker({ id, role, partnerId, value, onChange, disabled }: { id?: string; role?: string; partnerId?: string; value: string | null; onChange: (v: string | null) => void; disabled?: boolean }) {
  const dir = useDirectory(role, partnerId);
  return (
    <select id={id} className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} disabled={disabled}>
      <option value="">{tr(dir.isLoading ? 'Loading…' : dir.data?.rows.length ? 'Select a person…' : 'No eligible users')}</option>
      {dir.data?.rows.map((u) => <option key={u.id} value={u.id}>{u.name}{u.title ? ` — ${u.title}` : ''}</option>)}
    </select>
  );
}

function MultiUserPicker({ role, partnerId, value, onChange, disabled }: { role?: string; partnerId?: string; value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  const dir = useDirectory(role, partnerId);
  return (
    <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-slate-300 p-2">
      {dir.isLoading && <div className="text-xs text-slate-500">Loading…</div>}
      {!dir.isLoading && !dir.data?.rows.length && <div className="text-xs text-slate-500">{tr('No eligible users')}</div>}
      {dir.data?.rows.map((u) => (
        <label key={u.id} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={value.includes(u.id)} disabled={disabled} onChange={(e) => onChange(e.target.checked ? [...value, u.id] : value.filter((x) => x !== u.id))} />
          {u.name}{u.title ? <span className="text-slate-500"> — {u.title}</span> : null}
        </label>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Action dialog: a form that posts to one API endpoint. Success is reported
// only after the server confirms; failures show the server's reason.
// ---------------------------------------------------------------------------
export interface ActionSpec {
  title: string;
  fields: FieldDef[];
  submitLabel?: string;
  method?: 'post' | 'put' | 'patch';
  path: string;
  /** Extra values merged into the payload (e.g. version, fixed ids). */
  extra?: Record<string, unknown>;
  initial?: Record<string, any>;
  transform?: (payload: Record<string, any>) => Record<string, any>;
  intro?: ReactNode;
  danger?: boolean;
  success?: string;
  wide?: boolean;
}

export function ActionDialog({ spec, open, onClose, onDone }: { spec: ActionSpec | null; open: boolean; onClose: () => void; onDone?: (result: any) => void }) {
  const [values, setValues] = useState<FormValues>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const qc = useQueryClient();
  const key = useMemo(() => (spec ? spec.path + spec.title : ''), [spec]);
  useEffect(() => {
    if (spec && open) { setValues(toInputs(spec.fields, spec.initial)); setErrors({}); setError(null); }
  }, [key, open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!spec) return null;
  const submit = async () => {
    const { payload, errors: errs } = toPayload(spec.fields, values);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true); setError(null);
    try {
      let body = { ...payload, ...(spec.extra ?? {}) };
      if (spec.transform) body = spec.transform(body);
      const res = await api[spec.method ?? 'post'](spec.path, body);
      await qc.invalidateQueries();
      toast('success', spec.success ?? `${spec.title}: saved`);
      onDone?.(res);
      onClose();
    } catch (e) {
      setError(e);
      if (e instanceof ApiError) {
        const fe: Record<string, string> = {};
        for (const i of e.fieldIssues) if (spec.fields.some((f) => f.name === i.path.split('.')[0])) fe[i.path.split('.')[0]] = i.message;
        setErrors(fe);
      }
    } finally { setBusy(false); }
  };
  return (
    <Modal title={spec.title} open={open} onClose={onClose} wide={spec.wide}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant={spec.danger ? 'danger' : 'primary'} onClick={submit} loading={busy}>{spec.submitLabel ?? 'Save'}</Button>
      </>}>
      <div className="space-y-3">
        {spec.intro && <div className="text-sm text-slate-600">{typeof spec.intro === 'string' ? tr(spec.intro) : spec.intro}</div>}
        <ErrorBox error={error} />
        {spec.fields.length > 0 && <FormFields fields={spec.fields} values={values} onChange={(n, v) => setValues((s) => ({ ...s, [n]: v }))} errors={errors} />}
      </div>
    </Modal>
  );
}

/** Hook managing one open ActionDialog at a time. */
export function useActionDialog() {
  const [spec, setSpec] = useState<ActionSpec | null>(null);
  const [onDone, setOnDone] = useState<((r: any) => void) | undefined>();
  return {
    open: (s: ActionSpec, done?: (r: any) => void) => { setSpec(s); setOnDone(() => done); },
    element: <ActionDialog spec={spec} open={!!spec} onClose={() => setSpec(null)} onDone={onDone} />,
  };
}
