import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { priceQuotation } from '@aiec/shared';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { formatINR, formatBps, paiseToRupeesInput, rupeesToPaiseInput } from '../lib/format';
import { Button, Card, ErrorBox, Modal, Notice, useToast } from '../components/ui';

interface Line { productId: string | null; description: string; category: string; qty: string; unit: string; unitPrice: string; unitCost: string; lineDiscount: string; taxPct: string }
interface Milestone { name: string; pct: string; dueDays: string }
interface Specs { elevatorCategory: string; floors: string; stops: string; capacityKg: string; passengers: string; speedMps: string; doorConfiguration: string; operation: string; finish: string; liftCount: string; notes: string }

const emptyLine = (taxPct = '18'): Line => ({ productId: null, description: '', category: '', qty: '1', unit: 'nos', unitPrice: '', unitCost: '', lineDiscount: '', taxPct });
const num = (s: string) => (s === '' ? undefined : Number(s));

export interface BuilderInit {
  mode: 'create' | 'edit';
  opportunityId?: string;
  quotationId?: string;
  version?: number;
  current?: any; // current quotation version (edit)
  title?: string;
  surveyId?: string | null;
  siteId?: string | null;
  validUntil?: string | null;
  canViewCost: boolean;
}

/** Quotation editor. Totals shown are a preview using the same pricing rules as the server; the server recalculates and stores the authoritative figures. */
export function QuotationBuilder({ init, open, onClose, onSaved }: { init: BuilderInit; open: boolean; onClose: () => void; onSaved: (q: any) => void }) {
  const meta = useMeta();
  const qc = useQueryClient();
  const toast = useToast();
  const tax = meta.data?.settings.tax;
  const qset = meta.data?.settings.quotation;
  const defaultTax = tax ? String(tax.defaultGstBps / 100) : '18';
  const [title, setTitle] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [specs, setSpecs] = useState<Specs>({ elevatorCategory: '', floors: '', stops: '', capacityKg: '', passengers: '', speedMps: '', doorConfiguration: '', operation: '', finish: '', liftCount: '1', notes: '' });
  const [lines, setLines] = useState<Line[]>([emptyLine(defaultTax)]);
  const [headerDiscount, setHeaderDiscount] = useState('');
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [terms, setTerms] = useState({ delivery: '', exclusions: '', warranty: '', commercial: '' });
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const products = useQuery({ queryKey: ['catalog-active'], queryFn: () => api.get<{ rows: any[] }>('/api/records/product', { 'f.active': 'true', pageSize: 200 }), enabled: open });

  useEffect(() => {
    if (!open) return;
    const c = init.current;
    setTitle(init.title ?? '');
    setValidUntil(init.validUntil ?? '');
    if (c) {
      const s = c.specs ?? {};
      setSpecs({ elevatorCategory: s.elevatorCategory ?? '', floors: s.floors?.toString() ?? '', stops: s.stops?.toString() ?? '', capacityKg: s.capacityKg?.toString() ?? '', passengers: s.passengers?.toString() ?? '', speedMps: s.speedMps?.toString() ?? '', doorConfiguration: s.doorConfiguration ?? '', operation: s.operation ?? '', finish: s.finish ?? '', liftCount: (s.liftCount ?? 1).toString(), notes: s.notes ?? '' });
      setLines((c.items ?? []).map((i: any) => ({ productId: i.productId, description: i.description, category: i.category ?? '', qty: String(i.qty), unit: i.unit ?? 'nos', unitPrice: paiseToRupeesInput(i.unitPrice), unitCost: paiseToRupeesInput(i.unitCost), lineDiscount: paiseToRupeesInput(i.lineDiscount || null), taxPct: String(i.taxRateBps / 100) })));
      setHeaderDiscount(paiseToRupeesInput(c.headerDiscount || null));
      setMilestones((c.paymentSchedule ?? []).map((m: any) => ({ name: m.name, pct: String(m.percentageBps / 100), dueDays: String(m.dueDays ?? 0) })));
      setTerms({ delivery: c.terms?.delivery ?? '', exclusions: c.terms?.exclusions ?? '', warranty: c.terms?.warranty ?? '', commercial: c.terms?.commercial ?? '' });
    } else {
      setLines([emptyLine(defaultTax)]);
      setMilestones((qset?.defaultPaymentSchedule ?? []).map((m: any) => ({ name: m.name, pct: String(m.percentageBps / 100), dueDays: String(m.dueDays ?? 0) })));
      setTerms({ delivery: qset?.defaultTerms?.delivery ?? '', exclusions: qset?.defaultTerms?.exclusions ?? '', warranty: qset?.defaultTerms?.warranty ?? '', commercial: qset?.defaultTerms?.commercial ?? '' });
    }
    setErr(null);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const preview = useMemo(() => {
    try {
      const items = lines.map((l) => ({ qty: Number(l.qty) || 0, unitPrice: rupeesToPaiseInput(l.unitPrice) || 0, unitCost: rupeesToPaiseInput(l.unitCost) || 0, lineDiscount: rupeesToPaiseInput(l.lineDiscount) || 0, taxRateBps: Math.round((Number(l.taxPct) || 0) * 100) }));
      if (items.some((i) => Number.isNaN(i.unitPrice) || Number.isNaN(i.lineDiscount))) return null;
      return priceQuotation({ items, headerDiscount: rupeesToPaiseInput(headerDiscount) || 0, rules: { discountMode: tax?.discountMode ?? 'before_tax' } });
    } catch { return null; }
  }, [lines, headerDiscount, tax]);
  const msTotal = milestones.reduce((a, m) => a + (Number(m.pct) || 0), 0);

  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  const pickProduct = (i: number, id: string) => {
    const p = products.data?.rows.find((r) => r.id === id);
    if (!p) return setLine(i, { productId: null });
    setLine(i, { productId: p.id, description: p.name, category: p.category, unit: p.unit, unitPrice: paiseToRupeesInput(p.unitPrice), unitCost: paiseToRupeesInput(p.unitCost ?? null), taxPct: String(p.taxRateBps / 100) });
  };

  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const body: any = {
        title, validUntil: validUntil || null, surveyId: init.surveyId ?? null, siteId: init.siteId ?? null,
        specs: { elevatorCategory: specs.elevatorCategory, floors: num(specs.floors), stops: num(specs.stops), capacityKg: num(specs.capacityKg) ?? null, passengers: num(specs.passengers) ?? null, speedMps: num(specs.speedMps) ?? null, doorConfiguration: specs.doorConfiguration || null, operation: specs.operation || null, finish: specs.finish || null, liftCount: num(specs.liftCount) ?? 1, notes: specs.notes || null },
        terms,
        items: lines.map((l) => ({ productId: l.productId, description: l.description, category: l.category || null, qty: Number(l.qty), unit: l.unit || null, unitPrice: rupeesToPaiseInput(l.unitPrice) ?? 0, unitCost: init.canViewCost ? rupeesToPaiseInput(l.unitCost) : undefined, lineDiscount: rupeesToPaiseInput(l.lineDiscount) ?? 0, taxRateBps: Math.round(Number(l.taxPct) * 100) })),
        headerDiscount: rupeesToPaiseInput(headerDiscount) ?? 0,
        paymentSchedule: milestones.map((m) => ({ name: m.name, percentageBps: Math.round(Number(m.pct) * 100), dueDays: Number(m.dueDays) || 0 })),
      };
      const res = init.mode === 'create' ? await api.post('/api/quotations', { ...body, opportunityId: init.opportunityId }) : await api.put(`/api/quotations/${init.quotationId}/draft`, { ...body, version: init.version });
      await qc.invalidateQueries();
      toast('success', init.mode === 'create' ? 'Quotation draft created' : 'Draft saved');
      onSaved(res);
      onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };

  const S = (k: keyof Specs, label: string, type = 'text') => (
    <label className="block"><span className="label">{label}</span><input className="input" type={type} value={specs[k]} onChange={(e) => setSpecs((s) => ({ ...s, [k]: e.target.value }))} /></label>
  );

  return (
    <Modal title={init.mode === 'create' ? 'New quotation' : 'Edit quotation draft'} open={open} onClose={onClose} wide
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Save draft</Button></>}>
      <div className="space-y-4">
        <ErrorBox error={err} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block sm:col-span-2"><span className="label">Title *</span><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <label className="block"><span className="label">Valid until (blank = default {qset?.validityDays ?? ''} days)</span><input className="input" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></label>
        </div>
        <Card title="Elevator specification">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div><label className="label" htmlFor="qb-category">Category *</label>
              <select id="qb-category" className="input" value={specs.elevatorCategory} onChange={(e) => setSpecs((s) => ({ ...s, elevatorCategory: e.target.value }))}>
                <option value="">Select…</option>{(meta.data?.picklists.elevator_category ?? []).map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </div>
            {S('floors', 'Floors *', 'number')}{S('stops', 'Stops *', 'number')}{S('liftCount', 'Number of lifts *', 'number')}
            {S('capacityKg', 'Capacity (kg)', 'number')}{S('passengers', 'Passengers', 'number')}{S('speedMps', 'Speed (m/s)', 'number')}{S('doorConfiguration', 'Door configuration')}
            {S('operation', 'Operation / control')}{S('finish', 'Cabin finish')}
            <label className="block col-span-2"><span className="label">Specification notes</span><input className="input" value={specs.notes} onChange={(e) => setSpecs((s) => ({ ...s, notes: e.target.value }))} /></label>
          </div>
        </Card>
        <Card title="Line items" bodyClass="p-0" actions={<Button size="sm" onClick={() => setLines((l) => [...l, emptyLine(defaultTax)])}><Plus className="h-3.5 w-3.5" /> Add line</Button>}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px]">
              <thead><tr><th className="th">Catalogue item</th><th className="th">Description *</th><th className="th">Qty</th><th className="th">Unit</th><th className="th">Unit price ₹</th>{init.canViewCost && <th className="th">Unit cost ₹</th>}<th className="th">Line disc. ₹</th><th className="th">GST %</th><th className="th text-right">Line total</th><th className="th" /></tr></thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td className="td w-44"><select className="input" value={l.productId ?? ''} onChange={(e) => pickProduct(i, e.target.value)} aria-label="Catalogue item"><option value="">Custom line</option>{products.data?.rows.map((p) => <option key={p.id} value={p.id}>{p._title}</option>)}</select></td>
                    <td className="td"><input className="input" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} aria-label="Description" /></td>
                    <td className="td w-20"><input className="input" inputMode="decimal" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} aria-label="Quantity" /></td>
                    <td className="td w-20"><input className="input" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} aria-label="Unit" /></td>
                    <td className="td w-32"><input className="input tabular-nums" inputMode="decimal" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: e.target.value })} aria-label="Unit price" /></td>
                    {init.canViewCost && <td className="td w-32"><input className="input tabular-nums" inputMode="decimal" value={l.unitCost} onChange={(e) => setLine(i, { unitCost: e.target.value })} aria-label="Unit cost" /></td>}
                    <td className="td w-28"><input className="input tabular-nums" inputMode="decimal" value={l.lineDiscount} onChange={(e) => setLine(i, { lineDiscount: e.target.value })} aria-label="Line discount" /></td>
                    <td className="td w-20"><input className="input" inputMode="decimal" value={l.taxPct} onChange={(e) => setLine(i, { taxPct: e.target.value })} aria-label="GST percent" /></td>
                    <td className="td text-right tabular-nums">{preview ? formatINR(preview.lines[i]?.total) : '—'}</td>
                    <td className="td"><Button size="sm" variant="ghost" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, n) => n !== i))}><Trash2 className="h-3.5 w-3.5" /></Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-end justify-between gap-4 border-t border-slate-200 p-4">
            <label className="block w-48"><span className="label">Overall discount ₹</span><input className="input tabular-nums" inputMode="decimal" value={headerDiscount} onChange={(e) => setHeaderDiscount(e.target.value)} /></label>
            {preview && (
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
                <dt className="text-slate-600">Subtotal</dt><dd className="text-right tabular-nums">{formatINR(preview.subtotal)}</dd>
                <dt className="text-slate-600">Discounts</dt><dd className="text-right tabular-nums">{formatINR(preview.discount)}</dd>
                <dt className="text-slate-600">GST</dt><dd className="text-right tabular-nums">{formatINR(preview.taxTotal)}</dd>
                <dt className="font-semibold">Grand total</dt><dd className="text-right font-semibold tabular-nums">{formatINR(preview.grandTotal)}</dd>
                {init.canViewCost && <><dt className="text-slate-600">Margin</dt><dd className="text-right tabular-nums">{formatBps(preview.marginBps)}</dd></>}
              </dl>
            )}
          </div>
        </Card>
        <Card title="Payment schedule" actions={<Button size="sm" onClick={() => setMilestones((m) => [...m, { name: '', pct: '', dueDays: '0' }])}><Plus className="h-3.5 w-3.5" /> Add milestone</Button>}>
          <div className="space-y-2">
            {milestones.map((m, i) => (
              <div key={i} className="grid grid-cols-12 items-end gap-2">
                <label className="block col-span-6"><span className="label">Milestone</span><input className="input" value={m.name} onChange={(e) => setMilestones((ms) => ms.map((x, n) => (n === i ? { ...x, name: e.target.value } : x)))} /></label>
                <label className="block col-span-2"><span className="label">Share %</span><input className="input" inputMode="decimal" value={m.pct} onChange={(e) => setMilestones((ms) => ms.map((x, n) => (n === i ? { ...x, pct: e.target.value } : x)))} /></label>
                <label className="block col-span-2"><span className="label">Due after (days)</span><input className="input" inputMode="numeric" value={m.dueDays} onChange={(e) => setMilestones((ms) => ms.map((x, n) => (n === i ? { ...x, dueDays: e.target.value } : x)))} /></label>
                <div className="col-span-2"><Button variant="ghost" onClick={() => setMilestones((ms) => ms.filter((_, n) => n !== i))}><Trash2 className="h-4 w-4" /> Remove</Button></div>
              </div>
            ))}
            {Math.abs(msTotal - 100) > 0.001 && milestones.length > 0 && <Notice tone="warning">Milestone shares total {msTotal}%. They must total 100%.</Notice>}
          </div>
        </Card>
        <Card title="Terms">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(['delivery', 'warranty', 'exclusions', 'commercial'] as const).map((k) => (
              <label key={k} className="block"><span className="label">{k[0].toUpperCase() + k.slice(1)} terms</span><textarea className="input min-h-[80px]" value={terms[k]} onChange={(e) => setTerms((t) => ({ ...t, [k]: e.target.value }))} /></label>
            ))}
          </div>
        </Card>
        <p className="text-xs text-slate-500">Totals above are a preview. The server recalculates every figure on save, and discount, margin, value or advance exceptions are routed for approval under the configured thresholds.</p>
      </div>
    </Modal>
  );
}
