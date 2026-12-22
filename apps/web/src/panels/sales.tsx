import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileDown, MapPin, Plus, Trash2 } from 'lucide-react';
import { api, openDocument } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useMeta, humanize, picklistLabel } from '../lib/meta';
import { formatINR, formatBps, fmtDate, fmtDateTime } from '../lib/format';
import { Badge, Button, Card, DataTable, EmptyState, ErrorBox, KeyValues, Notice, Spinner, StatusBadge, useToast } from '../components/ui';
import type { PanelProps } from '../pages/RecordPage';
import { QuotationBuilder, type BuilderInit } from './QuotationBuilder';
import { saveSurveyOffline, useOnline } from '../lib/offline';

// ---------------------------------------------------------------------------
// Lead
// ---------------------------------------------------------------------------
export function qualifyLead({ data, openAction }: PanelProps, nav?: (to: string) => void) {
  const r = data.record;
  openAction({
    title: 'Qualify & convert lead',
    path: `/api/leads/${r.id}/qualify`,
    extra: { version: r.version },
    intro: 'Creates (or links) the customer account, primary contact, site and an opportunity, then moves the lead to Qualified. If an account with the same mobile or GSTIN exists you can link it instead of creating a duplicate.',
    fields: [
      { name: 'accountId', label: 'Link to existing account (optional)', type: 'ref', object: 'account' },
      { name: 'accountName', label: 'New account name (defaults to building or customer name)' },
      { name: 'contactDesignation', label: 'Contact designation' },
    ],
    submitLabel: 'Qualify & convert',
    success: 'Lead qualified; account, site and opportunity are ready',
  }, (res) => { if (res?.opportunity?.id && nav) nav(`/r/opportunity/${res.opportunity.id}`); });
}

