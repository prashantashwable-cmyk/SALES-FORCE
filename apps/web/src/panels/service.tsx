import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatINR, fmtDate, fmtDateTime, todayIST } from '../lib/format';
import { Button, Card, DataTable, ErrorBox, KeyValues, Spinner, StatusBadge } from '../components/ui';
import type { PanelProps } from '../pages/RecordPage';

const CONTRACT_TYPES: [string, string][] = [['warranty', 'Warranty'], ['amc_comprehensive', 'AMC — comprehensive'], ['amc_non_comprehensive', 'AMC — non-comprehensive']];
const PRIORITIES: [string, string][] = [['critical', 'Critical (passenger trapped / unsafe)'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']];

function newCaseSpec(assetId: string) {
  return { title: 'Report a service issue', path: '/api/service-cases', extra: { assetId }, initial: { priority: 'medium' }, success: 'Service case created', fields: [
    { name: 'category', label: 'Category', type: 'picklist' as const, list: 'complaint_category', required: true },
    { name: 'priority', label: 'Priority', type: 'select' as const, options: PRIORITIES },
    { name: 'description', label: 'What is happening', type: 'textarea' as const, required: true },
  ] };
}

// ---------------------------------------------------------------------------
// Asset (installed elevator)
// ---------------------------------------------------------------------------
export function AssetActions(p: PanelProps) {
  const { can, me } = useAuth();
  const r = p.data.record;
  return (
    <>
      {(can('service.create') || me?.user.kind === 'customer') && <Button variant="primary" onClick={() => p.openAction(newCaseSpec(r.id), (c) => c?.id && p.navigate(`/r/service_case/${c.id}`))}>Report issue</Button>}
      {can('contract.manage') && <Button onClick={() => p.openAction({
        title: 'New maintenance contract', path: '/api/contracts', extra: { assetId: r.id }, wide: true, success: 'Contract created (draft)',
        initial: { type: 'amc_comprehensive', startDate: todayIST(), visitsPerYear: '12', renewalNoticeDays: '60', responseSlaHours: '24', resolutionSlaHours: '72', partnerId: r.maintenancePartnerId },
        intro: 'Preventive visits are scheduled automatically when the contract is activated.',
        fields: [
          { name: 'type', label: 'Type', type: 'select', options: CONTRACT_TYPES }, { name: 'partnerId', label: 'Maintenance partner', type: 'ref', object: 'partner', filters: { status: 'active' } },
          { name: 'startDate', label: 'Start', type: 'date', required: true }, { name: 'endDate', label: 'End', type: 'date', required: true },
          { name: 'contractValue', label: 'Contract value (₹, before tax)', type: 'money' }, { name: 'visitsPerYear', label: 'Preventive visits per year', type: 'number', step: '1' },
          { name: 'responseSlaHours', label: 'Response SLA (hours)', type: 'number', step: '1' }, { name: 'resolutionSlaHours', label: 'Resolution SLA (hours)', type: 'number', step: '1' },
          { name: 'renewalNoticeDays', label: 'Renewal reminder (days before end)', type: 'number', step: '1' }, { name: 'coverage', label: 'Coverage & exclusions', type: 'textarea' },
        ],
      }, (c) => c?.id && p.navigate(`/r/maintenance_contract/${c.id}`))}>New contract</Button>}
    </>
  );
}

export function AssetPanel({ data }: PanelProps) {
  const r = data.record;
  const q = useQuery({ queryKey: ['asset-history', r.id], queryFn: () => api.get<any>(`/api/assets/${r.id}/history`) });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data;
  return (
    <div className="space-y-4">
      <KeyValues items={[{ label: 'Current coverage', value: d.coverage ? `${d.coverage.number} · ${d.coverage.type.replace(/_/g, ' ')} until ${fmtDate(d.coverage.endDate)}` : 'Not covered — no active warranty or AMC' }]} />
      <Card title="Service history" bodyClass="p-0">
        <DataTable rows={d.cases} empty="No service cases" columns={[
          { key: 'number', label: 'Case', render: (c) => <Link className="text-brand-700 hover:underline" to={`/r/service_case/${c.id}`}>{c.number}</Link> },
          { key: 'category', label: 'Category', render: (c) => c.category.replace(/_/g, ' ') }, { key: 'priority', label: 'Priority', render: (c) => <StatusBadge value={c.priority} /> },
          { key: 'status', label: 'Status', render: (c) => <StatusBadge machine="service_case" value={c.status} /> }, { key: 'createdAt', label: 'Reported', render: (c) => fmtDateTime(c.createdAt) },
        ]} />
      </Card>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Visits" bodyClass="p-0"><DataTable rows={d.visits} empty="No visits" columns={[{ key: 'scheduledDate', label: 'Date', render: (v) => <Link className="text-brand-700 hover:underline" to={`/r/service_visit/${v.id}`}>{fmtDate(v.scheduledDate)}</Link> }, { key: 'visitType', label: 'Type' }, { key: 'status', label: 'Status', render: (v) => <StatusBadge value={v.status} /> }]} /></Card>
        <Card title="Contracts" bodyClass="p-0"><DataTable rows={d.contracts} empty="No contracts" columns={[{ key: 'number', label: 'Contract', render: (c) => <Link className="text-brand-700 hover:underline" to={`/r/maintenance_contract/${c.id}`}>{c.number}</Link> }, { key: 'type', label: 'Type', render: (c) => c.type.replace(/_/g, ' ') }, { key: 'endDate', label: 'Ends', render: (c) => fmtDate(c.endDate) }, { key: 'status', label: 'Status', render: (c) => <StatusBadge machine="maintenance_contract" value={c.status} /> }]} /></Card>
      </div>
    </div>
  );
}

export function ContractActions(p: PanelProps) {
  const { can } = useAuth();
  const r = p.data.record;
  return <>{['active', 'expiring', 'expired'].includes(r.status) && can('contract.manage') && <Button onClick={() => p.openAction({ title: 'Propose renewal', path: `/api/contracts/${r.id}/renew`, initial: { type: r.type, contractValue: r.contractValue != null ? (r.contractValue / 100).toFixed(2) : '' }, intro: `Current value ${formatINR(r.contractValue ?? 0)}. The renewal goes for approval and creates the next contract when approved.`, fields: [{ name: 'type', label: 'Type', type: 'select', options: CONTRACT_TYPES }, { name: 'startDate', label: 'New start', type: 'date' }, { name: 'endDate', label: 'New end', type: 'date' }, { name: 'contractValue', label: 'Renewal value (₹)', type: 'money', required: true }, { name: 'notes', label: 'Notes', type: 'textarea' }], success: 'Renewal proposed' })}>Propose renewal</Button>}</>;
}

// ---------------------------------------------------------------------------
// Service case & visits
// ---------------------------------------------------------------------------
export function ServiceCaseActions(p: PanelProps) {
  const { can, me } = useAuth();
  const r = p.data.record;
  const partnerAdmin = me?.user.kind === 'partner' && me.user.partnerRole === 'admin';
  const canWork = (me?.user.kind === 'internal' && can('service.assign')) || (me?.user.kind === 'partner' && can('service.execute'));
  return (
    <>
      {['new', 'reopened'].includes(r.status) && can('service.assign') && me?.user.kind === 'internal' && <Button variant="primary" onClick={() => p.openAction({ title: 'Assign to service partner', path: `/api/service-cases/${r.id}/assign`, extra: { version: r.version }, initial: { partnerId: r.assignedPartnerId }, intro: 'The partner admin dispatches a technician. SLA timers run from case creation.', fields: [{ name: 'partnerId', label: 'Partner', type: 'ref', object: 'partner', filters: { status: 'active' }, required: true }], success: 'Case assigned' })}>Assign partner</Button>}
      {partnerAdmin && ['assigned', 'accepted', 'in_progress', 'waiting_for_parts'].includes(r.status) && <Button onClick={() => p.openAction({ title: 'Dispatch technician', path: `/api/service-cases/${r.id}/dispatch`, fields: [{ name: 'technicianId', label: 'Technician', type: 'user', required: true }], success: 'Technician dispatched' })}>Dispatch technician</Button>}
      {r.status === 'in_progress' && canWork && <Button variant="primary" onClick={() => p.openAction({ title: 'Resolve case', path: `/api/service-cases/${r.id}/resolve`, extra: { version: r.version }, intro: 'Upload before/after photos and any replaced-part details in Documents.', fields: [{ name: 'resolution', label: 'What was found and done', type: 'textarea', required: true }], success: 'Case resolved' })}>Resolve</Button>}
      {['resolved', 'customer_confirmation'].includes(r.status) && (me?.user.kind === 'customer' || can('service.assign')) && <Button variant="primary" onClick={() => p.openAction({
        title: me?.user.kind === 'customer' ? 'Confirm the issue is fixed' : 'Close case', path: `/api/service-cases/${r.id}/close`, extra: { version: r.version }, success: 'Case closed',
        transform: (b) => (b.rating ? { ...b, rating: Number(b.rating) } : b),
        fields: me?.user.kind === 'customer'
          ? [{ name: 'rating', label: 'How satisfied are you?', type: 'select', required: true, options: [['5', '5 — Very satisfied'], ['4', '4'], ['3', '3'], ['2', '2'], ['1', '1 — Very dissatisfied']] }, { name: 'feedback', label: 'Comments', type: 'textarea' }]
          : [{ name: 'note', label: 'Closure note (e.g. customer confirmed by phone)', type: 'textarea', required: true }],
      })}>{me?.user.kind === 'customer' ? 'Confirm & rate' : 'Close'}</Button>}
    </>
  );
}

export function VisitActions(p: PanelProps) {
  const { can, me } = useAuth();
  const r = p.data.record;
  const partnerAdmin = me?.user.kind === 'partner' && me.user.partnerRole === 'admin';
  const canAssign = partnerAdmin || (me?.user.kind === 'internal' && can('service.assign'));
  const canComplete = can('service.execute') && (r.technicianId === me?.user.id || partnerAdmin);
  if (r.status !== 'scheduled') return null;
  return (
    <>
      {canAssign && <Button onClick={() => p.openAction({ title: 'Assign technician', path: `/api/visits/${r.id}/assign`, initial: { scheduledDate: r.scheduledDate, technicianId: r.technicianId }, fields: [{ name: 'technicianId', label: 'Technician', type: 'user', required: true, partnerId: me?.user.kind === 'internal' ? r.partnerId ?? undefined : undefined }, { name: 'scheduledDate', label: 'Date', type: 'date' }], success: 'Technician assigned' })}>Assign technician</Button>}
      {canComplete && <Button variant="primary" onClick={() => p.openAction({ title: 'Complete visit', path: `/api/visits/${r.id}/complete`, extra: { version: r.version }, intro: 'Attach the signed service report and photos in Documents.', fields: [{ name: 'report', label: 'Visit report', type: 'textarea', required: true }], success: 'Visit completed' })}>Complete visit</Button>}
    </>
  );
}
