import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useMeta, humanize, picklistLabel } from '../lib/meta';
import { formatINR, formatBps, fmtDate, fmtDateTime, rupeesToPaiseInput, todayIST } from '../lib/format';
import { Badge, Button, Card, DataTable, EmptyState, ErrorBox, KeyValues, Modal, Notice, Spinner, StatusBadge, useToast } from '../components/ui';
import type { PanelProps } from '../pages/RecordPage';

const useProfile = (id: string) => useQuery({ queryKey: ['partner-profile', id], queryFn: () => api.get<any>(`/api/partners/${id}/profile`) });

export function PartnerActions(p: PanelProps) {
  const { can } = useAuth();
  const r = p.data.record;
  const tiers = useQuery({ queryKey: ['tiers'], queryFn: () => api.get<{ rows: any[] }>('/api/partner-tiers'), enabled: can('partner.manage_tiers') });
  const v = { version: r.version };
  return (
    <>
      {r.status === 'verification_pending' && can('partner.verify') && <Button variant="primary" onClick={() => p.openAction({ title: 'Approve partner', path: `/api/partners/${r.id}/approve`, extra: v, intro: 'Approval confirms the submitted documents were verified by an authorised reviewer. It is not a statutory licence; the documents themselves are the evidence.', fields: [{ name: 'comment', label: 'Verification comment', type: 'textarea', required: true }], submitLabel: 'Approve', success: 'Partner approved' })}>Approve</Button>}
      {r.status === 'approved' && can('partner.verify') && <Button variant="primary" onClick={() => p.openAction({ title: 'Activate partner', path: `/api/partners/${r.id}/activate`, extra: v, intro: 'Active partners can be invited to quote. Activation is refused while required documents are missing or expired.', fields: [{ name: 'comment', label: 'Comment', type: 'textarea' }], submitLabel: 'Activate', success: 'Partner activated' })}>Activate</Button>}
      {can('partner.manage_tiers') && ['active', 'approved'].includes(r.status) && <Button onClick={() => p.openAction({ title: 'Assign tier', path: `/api/partners/${r.id}/tier`, success: 'Tier assigned', fields: [{ name: 'tierId', label: 'Tier', type: 'select', required: true, options: (tiers.data?.rows ?? []).map((t) => [t.id, t.name]) }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }] })}>Assign tier</Button>}
      {can('partner.agreements') && <Button onClick={() => p.openAction({ title: 'New partner agreement', path: `/api/partners/${r.id}/agreements`, success: 'Agreement drafted', initial: { collectionMode: 'aiec_collects' }, fields: [{ name: 'title', label: 'Title', required: true }, { name: 'startDate', label: 'Start', type: 'date', required: true }, { name: 'endDate', label: 'End', type: 'date' }, { name: 'collectionMode', label: 'Who collects from customer', type: 'select', options: [['aiec_collects', 'AIEC collects; pays partner'], ['partner_collects', 'Partner collects; pays AIEC commission']] }, { name: 'notes', label: 'Notes', type: 'textarea' }] })}>New agreement</Button>}
      {can('partner.onboard') && <Button onClick={() => p.openAction({ title: 'Edit partner', method: 'patch', path: `/api/partners/${r.id}`, extra: v, initial: r, success: 'Partner updated', wide: true, fields: [
        { name: 'companyName', label: 'Company name' }, { name: 'contactPerson', label: 'Contact person' }, { name: 'phone', label: 'Phone', type: 'tel' }, { name: 'email', label: 'Email', type: 'email' },
        { name: 'registeredAddress', label: 'Registered address', wide: true }, { name: 'city', label: 'City' }, { name: 'state', label: 'State' }, { name: 'pincode', label: 'PIN code' }, { name: 'gstin', label: 'GSTIN' },
        { name: 'experienceYears', label: 'Years of experience', type: 'number', step: '1' }, { name: 'installationCapacityPerMonth', label: 'Installations per month', type: 'number', step: '1' },
        { name: 'relationshipManagerId', label: 'Relationship manager', type: 'user' }, { name: 'insuranceInfo', label: 'Insurance details', type: 'textarea' },
      ] })}>Edit</Button>}
    </>
  );
}

