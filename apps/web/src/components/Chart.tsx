import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BarChart3, Table2 } from 'lucide-react';
import { formatINR, formatBps } from '../lib/format';
import { formatINRCompact } from '@aiec/shared';

/** Single-series data colour (distinct from the brand colour); text stays in text tokens. */
const SERIES = '#257de0';
const GRID = '#e2e8f0';
const AXIS = '#64748b';

export type ValueFormat = 'count' | 'money' | 'percent_bps' | 'rating';
export interface ChartSpec { key: string; title: string; kind: 'bar' | 'line'; format: ValueFormat; series: { label: string; value: number }[]; drill?: { object: string; field: string } }

export function fmtValue(v: number | null | undefined, f: ValueFormat, compact = false) {
  if (v === null || v === undefined) return '—';
  if (f === 'money') return compact ? formatINRCompact(v) : formatINR(v, { decimals: false });
  if (f === 'percent_bps') return formatBps(v);
  if (f === 'rating') return `${(v / 100).toFixed(1)} / 5`;
  return v.toLocaleString('en-IN');
}

function Tip({ active, payload, label, format }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs shadow-md">
      <div className="font-medium text-slate-800">{label}</div>
      <div className="tabular-nums text-slate-600">{fmtValue(payload[0].value, format)}</div>
    </div>
  );
}

export function Chart({ spec }: { spec: ChartSpec }) {
  const [table, setTable] = useState(false);
  const nav = useNavigate();
  const empty = !spec.series.length || spec.series.every((s) => !s.value);
  const drill = (label: string) => { if (spec.drill) nav(`/o/${spec.drill.object}?f.${spec.drill.field}=${encodeURIComponent(label)}`); };
  return (
    <figure className="card p-4">
      <figcaption className="mb-2 flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-slate-800">{spec.title}</span>
        {!empty && (
          <button type="button" onClick={() => setTable((t) => !t)} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-slate-600 hover:bg-slate-100" aria-pressed={table}>
            {table ? <><BarChart3 className="h-3.5 w-3.5" /> Chart</> : <><Table2 className="h-3.5 w-3.5" /> Table</>}
          </button>
        )}
      </figcaption>
      {empty ? (
        <div className="flex h-48 items-center justify-center text-sm text-slate-500">No data recorded for this period yet.</div>
      ) : table ? (
        <div className="max-h-56 overflow-y-auto">
          <table className="w-full text-sm">
            <thead><tr><th className="th">Category</th><th className="th text-right">Value</th></tr></thead>
            <tbody>{spec.series.map((s) => <tr key={s.label}><td className="td">{s.label}</td><td className="td text-right tabular-nums">{fmtValue(s.value, spec.format)}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            {spec.kind === 'line' ? (
              <LineChart data={spec.series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={{ stroke: GRID }} />
                <YAxis tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} width={56} tickFormatter={(v) => fmtValue(v, spec.format, true)} />
                <Tooltip content={<Tip format={spec.format} />} cursor={{ stroke: AXIS, strokeDasharray: '3 3' }} />
                <Line type="monotone" dataKey="value" stroke={SERIES} strokeWidth={2} dot={{ r: 4, fill: SERIES, stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 5 }} />
              </LineChart>
            ) : (
              <BarChart data={spec.series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="30%">
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={{ stroke: GRID }} interval={0} angle={spec.series.length > 6 ? -25 : 0} textAnchor={spec.series.length > 6 ? 'end' : 'middle'} height={spec.series.length > 6 ? 56 : 30} />
                <YAxis tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} width={56} tickFormatter={(v) => fmtValue(v, spec.format, true)} allowDecimals={false} />
                <Tooltip content={<Tip format={spec.format} />} cursor={{ fill: '#f1f5f9' }} />
                <Bar dataKey="value" fill={SERIES} radius={[4, 4, 0, 0]} maxBarSize={36} onClick={(d: any) => drill(d.label)} style={{ cursor: spec.drill ? 'pointer' : 'default' }} />
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </figure>
  );
}
