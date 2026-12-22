import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDateTime } from '../lib/format';
import { Chart, fmtValue, type ChartSpec, type ValueFormat } from '../components/Chart';
import { ErrorBox, PageHeader, Spinner, cx } from '../components/ui';
import { tf, tr } from '../i18n';

interface Kpi { key: string; label: string; value: number | null; format: ValueFormat; tone: 'neutral' | 'good' | 'warning' | 'danger'; drill?: { object: string; filters: Record<string, string> } | null; hint?: string }
interface Section { key: string; title: string; kpis: Kpi[]; charts: ChartSpec[] }
interface Dashboard { generatedAt: string; myWork: { openTasks: number; overdueTasks: number; approvalsWaiting: number } | null; sections: Section[] }

export function drillHref(d: { object: string; filters: Record<string, string> }) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(d.filters ?? {})) p.set(`f.${k}`, v);
  const s = p.toString();
  return `/o/${d.object}${s ? `?${s}` : ''}`;
}

function KpiTile({ k }: { k: Kpi }) {
  const Icon = k.tone === 'danger' || k.tone === 'warning' ? AlertTriangle : k.tone === 'good' ? CheckCircle2 : null;
  const iconCls = k.tone === 'danger' ? 'text-red-600' : k.tone === 'warning' ? 'text-amber-600' : 'text-emerald-600';
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="text-xs font-medium text-slate-600">{tr(k.label)}</div>
        {Icon && <Icon className={cx('h-4 w-4 shrink-0', iconCls)} aria-label={tr(k.tone === 'good' ? 'On track' : 'Needs attention')} />}
      </div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{fmtValue(k.value, k.format)}</div>
      {k.hint && <div className="mt-0.5 text-xs text-slate-500">{tr(k.hint)}</div>}
    </>
  );
  const cls = cx('card block p-3', k.tone === 'danger' && 'border-red-200', k.tone === 'warning' && 'border-amber-200');
  return k.drill ? <Link to={drillHref(k.drill)} className={cx(cls, 'hover:border-brand-700')}>{body}</Link> : <div className={cls}>{body}</div>;
}

export function HomePage() {
  const { me } = useAuth();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<Dashboard>('/api/dashboard'), refetchInterval: 5 * 60_000 });
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title={tf('Welcome, {name}', { name: me?.user.name.split(' ')[0] ?? '' })}
        subtitle={q.data ? <>{tr('Figures calculated from live records at')} {fmtDateTime(q.data.generatedAt)}. {tr('Select a figure to see the records behind it.')}</> : me?.organization} />
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error} onRetry={() => q.refetch()} />
      {q.data?.myWork && (
        <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Link to="/tasks" className="card p-3 hover:border-brand-700"><div className="text-xs font-medium text-slate-600">{tr('My open tasks')}</div><div className="text-2xl font-semibold tabular-nums">{q.data.myWork.openTasks}</div></Link>
          <Link to="/tasks" className={cx('card p-3 hover:border-brand-700', q.data.myWork.overdueTasks > 0 && 'border-red-200')}>
            <div className="flex items-center gap-1 text-xs font-medium text-slate-600">{q.data.myWork.overdueTasks > 0 && <AlertTriangle className="h-3.5 w-3.5 text-red-600" aria-hidden />}{tr('Overdue tasks')}</div>
            <div className="text-2xl font-semibold tabular-nums">{q.data.myWork.overdueTasks}</div>
          </Link>
          <Link to="/approvals" className="card p-3 hover:border-brand-700"><div className="text-xs font-medium text-slate-600">{tr('Approvals waiting for me')}</div><div className="text-2xl font-semibold tabular-nums">{q.data.myWork.approvalsWaiting}</div></Link>
        </div>
      )}
      {q.data && !q.data.sections.length && (
        <div className="card flex items-center gap-2 p-4 text-sm text-slate-600"><Info className="h-4 w-4" /> {tr('No dashboard sections are available for your role.')}</div>
      )}
      {q.data?.sections.map((s) => (
        <section key={s.key} className="mb-6" aria-labelledby={`sec-${s.key}`}>
          <h2 id={`sec-${s.key}`} className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{tr(s.title)}</h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">{s.kpis.map((k) => <KpiTile key={k.key} k={k} />)}</div>
          {s.charts.length > 0 && <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">{s.charts.map((c) => <Chart key={c.key} spec={c} />)}</div>}
        </section>
      ))}
    </div>
  );
}