export function PartnerPanel({ data }: PanelProps) {
  const r = data.record;
  const { can, me } = useAuth();
  const meta = useMeta();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useProfile(r.id);
  const users = useQuery({ queryKey: ['partner-users', r.id], queryFn: () => api.get<{ rows: any[] }>(`/api/partners/${r.id}/users`) });
  const [docOpen, setDocOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [review, setReview] = useState<any>(null);
  const [areas, setAreas] = useState<any[] | null>(null);
  const [caps, setCaps] = useState<any[] | null>(null);
  const [err, setErr] = useState<unknown>(null);
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data;
  const internal = me?.user.kind === 'internal';
  const isAdmin = me?.user.kind === 'partner' && me.user.partnerRole === 'admin';
  const canEditProfile = can('partner.onboard') || isAdmin;
  const ar = areas ?? d.areas.map((a: any) => ({ state: a.state, city: a.city ?? '', pincodePrefix: a.pincodePrefix ?? '' }));
  const cp = caps ?? d.capabilities.map((c: any) => ({ elevatorCategory: c.elevatorCategory, maxFloors: c.maxFloors ?? '', maxCapacityKg: c.maxCapacityKg ?? '', canInstall: c.canInstall, canMaintain: c.canMaintain }));
  const saveAreas = async () => { setErr(null); try { await api.put(`/api/partners/${r.id}/service-areas`, { areas: ar.map((a: any) => ({ state: a.state, city: a.city || null, pincodePrefix: a.pincodePrefix || null })) }); await qc.invalidateQueries(); setAreas(null); toast('success', 'Service areas saved'); } catch (e) { setErr(e); } };
  const saveCaps = async () => { setErr(null); try { await api.put(`/api/partners/${r.id}/capabilities`, { capabilities: cp.map((c: any) => ({ elevatorCategory: c.elevatorCategory, maxFloors: c.maxFloors === '' ? null : Number(c.maxFloors), maxCapacityKg: c.maxCapacityKg === '' ? null : Number(c.maxCapacityKg), canInstall: c.canInstall, canMaintain: c.canMaintain })) }); await qc.invalidateQueries(); setCaps(null); toast('success', 'Capabilities saved'); } catch (e) { setErr(e); } };

  return (
    <div className="space-y-4">
      <ErrorBox error={err} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title="Document readiness">
          <div className="text-2xl font-semibold tabular-nums">{Math.round(d.docStatus.completeness * 100)}%</div>
          <div className="text-xs text-slate-500">of required documents verified and in date</div>
          {d.docStatus.missing.length > 0 && <div className="mt-2 text-sm"><span className="font-medium">Missing:</span> {d.docStatus.missing.map((m: string) => picklistLabel(meta.data, 'partner_document_type', m)).join(', ')}</div>}
          {d.docStatus.expired.length > 0 && <div className="mt-1 text-sm text-red-700"><span className="font-medium">Expired:</span> {d.docStatus.expired.map((m: string) => picklistLabel(meta.data, 'partner_document_type', m)).join(', ')}</div>}
        </Card>
        <Card title="Tier">{d.tier ? <><div className="text-lg font-semibold">{d.tier.name}</div><div className="text-sm text-slate-600">{d.tier.description}</div></> : <span className="text-sm text-slate-500">Not assigned</span>}</Card>
        <Card title="Performance scorecard">
          {d.scorecard ? <KeyValues cols={2} items={[
            { label: 'Completed projects', value: d.scorecard.completedProjects }, { label: 'On-time delivery', value: formatBps(d.scorecard.onTimeBps) },
            { label: 'Inspection pass rate', value: formatBps(d.scorecard.inspectionPassBps) }, { label: 'Rework rate', value: formatBps(d.scorecard.reworkBps) },
            { label: 'Complaints / asset', value: formatBps(d.scorecard.complaintBps) }, { label: 'Milestones on time', value: formatBps(d.scorecard.milestoneComplianceBps) },
          ]} /> : <span className="text-sm text-slate-500">Not available</span>}
          {d.scorecard && <p className="mt-2 text-xs text-slate-500">Based on {d.scorecard.sample.inspections} inspections, {d.scorecard.sample.workOrders} work orders and {d.scorecard.sample.milestones} milestones.</p>}
        </Card>
      </div>
      <Card title="Registration & licence documents" bodyClass="p-0" actions={canEditProfile && <Button size="sm" onClick={() => setDocOpen(true)}><Plus className="h-3.5 w-3.5" /> Add document</Button>}>
        <DataTable rows={d.documents} empty="No documents submitted" columns={[
          { key: 'docType', label: 'Document', render: (x) => picklistLabel(meta.data, 'partner_document_type', x.docType) },
          { key: 'referenceNumber', label: 'Reference' }, { key: 'expiresOn', label: 'Expires', render: (x) => fmtDate(x.expiresOn) },
          { key: 'status', label: 'Status', render: (x) => <StatusBadge value={x.status} /> }, { key: 'remarks', label: 'Remarks', render: (x) => x.remarks ?? '' },
          { key: 'act', label: '', render: (x) => can('partner.verify') && x.status === 'pending' ? <Button size="sm" onClick={() => setReview(x)}>Review</Button> : null },
        ]} />
      </Card>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Service areas" actions={canEditProfile && (areas ? <Button size="sm" variant="primary" onClick={saveAreas}>Save areas</Button> : <Button size="sm" onClick={() => setAreas(ar)}>Edit</Button>)}>
          {areas ? (
            <div className="space-y-2">
              {ar.map((a: any, i: number) => (
                <div key={i} className="grid grid-cols-12 gap-2">
                  <input className="input col-span-4" placeholder="State" value={a.state} onChange={(e) => setAreas(ar.map((x: any, n: number) => (n === i ? { ...x, state: e.target.value } : x)))} />
                  <input className="input col-span-4" placeholder="City (blank = whole state)" value={a.city} onChange={(e) => setAreas(ar.map((x: any, n: number) => (n === i ? { ...x, city: e.target.value } : x)))} />
                  <input className="input col-span-3" placeholder="PIN prefix" value={a.pincodePrefix} onChange={(e) => setAreas(ar.map((x: any, n: number) => (n === i ? { ...x, pincodePrefix: e.target.value } : x)))} />
                  <Button variant="ghost" aria-label="Remove" onClick={() => setAreas(ar.filter((_: any, n: number) => n !== i))}><Trash2 className="h-4 w-4" /></Button>
                </div>
              ))}
              <Button size="sm" onClick={() => setAreas([...ar, { state: '', city: '', pincodePrefix: '' }])}><Plus className="h-3.5 w-3.5" /> Add area</Button>
            </div>
          ) : !ar.length ? <EmptyState title="No service areas" /> : <ul className="space-y-1 text-sm">{ar.map((a: any, i: number) => <li key={i}>{[a.city || 'All cities', a.state].join(', ')}{a.pincodePrefix ? ` · PIN ${a.pincodePrefix}*` : ''}</li>)}</ul>}
        </Card>
        <Card title="Capabilities" actions={canEditProfile && (caps ? <Button size="sm" variant="primary" onClick={saveCaps}>Save capabilities</Button> : <Button size="sm" onClick={() => setCaps(cp)}>Edit</Button>)}>
          {caps ? (
            <div className="space-y-2">
              {cp.map((c: any, i: number) => (
                <div key={i} className="grid grid-cols-12 items-center gap-2">
                  <select className="input col-span-4" value={c.elevatorCategory} onChange={(e) => setCaps(cp.map((x: any, n: number) => (n === i ? { ...x, elevatorCategory: e.target.value } : x)))}><option value="">Category…</option>{(meta.data?.picklists.elevator_category ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                  <input className="input col-span-2" placeholder="Max floors" value={c.maxFloors} onChange={(e) => setCaps(cp.map((x: any, n: number) => (n === i ? { ...x, maxFloors: e.target.value } : x)))} />
                  <input className="input col-span-2" placeholder="Max kg" value={c.maxCapacityKg} onChange={(e) => setCaps(cp.map((x: any, n: number) => (n === i ? { ...x, maxCapacityKg: e.target.value } : x)))} />
                  <label className="col-span-1 text-xs"><input type="checkbox" checked={c.canInstall} onChange={(e) => setCaps(cp.map((x: any, n: number) => (n === i ? { ...x, canInstall: e.target.checked } : x)))} /> Install</label>
                  <label className="col-span-2 text-xs"><input type="checkbox" checked={c.canMaintain} onChange={(e) => setCaps(cp.map((x: any, n: number) => (n === i ? { ...x, canMaintain: e.target.checked } : x)))} /> Maintain</label>
                  <Button variant="ghost" aria-label="Remove" onClick={() => setCaps(cp.filter((_: any, n: number) => n !== i))}><Trash2 className="h-4 w-4" /></Button>
                </div>
              ))}
              <Button size="sm" onClick={() => setCaps([...cp, { elevatorCategory: '', maxFloors: '', maxCapacityKg: '', canInstall: true, canMaintain: false }])}><Plus className="h-3.5 w-3.5" /> Add capability</Button>
            </div>
          ) : !cp.length ? <EmptyState title="No capabilities recorded" /> : <ul className="space-y-1 text-sm">{cp.map((c: any, i: number) => <li key={i}>{picklistLabel(meta.data, 'elevator_category', c.elevatorCategory)}{c.maxFloors ? ` · up to ${c.maxFloors} floors` : ''}{c.maxCapacityKg ? ` · ${c.maxCapacityKg} kg` : ''} · {[c.canInstall && 'installation', c.canMaintain && 'maintenance'].filter(Boolean).join(' & ')}</li>)}</ul>}
        </Card>
      </div>
      <Card title="Partner users" bodyClass="p-0" actions={(can('partner.onboard') || (isAdmin && can('partner_portal.users'))) && <Button size="sm" onClick={() => setUserOpen(true)}><Plus className="h-3.5 w-3.5" /> Add user</Button>}>
        {users.isLoading ? <Spinner /> : users.error ? <div className="p-3"><ErrorBox error={users.error} /></div> : <DataTable rows={users.data!.rows} empty="No users" columns={[{ key: 'name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'partnerRole', label: 'Role', render: (u) => humanize(u.partnerRole) }, { key: 'status', label: 'Status', render: (u) => <StatusBadge value={u.status ?? (u.active ? 'active' : 'disabled')} /> }]} />}
      </Card>
      {internal && d.verifications.length > 0 && (
        <Card title="Verification history" bodyClass="p-0">
          <DataTable rows={d.verifications} columns={[{ key: 'decidedAt', label: 'When', render: (x) => fmtDateTime(x.decidedAt) }, { key: 'step', label: 'Change', render: (x) => `${humanize(x.fromStatus)} → ${humanize(x.toStatus)}` }, { key: 'comment', label: 'Comment', render: (x) => x.comment ?? '' }]} />
        </Card>
      )}
      {docOpen && <PartnerDocDialog partnerId={r.id} onClose={() => setDocOpen(false)} />}
      {userOpen && <PartnerUserDialog partnerId={r.id} onClose={() => setUserOpen(false)} />}
      {review && <DocReviewDialog doc={review} onClose={() => setReview(null)} />}
    </div>
  );
}

function PartnerDocDialog({ partnerId, onClose }: { partnerId: string; onClose: () => void }) {
  const meta = useMeta();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ docType: '', referenceNumber: '', issuedOn: '', expiresOn: '' });
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      let documentId: string | null = null;
      if (file) documentId = (await api.upload<{ id: string }>(`/api/records/partner/${partnerId}/documents`, file, { category: 'partner_registration', expiresOn: f.expiresOn || undefined, reviewRequired: 'true' })).id;
      await api.post(`/api/partners/${partnerId}/documents`, { docType: f.docType, referenceNumber: f.referenceNumber || null, issuedOn: f.issuedOn || null, expiresOn: f.expiresOn || null, documentId, required: true });
      await qc.invalidateQueries(); toast('success', 'Document submitted for verification'); onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal title="Add registration document" open onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!f.docType || !file} onClick={save}>Submit</Button></>}>
      <div className="space-y-3">
        <ErrorBox error={err} />
        <label className="block"><span className="label">Document type *</span><select className="input" value={f.docType} onChange={(e) => setF({ ...f, docType: e.target.value })}><option value="">Select…</option>{(meta.data?.picklists.partner_document_type ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
        <div className="grid grid-cols-3 gap-3">
          <label className="block"><span className="label">Reference no.</span><input className="input" value={f.referenceNumber} onChange={(e) => setF({ ...f, referenceNumber: e.target.value })} /></label>
          <label className="block"><span className="label">Issued on</span><input type="date" className="input" value={f.issuedOn} onChange={(e) => setF({ ...f, issuedOn: e.target.value })} /></label>
          <label className="block"><span className="label">Expires on</span><input type="date" className="input" value={f.expiresOn} onChange={(e) => setF({ ...f, expiresOn: e.target.value })} /></label>
        </div>
        <label className="block"><span className="label">File (PDF or image) *</span><input type="file" accept="application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <p className="text-xs text-slate-500">An authorised AIEC reviewer verifies each document before it counts toward eligibility.</p>
      </div>
    </Modal>
  );
}

function DocReviewDialog({ doc, onClose }: { doc: any; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [remarks, setRemarks] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const decide = async (decision: 'verified' | 'rejected') => {
    setErr(null);
    try { await api.post(`/api/partner-documents/${doc.id}/review`, { decision, remarks: remarks || null, version: doc.version }); await qc.invalidateQueries(); toast('success', `Document ${decision}`); onClose(); } catch (e) { setErr(e); }
  };
  return (
    <Modal title="Review partner document" open onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" onClick={() => decide('rejected')}>Reject</Button><Button variant="primary" onClick={() => decide('verified')}>Mark verified</Button></>}>
      <div className="space-y-3">
        <ErrorBox error={err} />
        <KeyValues cols={2} items={[{ label: 'Type', value: humanize(doc.docType) }, { label: 'Reference', value: doc.referenceNumber }, { label: 'Issued', value: fmtDate(doc.issuedOn) }, { label: 'Expires', value: fmtDate(doc.expiresOn) }]} />
        {doc.documentId ? <Notice>Open the file from the partner’s Documents tab and check it against the issuing authority before verifying.</Notice> : <Notice tone="warning">No file is attached to this entry.</Notice>}
        <label className="block"><span className="label">Remarks</span><textarea className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} /></label>
      </div>
    </Modal>
  );
}

function PartnerUserDialog({ partnerId, onClose }: { partnerId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ name: '', email: '', phone: '', partnerRole: 'technician' });
  const [err, setErr] = useState<unknown>(null);
  const [res, setRes] = useState<any>(null);
  const save = async () => {
    setErr(null);
    try { const r = await api.post(`/api/partners/${partnerId}/users`, { ...f, phone: f.phone || null }); await qc.invalidateQueries(); toast('success', 'Partner user created'); setRes(r); } catch (e) { setErr(e); }
  };
  return (
    <Modal title="Add partner user" open onClose={onClose} footer={res ? <Button onClick={onClose}>Done</Button> : <><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Create user</Button></>}>
      {res ? (
        <Notice tone="success">User {res.email} created. {res.signIn}</Notice>
      ) : (
        <div className="space-y-3">
          <ErrorBox error={err} />
          <div className="grid grid-cols-2 gap-3">
            <label className="block"><span className="label">Name *</span><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label className="block"><span className="label">Email *</span><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
            <label className="block"><span className="label">Phone</span><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
            <label className="block"><span className="label">Role</span><select className="input" value={f.partnerRole} onChange={(e) => setF({ ...f, partnerRole: e.target.value })}><option value="technician">Technician / installation staff</option><option value="admin">Partner company admin</option></select></label>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Partner proposal
// ---------------------------------------------------------------------------
export function ProposalActions(p: PanelProps) {
  const { can, me } = useAuth();
  const r = p.data.record;
  const v = { version: r.version };
  const partner = me?.user.kind === 'partner';
  return (
    <>
      {partner && r.status === 'invited' && <Button variant="danger" onClick={() => p.openAction({ title: 'Decline invitation', path: `/api/proposals/${r.id}/decline`, extra: v, danger: true, fields: [{ name: 'reason', label: 'Reason', type: 'textarea', required: true }], success: 'Invitation declined' })}>Decline</Button>}
      {partner && ['submitted', 'shortlisted'].includes(r.status) && <Button variant="danger" onClick={() => p.openAction({ title: 'Withdraw proposal', path: `/api/proposals/${r.id}/withdraw`, extra: v, danger: true, fields: [{ name: 'reason', label: 'Reason', type: 'textarea', required: true }], success: 'Proposal withdrawn' })}>Withdraw</Button>}
      {can('proposal.read_all') && ['submitted', 'shortlisted'].includes(r.status) && <Button onClick={() => p.openAction({ title: 'Compliance review', path: `/api/proposals/${r.id}/compliance`, extra: v, initial: r.complianceReview ?? {}, success: 'Compliance review saved', fields: [{ name: 'scopeComplete', label: 'Scope of work is complete', type: 'boolean' }, { name: 'documentsValid', label: 'Partner documents valid for this job', type: 'boolean' }, { name: 'technicalCompliant', label: 'Technically compliant with the specification', type: 'boolean' }, { name: 'notes', label: 'Notes', type: 'textarea' }] })}>Compliance review</Button>}
      {can('proposal.select') && ['submitted', 'shortlisted', 'selection_pending'].includes(r.status) && <Button onClick={() => p.openAction({ title: r.sharedWithCustomer ? 'Stop sharing with customer' : 'Share with customer', path: `/api/proposals/${r.id}/share`, extra: { share: !r.sharedWithCustomer }, fields: [], intro: r.sharedWithCustomer ? 'The customer will no longer see this proposal.' : 'The customer sees the partner name, scope, timeline and warranty. Partner pricing and AIEC margin are never shown.', submitLabel: 'Confirm', success: 'Sharing updated' })}>{r.sharedWithCustomer ? 'Unshare' : 'Share with customer'}</Button>}
    </>
  );
}

export function ProposalPanel({ data }: PanelProps) {
  const r = data.record;
  const { me } = useAuth();
  const q = useQuery({ queryKey: ['brief', r.id], queryFn: () => api.get<any>(`/api/proposals/${r.id}/brief`) });
  const partner = me?.user.kind === 'partner';
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const b = q.data;
  return (
    <div className="space-y-4">
      <Card title="Requirement brief">
        <KeyValues cols={4} items={[
          { label: 'Opportunity', value: b.opportunity.number }, { label: 'Elevator category', value: humanize(b.opportunity.elevatorCategory) }, { label: 'Lifts', value: b.opportunity.liftsRequired },
          { label: 'Location', value: b.site ? [b.site.city, b.site.state].filter(Boolean).join(', ') : null }, { label: 'Building type', value: humanize(b.site?.buildingType) }, { label: 'Floors', value: b.site?.floors },
          { label: 'Response due', value: fmtDateTime(r.responseDueAt) }, ...(b.site?.address ? [{ label: 'Site address', value: b.site.address }] : []),
        ]} />
        {r.invitationNote && <p className="mt-3 whitespace-pre-wrap text-sm"><span className="font-medium">Note from AIEC: </span>{r.invitationNote}</p>}
        {b.specs && Object.keys(b.specs).length > 0 && <div className="mt-3"><div className="label">Specification</div><KeyValues cols={4} items={Object.entries(b.specs).filter(([, v]) => v !== null && v !== '').map(([k, v]) => ({ label: humanize(k), value: String(v) }))} /></div>}
        {b.scope?.length > 0 && <div className="mt-3"><div className="label">Scope items</div><ul className="list-disc pl-5 text-sm">{b.scope.map((s: any, i: number) => <li key={i}>{s.description}{s.qty ? ` × ${Number(s.qty)} ${s.unit ?? ''}` : ''}</li>)}</ul></div>}
      </Card>
      {partner && r.status === 'invited' ? <ProposalSubmitForm proposal={r} /> : r.submittedAt && (
        <Card title="Submitted proposal">
          <KeyValues cols={3} items={[
            { label: 'Price (excl. tax)', value: formatINR(r.amount) }, { label: 'Delivery', value: r.deliveryWeeks ? `${r.deliveryWeeks} weeks` : null }, { label: 'Installation', value: r.installationWeeks ? `${r.installationWeeks} weeks` : null },
            { label: 'Warranty', value: r.warrantyMonths != null ? `${r.warrantyMonths} months` : null }, { label: 'Valid until', value: fmtDate(r.validUntil) }, { label: 'Submitted', value: fmtDateTime(r.submittedAt) },
            { label: 'Scope of work', value: r.scopeOfWork, wide: true }, { label: 'Exclusions', value: r.exclusions, wide: true }, { label: 'Terms', value: r.terms, wide: true },
          ]} />
          {Array.isArray(r.paymentMilestones) && r.paymentMilestones.length > 0 && <div className="mt-3"><div className="label">Payment milestones</div><ul className="text-sm">{r.paymentMilestones.map((m: any, i: number) => <li key={i}>{m.name} — {formatBps(m.percentageBps)}</li>)}</ul></div>}
        </Card>
      )}
      {r.complianceReview && <Card title="AIEC compliance review"><KeyValues cols={3} items={['scopeComplete', 'documentsValid', 'technicalCompliant'].map((k) => ({ label: humanize(k), value: <Badge tone={r.complianceReview[k] ? 'success' : 'danger'}>{r.complianceReview[k] ? 'Yes' : 'No'}</Badge> }))} /></Card>}
    </div>
  );
}

function ProposalSubmitForm({ proposal }: { proposal: any }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ amount: '', scopeOfWork: '', exclusions: '', deliveryWeeks: '', installationWeeks: '', warrantyMonths: '12', terms: '', validUntil: '' });
  const [ms, setMs] = useState([{ name: 'Advance', pct: '30' }, { name: 'Material delivery', pct: '40' }, { name: 'Installation complete', pct: '30' }]);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const total = ms.reduce((a, m) => a + (Number(m.pct) || 0), 0);
  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      await api.post(`/api/proposals/${proposal.id}/submit`, {
        amount: rupeesToPaiseInput(f.amount), scopeOfWork: f.scopeOfWork, exclusions: f.exclusions || null, deliveryWeeks: Number(f.deliveryWeeks), installationWeeks: Number(f.installationWeeks),
        warrantyMonths: Number(f.warrantyMonths), terms: f.terms || null, validUntil: f.validUntil, specs: {}, paymentMilestones: ms.map((m) => ({ name: m.name, percentageBps: Math.round(Number(m.pct) * 100), dueDays: 0 })), version: proposal.version,
      });
      await qc.invalidateQueries(); toast('success', 'Proposal submitted to AIEC');
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const I = (k: keyof typeof f, label: string, type = 'text') => <label className="block"><span className="label">{label}</span><input className="input" type={type} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
  return (
    <Card title="Submit your proposal">
      <div className="space-y-3">
        <ErrorBox error={err} />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <label className="block"><span className="label">Price excl. tax (₹) *</span><input className="input tabular-nums" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
          {I('deliveryWeeks', 'Delivery (weeks) *', 'number')}{I('installationWeeks', 'Installation (weeks) *', 'number')}{I('warrantyMonths', 'Warranty (months) *', 'number')}
          {I('validUntil', 'Valid until *', 'date')}
        </div>
        <label className="block"><span className="label">Scope of work *</span><textarea className="input min-h-[90px]" value={f.scopeOfWork} onChange={(e) => setF({ ...f, scopeOfWork: e.target.value })} /></label>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="block"><span className="label">Exclusions</span><textarea className="input" value={f.exclusions} onChange={(e) => setF({ ...f, exclusions: e.target.value })} /></label>
          <label className="block"><span className="label">Terms</span><textarea className="input" value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value })} /></label>
        </div>
        <div>
          <div className="label">Payment milestones (must total 100%)</div>
          {ms.map((m, i) => (
            <div key={i} className="mb-2 grid grid-cols-12 gap-2">
              <input className="input col-span-7" value={m.name} onChange={(e) => setMs(ms.map((x, n) => (n === i ? { ...x, name: e.target.value } : x)))} aria-label="Milestone" />
              <input className="input col-span-3" value={m.pct} onChange={(e) => setMs(ms.map((x, n) => (n === i ? { ...x, pct: e.target.value } : x)))} aria-label="Percent" />
              <Button variant="ghost" aria-label="Remove" onClick={() => setMs(ms.filter((_, n) => n !== i))}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <div className="flex items-center gap-3"><Button size="sm" onClick={() => setMs([...ms, { name: '', pct: '' }])}><Plus className="h-3.5 w-3.5" /> Add</Button><span className={total === 100 ? 'text-sm text-slate-600' : 'text-sm text-amber-700'}>Total {total}%</span></div>
        </div>
        <div className="flex justify-end"><Button variant="primary" loading={busy} onClick={submit} disabled={!f.validUntil || f.validUntil < todayIST()}>Submit proposal</Button></div>
      </div>
    </Card>
  );
}

