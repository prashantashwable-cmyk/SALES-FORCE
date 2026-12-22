import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, CircleDot, Clock, Info, Loader2, MinusCircle, X, XCircle } from 'lucide-react';
import { stateOf, type Tone } from '@aiec/shared';
import { humanize } from '../lib/meta';
import { ApiError, errorMessage } from '../lib/api';
import { tr, trNode } from '../i18n';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export { cx };

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------
type Variant = 'primary' | 'default' | 'danger' | 'ghost' | 'link';
export function Button({ variant = 'default', size = 'md', loading, children, className, disabled, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; loading?: boolean }) {
  const base = 'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap';
  const sizes = { sm: 'px-2 py-1 text-xs', md: 'px-3 py-1.5 text-sm' };
  const variants: Record<Variant, string> = {
    primary: 'bg-brand-700 text-white hover:bg-brand-800',
    default: 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50',
    danger: 'border border-red-300 bg-white text-red-700 hover:bg-red-50',
    ghost: 'text-slate-700 hover:bg-slate-100',
    link: 'text-brand-700 hover:underline px-0 py-0',
  };
  return (
    <button type="button" className={cx(base, sizes[size], variants[variant], className)} disabled={disabled || loading} {...rest}>
      {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
      {trNode(children)}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Status badges — colour always paired with an icon and a text label.
// ---------------------------------------------------------------------------
const TONES: Record<Tone, { cls: string; Icon: typeof Info }> = {
  neutral: { cls: 'bg-slate-100 text-slate-700 ring-slate-200', Icon: MinusCircle },
  info: { cls: 'bg-sky-50 text-sky-800 ring-sky-200', Icon: Info },
  progress: { cls: 'bg-indigo-50 text-indigo-800 ring-indigo-200', Icon: CircleDot },
  warning: { cls: 'bg-amber-50 text-amber-900 ring-amber-200', Icon: Clock },
  success: { cls: 'bg-emerald-50 text-emerald-800 ring-emerald-200', Icon: CheckCircle2 },
  danger: { cls: 'bg-red-50 text-red-800 ring-red-200', Icon: XCircle },
};

const GENERIC_TONE: Record<string, Tone> = {
  active: 'success', verified: 'success', approved: 'success', completed: 'success', done: 'success', paid: 'success', closed: 'neutral', accepted: 'success',
  passed: 'success', reconciled: 'success', resolved: 'success', recognised: 'progress', received: 'success', issued: 'info', partially_paid: 'progress',
  pending: 'warning', open: 'info', in_progress: 'progress', submitted: 'info', draft: 'neutral', planned: 'neutral', ordered: 'progress', dispatched: 'progress',
  rejected: 'danger', failed: 'danger', cancelled: 'neutral', overdue: 'danger', disputed: 'danger', blocked: 'danger', short: 'danger', damaged: 'danger',
  expired: 'danger', suspended: 'danger', disabled: 'neutral', reversed: 'neutral', retired: 'neutral', scheduled: 'info', due: 'warning', partially_received: 'progress',
  not_due: 'neutral', waived: 'neutral', on_hold: 'warning', expiring: 'warning', pending_approval: 'warning', approval_pending: 'warning', processed: 'success',
  missed: 'danger', critical: 'danger', high: 'warning', medium: 'info', low: 'neutral', urgent: 'danger', major: 'warning', minor: 'info',
  working: 'success', failing: 'danger', not_configured: 'neutral', configured_untested: 'warning', not_implemented: 'neutral', unsettled: 'warning', settled: 'success',
};

export function Badge({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  const t = TONES[tone];
  return (
    <span title={title} className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap', t.cls)}>
      <t.Icon className="h-3 w-3" aria-hidden />
      {trNode(children)}
    </span>
  );
}

export function StatusBadge({ machine, value }: { machine?: string | null; value: string | null | undefined }) {
  if (!value) return <span className="text-slate-400">—</span>;
  const st = machine ? stateOf(machine, value) : undefined;
  return <Badge tone={st?.tone ?? GENERIC_TONE[value] ?? 'neutral'}>{tr(st?.label ?? humanize(value))}</Badge>;
}

// ---------------------------------------------------------------------------
// Layout primitives
// ---------------------------------------------------------------------------
export function Card({ title, actions, children, className, bodyClass }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={cx('card', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
          <h2 className="text-sm font-semibold text-slate-800">{trNode(title)}</h2>
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        </header>
      )}
      <div className={cx('p-4', bodyClass)}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions, children }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="truncate text-xl font-semibold text-slate-900">{trNode(title)}</h1>
        {subtitle && <div className="mt-0.5 text-sm text-slate-600">{trNode(subtitle)}</div>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 p-6 text-sm text-slate-500" role="status">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {tr(label)}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (!error) return null;
  const issues = error instanceof ApiError ? error.fieldIssues : [];
  return (
    <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="font-medium">{tr(errorMessage(error))}</div>
          {issues.length > 0 && (
            <ul className="mt-1 list-disc pl-4">
              {issues.slice(0, 8).map((i, n) => <li key={n}>{i.path ? <span className="font-mono text-xs">{i.path}: </span> : null}{i.message}</li>)}
            </ul>
          )}
        </div>
        {onRetry && <Button size="sm" onClick={onRetry}>Retry</Button>}
      </div>
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warning' | 'success'; children: ReactNode }) {
  const cls = { info: 'border-sky-200 bg-sky-50 text-sky-900', warning: 'border-amber-200 bg-amber-50 text-amber-900', success: 'border-emerald-200 bg-emerald-50 text-emerald-900' }[tone];
  const Icon = { info: Info, warning: AlertTriangle, success: CheckCircle2 }[tone];
  return (
    <div className={cx('flex items-start gap-2 rounded-md border p-3 text-sm', cls)}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0">{trNode(children)}</div>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-md border border-dashed border-slate-300 p-6 text-center">
      <div className="text-sm font-medium text-slate-700">{tr(title)}</div>
      {children && <div className="mt-1 text-sm text-slate-500">{trNode(children)}</div>}
    </div>
  );
}

export function KeyValues({ items, cols = 3 }: { items: { label: string; value: ReactNode; wide?: boolean }[]; cols?: 2 | 3 | 4 }) {
  const grid = { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-2 lg:grid-cols-3', 4: 'sm:grid-cols-2 lg:grid-cols-4' }[cols];
  return (
    <dl className={cx('grid grid-cols-1 gap-x-6 gap-y-3', grid)}>
      {items.map((it) => (
        <div key={it.label} className={cx('min-w-0', it.wide && 'sm:col-span-full')}>
          <dt className="text-xs font-medium text-slate-500">{tr(it.label)}</dt>
          <dd className="mt-0.5 break-words text-sm text-slate-900">{it.value === null || it.value === undefined || it.value === '' ? <span className="text-slate-400">—</span> : it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Tabs({ tabs, active, onChange }: { tabs: { key: string; label: ReactNode }[]; active: string; onChange: (k: string) => void }) {
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-slate-200">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={active === t.key} type="button" onClick={() => onChange(t.key)}
          className={cx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', active === t.key ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-600 hover:text-slate-900')}>
          {trNode(t.label)}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal dialog
// ---------------------------------------------------------------------------
export function Modal({ title, open, onClose, children, footer, wide }: { title: ReactNode; open: boolean; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose(); }}
      className={cx('m-auto w-[calc(100%-2rem)] rounded-lg p-0 shadow-xl backdrop:bg-slate-900/40', wide ? 'max-w-6xl' : 'max-w-lg')}>
      {open && (
        <div className="flex max-h-[85vh] flex-col">
          <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h2 id={titleId} className="text-base font-semibold">{trNode(title)}</h2>
            <button type="button" onClick={onClose} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Close"><X className="h-4 w-4" /></button>
          </header>
          <div className="overflow-y-auto p-4">{children}</div>
          {footer && <footer className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

// ---------------------------------------------------------------------------
// Toasts — only raised after the server confirms an operation.
// ---------------------------------------------------------------------------
interface Toast { id: number; tone: 'success' | 'error' | 'info'; text: string }
const ToastCtx = createContext<(tone: Toast['tone'], text: string) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((tone: Toast['tone'], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, tone, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 8000 : 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={cx('pointer-events-auto flex items-start gap-2 rounded-md border px-3 py-2 text-sm shadow-md',
            t.tone === 'success' ? 'border-emerald-200 bg-white text-emerald-900' : t.tone === 'error' ? 'border-red-200 bg-white text-red-800' : 'border-slate-200 bg-white text-slate-800')}>
            {t.tone === 'success' ? <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600" /> : t.tone === 'error' ? <XCircle className="mt-0.5 h-4 w-4 text-red-600" /> : <Info className="mt-0.5 h-4 w-4 text-slate-500" />}
            <span>{tr(t.text)}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ---------------------------------------------------------------------------
// Simple table
// ---------------------------------------------------------------------------
export interface Column<T> { key: string; label: string; render?: (row: T) => ReactNode; className?: string; align?: 'right' }
export function DataTable<T extends Record<string, any>>({ rows, columns, onRowClick, empty = 'No records', rowKey = (r: T) => r.id }: {
  rows: T[]; columns: Column<T>[]; onRowClick?: (row: T) => void; empty?: string; rowKey?: (r: T) => string;
}) {
  if (!rows.length) return <EmptyState title={empty} />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead><tr>{columns.map((c) => <th key={c.key} className={cx('th', c.align === 'right' && 'text-right')}>{tr(c.label)}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined} className={onRowClick ? 'cursor-pointer hover:bg-slate-50' : undefined}>
              {columns.map((c) => <td key={c.key} className={cx('td', c.align === 'right' && 'text-right tabular-nums', c.className)}>{c.render ? c.render(r) : (r[c.key] ?? '—')}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