export function LeadActions(p: PanelProps) {
  const { can } = useAuth();
  const r = p.data.record;
  const open = !['won', 'lost'].includes(r.status);
  return (
    <>
      {open && can('lead.assign') && (
        <Button onClick={() => p.openAction({ title: 'Reassign lead', path: `/api/leads/${r.id}/assign`, extra: { version: r.version }, success: 'Lead reassigned', fields: [{ name: 'ownerId', label: 'New owner', type: 'user', required: true }, { name: 'reason', label: 'Reason', type: 'textarea' }] })}>Reassign</Button>
      )}
      {r.possibleDuplicateOf && r.duplicateReviewStatus === 'pending' && can('lead.update_all', 'lead.assign') && (
        <Button onClick={() => p.openAction({ title: 'Resolve possible duplicate', path: `/api/leads/${r.id}/duplicate-review`, success: 'Duplicate review recorded', intro: <>This lead may duplicate <Link className="text-brand-700 underline" to={`/r/lead/${r.possibleDuplicateOf}`}>another lead</Link>.</>, fields: [{ name: 'decision', label: 'Decision', type: 'select', required: true, options: [['not_duplicate', 'Not a duplicate'], ['merged', 'Duplicate — merged into the other lead']] }, { name: 'note', label: 'Note', type: 'textarea' }] })}>Review duplicate</Button>
      )}
      {open && (can('lead.update_own', 'lead.update_all')) && (
        <Button onClick={() => p.openAction({
          title: 'Edit lead', method: 'patch', path: `/api/leads/${r.id}`, extra: { version: r.version }, initial: r, success: 'Lead updated', wide: true, fields: [
            { name: 'customerName', label: 'Customer name', required: true }, { name: 'mobile', label: 'Mobile', type: 'tel', required: true }, { name: 'email', label: 'Email', type: 'email' },
            { name: 'buildingName', label: 'Building name' }, { name: 'siteAddress', label: 'Site address' }, { name: 'city', label: 'City' }, { name: 'state', label: 'State' }, { name: 'pincode', label: 'PIN code' },
            { name: 'elevatorCategory', label: 'Elevator category', type: 'picklist', list: 'elevator_category' }, { name: 'floors', label: 'Floors', type: 'number', step: '1' }, { name: 'liftsRequired', label: 'Lifts required', type: 'number', step: '1' },
            { name: 'estimatedBudget', label: 'Estimated budget', type: 'money' }, { name: 'priority', label: 'Priority', type: 'select', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['urgent', 'Urgent']] },
            { name: 'nextAction', label: 'Next action' }, { name: 'nextFollowUpAt', label: 'Next follow-up', type: 'datetime' }, { name: 'requirements', label: 'Requirements', type: 'textarea' },
          ],
        })}>Edit</Button>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Account
// ---------------------------------------------------------------------------
export function AccountActions(p: PanelProps) {
  const { can } = useAuth();
  const r = p.data.record;
  if (!can('account.update', 'account.create')) return null;
  return (
    <>
      <Button onClick={() => p.openAction({ title: 'Add contact', path: '/api/contacts', extra: { accountId: r.id }, success: 'Contact added', fields: [{ name: 'name', label: 'Name', required: true }, { name: 'designation', label: 'Designation' }, { name: 'mobile', label: 'Mobile', type: 'tel' }, { name: 'email', label: 'Email', type: 'email' }, { name: 'isPrimary', label: 'Primary contact', type: 'boolean' }] })}>Add contact</Button>
      <Button onClick={() => p.openAction({ title: 'Add site', path: '/api/sites', extra: { accountId: r.id }, success: 'Site added', fields: [{ name: 'name', label: 'Site name', required: true }, { name: 'address', label: 'Address', required: true, wide: true }, { name: 'city', label: 'City' }, { name: 'state', label: 'State' }, { name: 'pincode', label: 'PIN code' }, { name: 'buildingType', label: 'Building type', type: 'picklist', list: 'building_type' }, { name: 'floors', label: 'Floors', type: 'number', step: '1' }, { name: 'latitude', label: 'Latitude', type: 'number' }, { name: 'longitude', label: 'Longitude', type: 'number' }] })}>Add site</Button>
      <Button onClick={() => p.openAction({ title: 'Invite customer to portal', path: '/api/portal-users', success: 'Customer portal access created', intro: 'The contact receives access to this account’s quotations, projects, payments and service only.', fields: [{ name: 'contactId', label: 'Contact', type: 'ref', object: 'contact', filters: { accountId: r.id }, required: true }, { name: 'email', label: 'Login email', type: 'email', required: true }, { name: 'phone', label: 'Phone', type: 'tel' }] })}>Portal access</Button>
    </>
  );
}

// ---------------------------------------------------------------------------
// Opportunity: survey, quotation, partner invitation, comparison & selection, project
// ---------------------------------------------------------------------------
export function OpportunityActions(p: PanelProps) {
  const { can } = useAuth();
  const nav = useNavigate();
  const r = p.data.record;
  const [builder, setBuilder] = useState(false);
  const meta = useMeta();
  const closed = r.stage === 'closed_lost';
  return (
    <>
      {can('survey.request') && !closed && <Button onClick={() => p.openAction({ title: 'Request site survey', path: '/api/surveys', extra: { opportunityId: r.id, siteId: r.siteId }, success: 'Survey requested', fields: [{ name: 'notes', label: 'Instructions for the surveyor', type: 'textarea' }] }, (s) => s?.id && nav(`/r/survey/${s.id}`))}>Request survey</Button>}
      {can('quotation.create') && <Button onClick={() => setBuilder(true)}>New quotation</Button>}
      {can('proposal.invite') && <Button onClick={() => nav(`/opportunities/${r.id}/partners`)}>Invite partners</Button>}
      {can('proposal.read_all') && <Button onClick={() => nav(`/opportunities/${r.id}/compare`)}>Compare proposals</Button>}
      {can('project.create') && r.acceptedQuotationId && r.selectedPartnerId && (
        <Button variant="primary" onClick={() => p.openAction({
          title: 'Create project', path: '/api/projects', success: 'Project created', extra: { quotationId: r.acceptedQuotationId },
          intro: 'Creates the delivery project from the accepted quotation and the selected partner proposal, with milestones and payment schedule from configuration.',
          fields: [
            { name: 'partnerProposalId', label: 'Selected partner proposal', type: 'ref', object: 'partner_proposal', filters: { opportunityId: r.id, status: 'selected' }, required: true },
            { name: 'projectManagerId', label: 'Project manager', type: 'user', role: 'project_manager', required: true },
            { name: 'name', label: 'Project name (optional)' }, { name: 'startTarget', label: 'Target start', type: 'date', required: true }, { name: 'targetCompletion', label: 'Target completion', type: 'date' },
          ],
        }, (proj) => proj?.id && nav(`/r/project/${proj.id}`))}>Create project</Button>
      )}
      {can('opportunity.update') && <Button onClick={() => p.openAction({ title: 'Edit opportunity', method: 'patch', path: `/api/opportunities/${r.id}`, extra: { version: r.version }, initial: r, success: 'Opportunity updated', fields: [{ name: 'name', label: 'Name' }, { name: 'amount', label: 'Expected value', type: 'money' }, { name: 'expectedCloseDate', label: 'Expected close', type: 'date' }, { name: 'probability', label: 'Probability %', type: 'number', step: '1' }, { name: 'elevatorCategory', label: 'Elevator category', type: 'picklist', list: 'elevator_category' }, { name: 'liftsRequired', label: 'Lifts', type: 'number', step: '1' }] })}>Edit</Button>}
      {builder && <QuotationBuilder open={builder} onClose={() => setBuilder(false)} onSaved={(q) => q?.id && nav(`/r/quotation/${q.id}`)}
        init={{ mode: 'create', opportunityId: r.id, siteId: r.siteId, title: `${r.name}`, canViewCost: can('quotation.view_cost') && !!meta.data } as BuilderInit} />}
    </>
  );
}

export function InvitePartnersPage({ id }: { id: string }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['eligible', id], queryFn: () => api.get<{ site: any; elevatorCategory: string | null; rows: any[] }>(`/api/opportunities/${id}/eligible-partners`) });
  const quotes = useQuery({ queryKey: ['opp-quotes', id], queryFn: () => api.get<{ rows: any[] }>('/api/records/quotation', { 'f.opportunityId': id, pageSize: 50 }) });
  const [sel, setSel] = useState<string[]>([]);
  const [due, setDue] = useState('');
  const [note, setNote] = useState('');
  const [quotationId, setQuotationId] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.post<{ rows: any[] }>('/api/proposals/invite', { opportunityId: id, partnerIds: sel, responseDueAt: due ? `${due}:00+05:30` : null, note: note || null, quotationId: quotationId || null });
      await qc.invalidateQueries();
      toast('success', `${r.rows.length} invitation(s) sent`);
      nav(`/r/opportunity/${id}`);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data!;
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <Link to={`/r/opportunity/${id}`} className="text-sm text-slate-600 hover:text-slate-900">← Back to opportunity</Link>
        <h1 className="mt-1 text-xl font-semibold">Invite licensed partners</h1>
        <p className="text-sm text-slate-600">Site: {d.site ? [d.site.city, d.site.state].filter(Boolean).join(', ') : 'not recorded'} · Category: {humanize(d.elevatorCategory) || 'not recorded'}. Only active partners are listed; eligibility is checked against verified documents, service area and capability.</p>
      </div>
      <ErrorBox error={err} />
      <Card title="Active partners" bodyClass="p-0">
        <DataTable rows={d.rows} empty="No active partners" columns={[
          { key: 'sel', label: '', render: (r) => <input type="checkbox" aria-label={`Select ${r.companyName}`} disabled={!r.eligible} checked={sel.includes(r.id)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, r.id] : s.filter((x) => x !== r.id)))} /> },
          { key: 'companyName', label: 'Partner', render: (r) => <Link className="text-brand-700 hover:underline" to={`/r/partner/${r.id}`}>{r.companyName}</Link> },
          { key: 'city', label: 'Location', render: (r) => [r.city, r.state].filter(Boolean).join(', ') },
          { key: 'eligible', label: 'Eligibility', render: (r) => r.eligible ? <Badge tone="success">Eligible</Badge> : <div><Badge tone="danger">Not eligible</Badge><ul className="mt-1 list-disc pl-4 text-xs text-slate-600">{r.reasons.map((x: string) => <li key={x}>{x}</li>)}</ul></div> },
        ]} />
      </Card>
      <Card title="Invitation">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block"><span className="label">Response due</span><input type="datetime-local" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></label>
          <label className="block"><span className="label">Share quotation scope (optional)</span><select className="input" value={quotationId} onChange={(e) => setQuotationId(e.target.value)}><option value="">None</option>{quotes.data?.rows.map((x) => <option key={x.id} value={x.id}>{x._title}</option>)}</select></label>
          <label className="block sm:col-span-2"><span className="label">Note to partners</span><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} /></label>
        </div>
        <p className="mt-2 text-xs text-slate-500">Partners see the scope and site location (city/state) only. Customer identity, contact details and AIEC pricing are not shared before selection.</p>
        <div className="mt-3 flex justify-end"><Button variant="primary" disabled={!sel.length} loading={busy} onClick={send}>Send {sel.length || ''} invitation{sel.length === 1 ? '' : 's'}</Button></div>
      </Card>
    </div>
  );
}

