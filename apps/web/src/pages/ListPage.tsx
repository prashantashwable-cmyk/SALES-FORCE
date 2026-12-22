import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Download, FilterX, Plus } from 'lucide-react';
import { getMachine } from '@aiec/shared';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useMeta, humanize } from '../lib/meta';
import { OBJECT_UI } from '../lib/objects';
import { FieldValue, fieldLabel } from '../lib/fields';
import { useActionDialog } from '../components/form';
import { Button, EmptyState, ErrorBox, PageHeader, Spinner, cx } from '../components/ui';
import { tf, tr } from '../i18n';

export function ListPage() {
  const { object = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const meta = useMeta();
  const { can } = useAuth();
  const dialog = useActionDialog();
  const def = meta.data?.objects.find((o) => o.key === object);
  const ui = OBJECT_UI[object];
  const [search, setSearch] = useState(params.get('search') ?? '');
  useEffect(() => setSearch(params.get('search') ?? ''), [object]); // eslint-disable-line react-hooks/exhaustive-deps

  const query: Record<string, string> = { pageSize: '25' };
  params.forEach((v, k) => { query[k] = v; });
  const q = useQuery({ queryKey: ['list', object, query], queryFn: () => api.get<{ rows: any[]; total: number; page: number; pageSize: number; refs: any }>(`/api/records/${object}`, query) });

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) { if (v === null || v === '') next.delete(k); else next.set(k, v); }
    if (!('page' in patch)) next.delete('page');
    setParams(next);
  };
  const filters = [...params.entries()].filter(([k]) => k.startsWith('f.'));
  const columns = ui?.columns ?? ['_title', def?.statusField ?? 'createdAt'];
  const machine = def?.machine ? getMachine(def.machine) : undefined;
  const sort = params.get('sort'); const dir = params.get('dir');
  const page = Number(params.get('page') ?? 1);
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={def?.plural ?? humanize(object)} subtitle={q.data ? tf(q.data.total === 1 ? '{n} record you can access' : '{n} records you can access', { n: q.data.total.toLocaleString('en-IN') }) : undefined}
        actions={<>
          {object === 'lead' && can('lead.export') && <a className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50" href="/api/leads/export"><Download className="h-4 w-4" /> Export CSV</a>}
          {object === 'lead' && can('lead.import') && <Link to="/leads/import" className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50">Import</Link>}
          {ui?.create && can(...ui.create.perms) && (
            <Button variant="primary" onClick={() => dialog.open(ui.create!.spec(), (r) => r?.id && nav(`/r/${object}/${r.id ?? r.lead?.id}`))}><Plus className="h-4 w-4" /> {tr(ui.create.label)}</Button>
          )}
        </>} />
      <div className="card">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3">
          <form onSubmit={(e) => { e.preventDefault(); set({ search }); }} className="flex gap-2">
            <input className="input w-64" placeholder={tf('Search {what}…', { what: tr(def?.plural ?? '').toLowerCase() })} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={tr('Search list')} />
            <Button type="submit">Search</Button>
          </form>
          {machine && ui?.quickFilter && (
            <select className="input w-auto" aria-label={tr('Filter by status')} value={params.get(`f.${ui.quickFilter}`) ?? ''} onChange={(e) => set({ [`f.${ui.quickFilter}`]: e.target.value })}>
              <option value="">{tr('All statuses')}</option>
              {machine.states.map((s) => <option key={s.key} value={s.key}>{tr(s.label)}</option>)}
            </select>
          )}
          {filters.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {filters.map(([k, v]) => <span key={k} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{fieldLabel(k.slice(2))}: {v}</span>)}
              <Button size="sm" variant="ghost" onClick={() => { const n = new URLSearchParams(); if (params.get('search')) n.set('search', params.get('search')!); setParams(n); }}><FilterX className="h-3.5 w-3.5" /> Clear filters</Button>
            </div>
          )}
        </div>
        {q.isLoading && <Spinner />}
        {q.error && <div className="p-3"><ErrorBox error={q.error} onRetry={() => q.refetch()} /></div>}
        {q.data && (q.data.rows.length === 0 ? (
          <div className="p-4"><EmptyState title="No records found">{tr(filters.length || params.get('search') ? 'Try clearing the search or filters.' : 'Records appear here once they are created.')}</EmptyState></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th key={c} className="th">
                      {c === '_title' ? tr('Name') : (
                        <button type="button" className="inline-flex items-center gap-1 hover:text-slate-900" onClick={() => set({ sort: c, dir: sort === c && dir === 'asc' ? 'desc' : 'asc' })}>
                          {fieldLabel(c)}{sort === c && (dir === 'desc' ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}
                        </button>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {q.data.rows.map((r, i) => (
                  <tr key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => nav(`/r/${object}/${r.id}`)}>
                    {columns.map((c, ci) => (
                      <td key={c} className={cx('td', ci === 0 && 'font-medium')}>
                        {ci === 0 ? <Link to={`/r/${object}/${r.id}`} className="text-brand-800 hover:underline" onClick={(e) => e.stopPropagation()}>{c === '_title' ? r._title : <FieldValue field={c} value={r[c]} refs={q.data!.refs} machine={def?.machine} />}</Link>
                          : <FieldValue field={c} value={r[c]} refs={q.data!.refs} machine={def?.machine} />}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {q.data && q.data.total > q.data.pageSize && (
          <div className="flex items-center justify-between border-t border-slate-200 p-3 text-sm">
            <span className="text-slate-600">{tf('Page {page} of {pages}', { page, pages })}</span>
            <div className="flex gap-2">
              <Button size="sm" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })}>Previous</Button>
              <Button size="sm" disabled={page >= pages} onClick={() => set({ page: String(page + 1) })}>Next</Button>
            </div>
          </div>
        )}
      </div>
      {dialog.element}
    </div>
  );
}