export function ComparePage({ id }: { id: string }) {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['compare', id], queryFn: () => api.get<any>(`/api/opportunities/${id}/proposals/compare`) });
  const [spec, setSpec] = useState<any>(null);
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data;
  const rows = d.proposals as any[];
  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div>
        <Link to={`/r/opportunity/${id}`} className="text-sm text-slate-600 hover:text-slate-900">← Back to opportunity</Link>
        <h1 className="mt-1 text-xl font-semibold">Compare partner proposals · {d.opportunity.number}</h1>
        <p className="text-sm text-slate-600">Customer contract value (excl. tax): {d.contractNet != null ? formatINR(d.contractNet) : 'no accepted quotation yet'}. Selection requires a written justification and goes through approval.</p>
      </div>
      {!rows.length ? <EmptyState title="No proposals yet">Invite partners first.</EmptyState> : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead><tr><th className="th">Criterion</th>{rows.map((r) => <th key={r.id} className="th"><Link to={`/r/partner_proposal/${r.id}`} className="text-brand-700 hover:underline">{r.partnerName}</Link><div className="font-normal"><StatusBadge machine="partner_proposal" value={r.status} /></div></th>)}</tr></thead>
            <tbody>
              {[
                ['Partner price', (r: any) => formatINR(r.amount)],
                ['AIEC margin', (r: any) => r.aiecMargin != null ? <>{formatINR(r.aiecMargin)} <span className="text-slate-500">({formatBps(r.aiecMarginBps)})</span></> : '—'],
                ['Delivery / installation', (r: any) => r.deliveryWeeks ? `${r.deliveryWeeks} wk / ${r.installationWeeks} wk` : '—'],
                ['Warranty', (r: any) => r.warrantyMonths != null ? `${r.warrantyMonths} months` : '—'],
                ['Tier', (r: any) => r.tier ?? '—'],
                ['Eligible now', (r: any) => r.eligibleNow ? <Badge tone="success">Yes</Badge> : <div><Badge tone="danger">No</Badge><div className="text-xs text-slate-600">{r.eligibilityReasons.join('; ')}</div></div>],
                ['Compliance review', (r: any) => r.complianceReview ? <span className="text-xs">{['scopeComplete', 'documentsValid', 'technicalCompliant'].map((k) => `${humanize(k)}: ${r.complianceReview[k] ? 'yes' : 'no'}`).join(' · ')}</span> : 'Not reviewed'],
                ['On-time delivery', (r: any) => r.scorecard ? formatBps(r.scorecard.onTimeBps) : '—'],
                ['Inspection pass rate', (r: any) => r.scorecard ? formatBps(r.scorecard.inspectionPassBps) : '—'],
                ['Completed projects', (r: any) => r.scorecard?.completedProjects ?? '—'],
                ['Valid until', (r: any) => fmtDate(r.validUntil)],
              ].map(([label, fn]: any) => <tr key={label}><td className="td font-medium text-slate-600">{label}</td>{rows.map((r) => <td key={r.id} className="td">{fn(r)}</td>)}</tr>)}
              {can('proposal.select') && (
                <tr><td className="td" />{rows.map((r) => (
                  <td key={r.id} className="td">
                    {['submitted', 'shortlisted'].includes(r.status) && <Button size="sm" variant="primary" onClick={() => setSpec({ id: r.id, version: r.version, name: r.partnerName })}>Request selection</Button>}
                  </td>
                ))}</tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {spec && <SelectDialog spec={spec} onClose={() => setSpec(null)} />}
    </div>
  );
}

function SelectDialog({ spec, onClose }: { spec: { id: string; version: number; name: string }; onClose: () => void }) {
  const [j, setJ] = useState('');
  const [cust, setCust] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  const go = async () => {
    setBusy(true); setErr(null);
    try { await api.post(`/api/proposals/${spec.id}/request-selection`, { justification: j, customerChoice: cust, version: spec.version }); await qc.invalidateQueries(); toast('success', 'Selection sent for approval'); onClose(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="w-full max-w-lg rounded-lg bg-white p-4 shadow-xl">
        <h2 className="text-base font-semibold">Request selection of {spec.name}</h2>
        <div className="mt-3 space-y-3">
          <ErrorBox error={err} />
          <label className="block"><span className="label">Justification *</span><textarea className="input min-h-[100px]" value={j} onChange={(e) => setJ(e.target.value)} /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cust} onChange={(e) => setCust(e.target.checked)} /> Customer chose this partner</label>
        </div>
        <div className="mt-4 flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={go}>Send for approval</Button></div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Survey: schedule, field report (offline-capable), photo evidence, submit
// ---------------------------------------------------------------------------
export function SurveyActions(p: PanelProps) {
  const { can } = useAuth();
  const r = p.data.record;
  return (
    <>
      {can('survey.schedule') && ['scheduled', 'resurvey_required'].includes(r.status) && (
        <Button onClick={() => p.openAction({ title: r.surveyorId ? 'Reschedule survey' : 'Schedule survey', path: `/api/surveys/${r.id}/schedule`, extra: { version: r.version }, initial: r, success: 'Survey scheduled', fields: [{ name: 'surveyorId', label: 'Surveyor', type: 'user', role: 'surveyor', required: true }, { name: 'scheduledAt', label: 'Date & time', type: 'datetime', required: true }] })}>{r.surveyorId ? 'Reschedule' : 'Schedule'}</Button>
      )}
    </>
  );
}

const DEFAULT_MEASUREMENTS: [string, string, string][] = [
  ['shaft_width', 'Shaft width', 'mm'], ['shaft_depth', 'Shaft depth', 'mm'], ['pit_depth', 'Pit depth', 'mm'], ['headroom', 'Headroom / overhead', 'mm'],
  ['floor_height', 'Typical floor-to-floor height', 'mm'], ['travel', 'Total travel', 'mm'], ['door_opening', 'Door opening width', 'mm'],
];
const REPORT_FIELDS: [string, string][] = [
  ['structure', 'Building structure & shaft construction'], ['power', 'Power supply availability'], ['machineRoom', 'Machine room / equipment space'],
  ['access', 'Access route for material and installation'], ['constraints', 'Site constraints and risks'], ['recommendation', 'Recommended elevator configuration'],
];

export function SurveyPanel({ data }: PanelProps) {
  const r = data.record;
  const { me, can } = useAuth();
  const meta = useMeta();
  const qc = useQueryClient();
  const toast = useToast();
  const online = useOnline();
  const full = useQuery({ queryKey: ['survey-full', r.id], queryFn: () => api.get<{ survey: any; measurements: any[]; evidence: any[] }>(`/api/surveys/${r.id}/full`) });
  const editable = r.surveyorId === me?.user.id && can('survey.perform') && ['in_progress', 'resurvey_required'].includes(r.status);
  const [report, setReport] = useState<Record<string, string> | null>(null);
  const [meas, setMeas] = useState<{ key: string; label: string; value: string; unit: string; notes: string }[] | null>(null);
  const [readiness, setReadiness] = useState<string>('');
  const [obs, setObs] = useState('');
  const [geo, setGeo] = useState<{ lat: string; lng: string }>({ lat: '', lng: '' });
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [attest, setAttest] = useState('');

  if (full.isLoading) return <Spinner />;
  if (full.error) return <ErrorBox error={full.error} />;
  const f = full.data!;
  const rep = report ?? Object.fromEntries(REPORT_FIELDS.map(([k]) => [k, String(f.survey.report?.[k] ?? '')]));
  const ms = meas ?? (f.measurements.length ? f.measurements.map((m) => ({ key: m.key, label: m.label, value: m.value ?? '', unit: m.unit ?? '', notes: m.notes ?? '' })) : DEFAULT_MEASUREMENTS.map(([key, label, unit]) => ({ key, label, value: '', unit, notes: '' })));
  const rd = readiness || f.survey.readinessStatus || '';
  const ob = obs || f.survey.observations || '';
  const lat = geo.lat || (f.survey.latitude ?? ''); const lng = geo.lng || (f.survey.longitude ?? '');

  const payload = () => ({
    report: rep, measurements: ms.filter((m) => m.label).map((m) => ({ key: m.key, label: m.label, value: m.value === '' ? null : Number(m.value), unit: m.unit || null, notes: m.notes || null })),
    readinessStatus: rd || null, observations: ob || null, latitude: lat === '' ? null : Number(lat), longitude: lng === '' ? null : Number(lng),
  });
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      if (!online) { await saveSurveyOffline(r.id, r.version, payload()); toast('info', 'Saved on this device. It will sync when you are back online.'); }
      else { await api.put(`/api/surveys/${r.id}/report`, { ...payload(), version: r.version }); await qc.invalidateQueries(); toast('success', 'Survey report saved'); }
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const submit = async () => {
    setBusy(true); setErr(null);
    try { await api.post(`/api/surveys/${r.id}/submit`, { attestation: attest, version: r.version }); await qc.invalidateQueries(); toast('success', 'Survey submitted for review'); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const locate = () => navigator.geolocation?.getCurrentPosition((pos) => setGeo({ lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6) }), () => toast('error', 'Location permission was denied'));

  return (
    <div className="space-y-4">
      {!online && <Notice tone="warning">You are offline. Changes are stored on this device and pushed through Field Sync when the connection returns; conflicting edits are flagged, never overwritten.</Notice>}
      {!editable && r.status !== 'approved' && <Notice>{r.status === 'scheduled' ? 'The assigned surveyor starts the survey on site to record the report.' : 'Report is read-only in this status.'}</Notice>}
      <ErrorBox error={err} />
      <Card title="Measurements">
        <div className="space-y-2">
          {ms.map((m, i) => (
            <div key={i} className="grid grid-cols-12 gap-2">
              <input className="input col-span-4" value={m.label} disabled={!editable} aria-label="Measurement" onChange={(e) => setMeas(ms.map((x, n) => (n === i ? { ...x, label: e.target.value, key: x.key || e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '_') } : x)))} />
              <input className="input col-span-2 tabular-nums" inputMode="decimal" value={m.value} disabled={!editable} aria-label={`${m.label} value`} onChange={(e) => setMeas(ms.map((x, n) => (n === i ? { ...x, value: e.target.value } : x)))} />
              <input className="input col-span-1" value={m.unit} disabled={!editable} aria-label="Unit" onChange={(e) => setMeas(ms.map((x, n) => (n === i ? { ...x, unit: e.target.value } : x)))} />
              <input className="input col-span-4" placeholder="Notes" value={m.notes} disabled={!editable} aria-label="Notes" onChange={(e) => setMeas(ms.map((x, n) => (n === i ? { ...x, notes: e.target.value } : x)))} />
              {editable && <Button variant="ghost" aria-label="Remove" onClick={() => setMeas(ms.filter((_, n) => n !== i))}><Trash2 className="h-4 w-4" /></Button>}
            </div>
          ))}
          {editable && <Button size="sm" onClick={() => setMeas([...ms, { key: '', label: '', value: '', unit: 'mm', notes: '' }])}><Plus className="h-3.5 w-3.5" /> Add measurement</Button>}
        </div>
      </Card>
      <Card title="Site assessment">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {REPORT_FIELDS.map(([k, label]) => (
            <label key={k} className="block"><span className="label">{label}</span><textarea className="input min-h-[70px]" disabled={!editable} value={rep[k] ?? ''} onChange={(e) => setReport({ ...rep, [k]: e.target.value })} /></label>
          ))}
          <div><label className="label" htmlFor="sv-readiness">Site readiness</label>
            <select id="sv-readiness" className="input" disabled={!editable} value={rd} onChange={(e) => setReadiness(e.target.value)}>
              <option value="">Not assessed</option><option value="ready">Ready</option><option value="ready_with_conditions">Ready with conditions</option><option value="not_ready">Not ready</option>
            </select>
          </div>
          <div><span className="label">GPS location</span>
            <div className="flex gap-2"><input className="input" placeholder="Lat" aria-label="Latitude" value={lat} disabled={!editable} onChange={(e) => setGeo({ lat: e.target.value, lng: String(lng) })} /><input className="input" placeholder="Lng" aria-label="Longitude" value={lng} disabled={!editable} onChange={(e) => setGeo({ lat: String(lat), lng: e.target.value })} />{editable && <Button onClick={locate} aria-label="Use my location"><MapPin className="h-4 w-4" /></Button>}</div>
          </div>
          <label className="block sm:col-span-2"><span className="label">Observations</span><textarea className="input min-h-[80px]" disabled={!editable} value={ob} onChange={(e) => setObs(e.target.value)} /></label>
        </div>
        {editable && <div className="mt-3 flex justify-end"><Button variant="primary" loading={busy} onClick={save}>{online ? 'Save report' : 'Save on device'}</Button></div>}
      </Card>
      <Card title={`Photo evidence (${f.evidence.length})`} actions={editable && online && <SurveyPhotoUpload surveyId={r.id} />}>
        {!f.evidence.length ? <EmptyState title="No photographs yet">Each required photo category must be covered before submission.</EmptyState> : (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {f.evidence.map((e) => (
              <li key={e.id} className="rounded-md border border-slate-200 p-2 text-sm">
                <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => openDocument(e.documentId)}>{picklistLabel(meta.data, 'survey_photo_category', e.category)}</button>
                {e.caption && <div className="text-slate-600">{e.caption}</div>}
                <div className="text-xs text-slate-500">{fmtDateTime(e.capturedAt)}{e.latitude ? ` · ${e.latitude}, ${e.longitude}` : ''}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {editable && (
        <Card title="Submit for review">
          <label className="label" htmlFor="sv-attest">Attestation *</label>
          <input id="sv-attest" className="input" placeholder="I confirm these measurements and photographs were taken on site by me." value={attest} onChange={(e) => setAttest(e.target.value)} />
          <p className="mt-1 text-xs text-slate-500">The survey is a technical record for estimation. It is not a statutory safety or compliance certification.</p>
          <div className="mt-3 flex justify-end"><Button variant="primary" disabled={!online || !attest.trim()} loading={busy} onClick={submit}>Submit survey</Button></div>
        </Card>
      )}
      {f.survey.reviewComment && <Card title="Reviewer comment"><p className="whitespace-pre-wrap text-sm">{f.survey.reviewComment}</p></Card>}
    </div>
  );
}

function SurveyPhotoUpload({ surveyId }: { surveyId: string }) {
  const meta = useMeta();
  const qc = useQueryClient();
  const toast = useToast();
  const [cat, setCat] = useState('');
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const up = async (file: File) => {
    setBusy(true);
    const pos = await new Promise<GeolocationPosition | null>((res) => (navigator.geolocation ? navigator.geolocation.getCurrentPosition(res, () => res(null), { timeout: 4000 }) : res(null)));
    try {
      await api.upload(`/api/surveys/${surveyId}/evidence`, file, { category: cat, caption, capturedAt: new Date().toISOString(), latitude: pos?.coords.latitude.toFixed(6), longitude: pos?.coords.longitude.toFixed(6) });
      await qc.invalidateQueries(); toast('success', 'Photo added'); setCaption('');
    } catch (e: any) { toast('error', e.message); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select className="input w-auto" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Photo category"><option value="">Photo category…</option>{(meta.data?.picklists.survey_photo_category ?? []).map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select>
      <input className="input w-48" placeholder="Caption" value={caption} onChange={(e) => setCaption(e.target.value)} />
      <label className={`inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium ${!cat || busy ? 'pointer-events-none opacity-50' : ''}`}>
        {busy ? 'Uploading…' : 'Take / add photo'}<input type="file" accept="image/*" capture="environment" className="sr-only" disabled={!cat || busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) up(f); }} />
      </label>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Quotation
// ---------------------------------------------------------------------------
export function QuotationActions(p: PanelProps) {
  const { can, me } = useAuth();
  const r = p.data.record;
  const [builder, setBuilder] = useState(false);
  const full = useQuery({ queryKey: ['quote-full', r.id], queryFn: () => api.get<any>(`/api/quotations/${r.id}/full`) });
  const v = { version: r.version };
  const customer = me?.user.kind === 'customer';
  return (
    <>
      <a className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50" href={`/api/quotations/${r.id}/preview.pdf`} target="_blank" rel="noopener"><FileDown className="h-4 w-4" /> PDF</a>
      {r.status === 'draft' && can('quotation.edit') && full.data && <Button onClick={() => setBuilder(true)}>Edit draft</Button>}
      {r.status === 'draft' && can('quotation.submit') && <Button variant="primary" onClick={() => p.openAction({ title: 'Submit for review', path: `/api/quotations/${r.id}/submit`, extra: v, fields: [], intro: 'The estimation team reviews the quotation. Exceptions to discount, margin, value or advance thresholds are routed for approval automatically.', submitLabel: 'Submit', success: 'Submitted for review' })}>Submit for review</Button>}
      {r.status === 'under_review' && can('quotation.review') && <>
        <Button variant="primary" onClick={() => p.openAction({ title: 'Complete technical & commercial review', path: `/api/quotations/${r.id}/review`, extra: v, fields: [{ name: 'comment', label: 'Review comment', type: 'textarea' }], submitLabel: 'Mark reviewed', success: 'Review recorded' })}>Mark reviewed</Button>
        <Button onClick={() => p.openAction({ title: 'Request changes', path: `/api/quotations/${r.id}/request-changes`, extra: v, fields: [{ name: 'reason', label: 'What must change', type: 'textarea', required: true }], success: 'Returned to draft' })}>Request changes</Button>
      </>}
      {r.status === 'approved' && can('quotation.send') && <Button variant="primary" onClick={() => p.openAction({ title: 'Send to customer', path: `/api/quotations/${r.id}/send`, extra: v, fields: [], intro: 'Locks this version and makes it visible to the customer. Delivery by email/SMS happens only if messaging is configured; otherwise share the PDF yourself.', submitLabel: 'Send', success: 'Quotation sent' })}>Send to customer</Button>}
      {['sent', 'viewed', 'negotiation'].includes(r.status) && (can('quotation.record_decision') || customer) && <>
        <Button variant="primary" onClick={() => p.openAction({ title: 'Record acceptance', path: `/api/quotations/${r.id}/decision`, extra: { ...v, decision: 'accepted' }, fields: [{ name: 'acceptedBy', label: 'Accepted by (name)', required: true }, { name: 'note', label: 'Note / PO reference', type: 'textarea' }], submitLabel: 'Accept quotation', success: 'Quotation accepted' })}>Accept</Button>
        <Button variant="danger" onClick={() => p.openAction({ title: 'Record rejection', path: `/api/quotations/${r.id}/decision`, extra: { ...v, decision: 'rejected' }, danger: true, fields: [{ name: 'note', label: 'Reason', type: 'textarea', required: true }], submitLabel: 'Reject quotation', success: 'Rejection recorded' })}>Reject</Button>
      </>}
      {['sent', 'viewed', 'negotiation', 'rejected', 'approved', 'expired'].includes(r.status) && can('quotation.edit') && <Button onClick={() => p.openAction({ title: 'Create revision', path: `/api/quotations/${r.id}/revise`, extra: v, fields: [{ name: 'changeSummary', label: 'What changes in this revision', type: 'textarea', required: true }], success: 'New draft revision created' })}>Revise</Button>}
      {builder && full.data && <QuotationBuilder open onClose={() => setBuilder(false)} onSaved={() => {}} init={{ mode: 'edit', quotationId: r.id, version: r.version, current: full.data.current, title: r.title, surveyId: r.surveyId, siteId: r.siteId, validUntil: r.validUntil, canViewCost: full.data.canViewCost }} />}
    </>
  );
}

export function QuotationPanel({ data }: PanelProps) {
  const r = data.record;
  const meta = useMeta();
  const q = useQuery({ queryKey: ['quote-full', r.id], queryFn: () => api.get<any>(`/api/quotations/${r.id}/full`) });
  const [vn, setVn] = useState<number | null>(null);
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data;
  if (!d.current) return <EmptyState title="No version available yet" />;
  const v = d.versions.find((x: any) => x.versionNo === vn) ?? d.current;
  const s = v.specs ?? {};
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-slate-600">Version</span>
        <select className="input w-auto" value={v.versionNo} onChange={(e) => setVn(Number(e.target.value))}>{d.versions.map((x: any) => <option key={x.id} value={x.versionNo}>v{x.versionNo} · {humanize(x.status)}{x.lockedAt ? ' (locked)' : ''}</option>)}</select>
        {v.changeSummary && <span className="text-slate-600">— {v.changeSummary}</span>}
      </div>
      {v.approvalExceptions?.length > 0 && (
        <Notice tone="warning"><div className="font-medium">Approval required</div><ul className="list-disc pl-4">{v.approvalExceptions.map((e: any, i: number) => <li key={i}>{e.message ?? humanize(e.type)}</li>)}</ul></Notice>
      )}
      <Card title="Specification">
        <KeyValues cols={4} items={[
          { label: 'Category', value: picklistLabel(meta.data, 'elevator_category', s.elevatorCategory) }, { label: 'Floors / stops', value: s.floors ? `${s.floors} / ${s.stops}` : null },
          { label: 'Lifts', value: s.liftCount }, { label: 'Capacity', value: s.capacityKg ? `${s.capacityKg} kg${s.passengers ? ` · ${s.passengers} persons` : ''}` : null },
          { label: 'Speed', value: s.speedMps ? `${s.speedMps} m/s` : null }, { label: 'Doors', value: s.doorConfiguration }, { label: 'Operation', value: s.operation }, { label: 'Finish', value: s.finish },
        ]} />
      </Card>
      <Card title="Line items" bodyClass="p-0">
        <DataTable rows={v.items} columns={[
          { key: 'description', label: 'Description' }, { key: 'qty', label: 'Qty', align: 'right', render: (i) => `${Number(i.qty)} ${i.unit ?? ''}` },
          { key: 'unitPrice', label: 'Unit price', align: 'right', render: (i) => formatINR(i.unitPrice) },
          ...(d.canViewCost ? [{ key: 'unitCost', label: 'Unit cost', align: 'right' as const, render: (i: any) => formatINR(i.unitCost) }] : []),
          { key: 'lineDiscount', label: 'Discount', align: 'right', render: (i) => formatINR(i.lineDiscount) }, { key: 'taxRateBps', label: 'GST', align: 'right', render: (i) => formatBps(i.taxRateBps) },
          { key: 'total', label: 'Total', align: 'right', render: (i) => formatINR(i.total) },
        ]} />
        <dl className="ml-auto grid w-72 grid-cols-2 gap-1 p-4 text-sm">
          <dt className="text-slate-600">Subtotal</dt><dd className="text-right tabular-nums">{formatINR(v.subtotal)}</dd>
          <dt className="text-slate-600">Discounts</dt><dd className="text-right tabular-nums">{formatINR(v.discountTotal)}</dd>
          <dt className="text-slate-600">GST</dt><dd className="text-right tabular-nums">{formatINR(v.taxTotal)}</dd>
          <dt className="font-semibold">Grand total</dt><dd className="text-right font-semibold tabular-nums">{formatINR(v.grandTotal)}</dd>
          {d.canViewCost && <><dt className="text-slate-600">Margin</dt><dd className="text-right tabular-nums">{formatBps(v.marginBps)}</dd></>}
        </dl>
      </Card>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Payment schedule" bodyClass="p-0"><DataTable rows={(v.paymentSchedule ?? []).map((m: any, i: number) => ({ ...m, id: String(i) }))} columns={[{ key: 'name', label: 'Milestone' }, { key: 'percentageBps', label: 'Share', align: 'right', render: (m) => formatBps(m.percentageBps) }, { key: 'amt', label: 'Amount', align: 'right', render: (m) => formatINR(Math.round((v.grandTotal * m.percentageBps) / 10000)) }, { key: 'dueDays', label: 'Due after', align: 'right', render: (m) => `${m.dueDays} days` }]} /></Card>
        <Card title="Terms"><KeyValues cols={2} items={['delivery', 'warranty', 'exclusions', 'commercial'].map((k) => ({ label: humanize(k), value: v.terms?.[k], wide: true }))} /></Card>
      </div>
    </div>
  );
}

