import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatINR, formatBps, fmtDate, todayIST } from '../lib/format';
import { Badge, Button, Card, DataTable, ErrorBox, Spinner, StatusBadge } from '../components/ui';
import type { PanelProps } from '../pages/RecordPage';

const reconcileFields = [
  { name: 'statementRef', label: 'Bank statement reference', required: true },
  { name: 'bankDate', label: 'Bank date', type: 'date' as const, required: true },
  { name: 'bankAmount', label: 'Amount on statement (₹)', type: 'money' as const, required: true },
  { name: 'notes', label: 'Notes', type: 'textarea' as const },
];

// ---------------------------------------------------------------------------
// Payment schedule (milestone billing)
// ---------------------------------------------------------------------------
export function PaymentScheduleActions(p: PanelProps) {
  const { can } = useAuth();
  const r = p.data.record;
  const open = !['paid', 'reversed', 'cancelled'].includes(r.status);
  // One live invoice per milestone (the server refuses a second): link to it instead of offering another.
  const inv = useQuery({ queryKey: ['milestone-invoice', r.id], queryFn: () => api.get<{ rows: any[] }>('/api/records/invoice', { 'f.paymentScheduleId': r.id, pageSize: 5 }), enabled: can('invoice.manage', 'finance.read') });
  const live = inv.data?.rows.find((x) => x.status !== 'cancelled');
  return (
    <>
      {live && <Button onClick={() => p.navigate(`/r/invoice/${live.id}`)}>Invoice {live.number}</Button>}
      {open && !live && !inv.isLoading && can('invoice.manage') && <Button onClick={() => p.openAction({ title: 'Raise invoice', path: '/api/invoices', extra: { paymentScheduleId: r.id }, initial: { issueDate: todayIST(), dueDate: r.dueDate }, intro: `Invoice amount is taken from this milestone (${formatINR(r.amountDue - r.amountReceived)} outstanding) with tax from Business Settings.`, fields: [{ name: 'issueDate', label: 'Issue date', type: 'date', required: true }, { name: 'dueDate', label: 'Due date', type: 'date' }], success: 'Invoice raised' }, (inv) => inv?.id && p.navigate(`/r/invoice/${inv.id}`))}>Raise invoice</Button>}
      {open && can('payment.record') && <Button variant="primary" onClick={() => p.openAction({ title: 'Record payment received', path: '/api/payments', extra: { projectId: r.projectId, paymentScheduleId: r.id }, initial: { paymentDate: todayIST(), method: 'bank_transfer' }, intro: 'Recorded payments stay “pending verification” until a finance manager verifies them against the bank. Upload the receipt in Documents.', fields: [{ name: 'amount', label: 'Amount (₹)', type: 'money', required: true }, { name: 'paymentDate', label: 'Payment date', type: 'date', required: true }, { name: 'method', label: 'Method', type: 'select', options: [['bank_transfer', 'Bank transfer'], ['upi', 'UPI'], ['cheque', 'Cheque'], ['cash', 'Cash'], ['card', 'Card'], ['gateway', 'Payment gateway']] }, { name: 'transactionRef', label: 'Transaction / UTR / cheque no.', required: true }, { name: 'bankRef', label: 'Bank reference' }, { name: 'notes', label: 'Notes', type: 'textarea' }], success: 'Payment recorded — pending verification' }, (pay) => pay?.id && p.navigate(`/r/payment/${pay.id}`))}>Record payment</Button>}
    </>
  );
}

export function InvoiceActions(p: PanelProps) {
  const { can } = useAuth();
  const r = p.data.record;
  return <>{r.status === 'issued' && can('invoice.manage') && <Button variant="danger" onClick={() => p.openAction({ title: 'Cancel invoice', path: `/api/invoices/${r.id}/cancel`, danger: true, intro: 'The invoice is kept for audit and marked cancelled. Issue a new invoice if needed.', fields: [{ name: 'reason', label: 'Reason', type: 'textarea', required: true }], success: 'Invoice cancelled' })}>Cancel invoice</Button>}</>;
}

// ---------------------------------------------------------------------------
// Payments: verification, allocation, reconciliation, refunds
// ---------------------------------------------------------------------------
export function PaymentActions(p: PanelProps) {
  const { can, me } = useAuth();
  const r = p.data.record;
  // Maker-checker: whoever recorded the payment cannot verify it (enforced by the server too).
  const recordedByMe = r.createdBy === me?.user.id;
  return (
    <>
      {r.status === 'pending_verification' && recordedByMe && <span className="self-center text-sm text-slate-600">Awaiting verification by another finance manager</span>}
      {r.status === 'pending_verification' && can('payment.verify') && !recordedByMe && <>
        <Button variant="primary" onClick={() => p.openAction({ title: 'Verify payment', path: `/api/payments/${r.id}/verify`, extra: { decision: 'verify', version: r.version }, intro: `Confirm ${formatINR(r.amount)} (ref ${r.transactionRef}) has been received in the bank. It is allocated to its milestone; any excess goes to the next due milestones. Verification triggers commission accrual.`, fields: [{ name: 'note', label: 'Verification note', type: 'textarea', required: true }], success: 'Payment verified' })}>Verify</Button>
        <Button variant="danger" onClick={() => p.openAction({ title: 'Reject payment', path: `/api/payments/${r.id}/verify`, extra: { decision: 'reject', version: r.version }, danger: true, fields: [{ name: 'note', label: 'Reason', type: 'textarea', required: true }], success: 'Payment rejected' })}>Reject</Button>
      </>}
      {r.status === 'verified' && can('payment.reconcile') && <Button onClick={() => p.openAction({ title: 'Reconcile with bank statement', path: `/api/payments/${r.id}/reconcile`, initial: { bankAmount: (r.amount / 100).toFixed(2) }, fields: reconcileFields, success: 'Reconciliation recorded' })}>Reconcile</Button>}
      {r.status === 'verified' && can('refund.request') && <Button onClick={() => p.openAction({ title: 'Request refund', path: '/api/refunds', extra: { paymentId: r.id }, intro: 'Refunds need approval before finance can process them. Commission on refunded amounts is reversed automatically.', fields: [{ name: 'amount', label: 'Refund amount (₹)', type: 'money', required: true }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }], success: 'Refund requested for approval' })}>Request refund</Button>}
    </>
  );
}

export function PaymentPanel({ data }: PanelProps) {
  const r = data.record;
  const q = useQuery({ queryKey: ['allocations', r.id], queryFn: () => api.get<{ rows: any[] }>(`/api/payments/${r.id}/allocations`) });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  return (
    <Card title="Allocation to milestones" bodyClass="p-0">
      <DataTable rows={q.data!.rows} empty={r.status === 'pending_verification' ? 'Allocated when the payment is verified' : 'No allocations'} columns={[
        { key: 'paymentScheduleId', label: 'Milestone', render: (a) => <Link className="text-brand-700 hover:underline" to={`/r/payment_schedule/${a.paymentScheduleId}`}>{data.refs?.payment_schedule?.[a.paymentScheduleId] ?? 'Open milestone'}</Link> },
        { key: 'amount', label: 'Amount', align: 'right', render: (a) => formatINR(a.amount) },
        { key: 'createdAt', label: 'Allocated', render: (a) => fmtDate(a.createdAt) },
      ]} />
    </Card>
  );
}

export function RefundActions(p: PanelProps) {
  const { can } = useAuth();
  const r = p.data.record;
  return <>{r.status === 'approved' && can('refund.approve') && <Button variant="primary" onClick={() => p.openAction({ title: 'Mark refund processed', path: `/api/refunds/${r.id}/process`, extra: { version: r.version }, intro: `Record the bank transfer of ${formatINR(r.amount)} to the customer.`, fields: [{ name: 'processedRef', label: 'Bank / UTR reference', required: true }], success: 'Refund processed' })}>Mark processed</Button>}</>;
}

// ---------------------------------------------------------------------------
// Commission rules, statements, payouts
// ---------------------------------------------------------------------------
export function CommissionRuleActions(p: PanelProps) {
  const { can } = useAuth();
  const r = p.data.record;
  if (!can('commission.rules')) return null;
  return (
    <>
      {r.status === 'draft' && <Button variant="primary" onClick={() => p.openAction({ title: 'Submit rule for activation', path: `/api/commission-rules/${r.id}/submit`, fields: [], intro: 'Rules become active only after approval. Active rules are never edited — retire and create a new version instead.', submitLabel: 'Submit for approval', success: 'Rule submitted for approval' })}>Submit for approval</Button>}
      {r.status === 'active' && <Button variant="danger" onClick={() => p.openAction({ title: 'Retire rule', path: `/api/commission-rules/${r.id}/retire`, danger: true, initial: { effectiveTo: todayIST() }, fields: [{ name: 'effectiveTo', label: 'Effective to', type: 'date', required: true }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }], success: 'Rule retired' })}>Retire</Button>}
    </>
  );
}

export function StatementActions(p: PanelProps) {
  const { can, me } = useAuth();
  const r = p.data.record;
  return (
    <>
      {r.status === 'draft' && can('commission.review') && <Button variant="primary" onClick={() => p.openAction({ title: 'Submit statement for approval', path: `/api/commission-statements/${r.id}/submit`, extra: { version: r.version }, fields: [], submitLabel: 'Submit', success: 'Statement submitted' })}>Submit for approval</Button>}
      {['under_review', 'approved', 'payable'].includes(r.status) && (can('commission.review') || me?.user.kind === 'partner') && <Button variant="danger" onClick={() => p.openAction({ title: 'Dispute statement', path: `/api/commission-statements/${r.id}/dispute`, extra: { version: r.version }, danger: true, fields: [{ name: 'reason', label: 'What is disputed', type: 'textarea', required: true }], success: 'Dispute raised' })}>Dispute</Button>}
      {r.status === 'disputed' && can('commission.review') && <>
        <Button onClick={() => p.openAction({ title: 'Resolve dispute', path: `/api/commission-statements/${r.id}/resolve`, extra: { version: r.version, cancel: false }, intro: 'Resolve returns the statement to review. Post any correcting adjustments on the project first.', fields: [{ name: 'comment', label: 'Resolution', type: 'textarea', required: true }], success: 'Dispute resolved' })}>Resolve</Button>
        <Button variant="danger" onClick={() => p.openAction({ title: 'Cancel statement', path: `/api/commission-statements/${r.id}/resolve`, extra: { version: r.version, cancel: true }, danger: true, intro: 'Entries are released to be included in a new statement.', fields: [{ name: 'comment', label: 'Reason', type: 'textarea', required: true }], success: 'Statement cancelled' })}>Cancel statement</Button>
      </>}
      {r.status === 'payable' && can('payout.manage') && <Button variant="primary" onClick={() => p.openAction({ title: 'Create payout', path: '/api/payouts', extra: { partnerId: r.partnerId, statementId: r.id, direction: 'to_partner' }, initial: { grossAmount: (r.totalPayable / 100).toFixed(2) }, fields: [{ name: 'grossAmount', label: 'Gross amount (₹)', type: 'money', required: true }, { name: 'commissionDeducted', label: 'Deductions (₹)', type: 'money' }, { name: 'notes', label: 'Notes', type: 'textarea' }], success: 'Payout created' }, (po) => po?.id && p.navigate(`/r/partner_payout/${po.id}`))}>Create payout</Button>}
    </>
  );
}

export function StatementPanel({ data }: PanelProps) {
  const r = data.record;
  const q = useQuery({ queryKey: ['statement', r.id], queryFn: () => api.get<any>(`/api/commission-statements/${r.id}/detail`) });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        {[['Commission', d.statement.totalAmount], ['Tax', d.statement.totalTax], ['Payable', d.statement.totalPayable]].map(([l, v]) => <Card key={l}><div className="text-xs text-slate-500">{l}</div><div className="text-xl font-semibold tabular-nums">{formatINR(v)}</div></Card>)}
      </div>
      <Card title="Ledger entries" bodyClass="p-0">
        <DataTable rows={d.entries} empty="No entries in this period" columns={[
          { key: 'project', label: 'Project', render: (e) => <Link className="text-brand-700 hover:underline" to={`/r/project/${e.projectId}`}>{e.projectNumber} · {e.projectName}</Link> },
          { key: 'entryType', label: 'Type', render: (e) => <Badge tone={e.entryType === 'reversal' ? 'danger' : e.entryType === 'adjustment' ? 'warning' : 'info'}>{e.entryType}</Badge> },
          { key: 'triggerType', label: 'Trigger', render: (e) => e.triggerType.replace(/_/g, ' ') },
          { key: 'basisAmount', label: 'Basis', align: 'right', render: (e) => formatINR(e.basisAmount) },
          { key: 'rateBps', label: 'Rate', align: 'right', render: (e) => (e.rateBps != null ? formatBps(e.rateBps) : '—') },
          { key: 'amount', label: 'Commission', align: 'right', render: (e) => formatINR(e.amount) },
          { key: 'taxAmount', label: 'Tax', align: 'right', render: (e) => formatINR(e.taxAmount) },
          { key: 'createdAt', label: 'Date', render: (e) => fmtDate(e.createdAt) },
        ]} />
      </Card>
      {d.payouts.length > 0 && <Card title="Payouts" bodyClass="p-0"><DataTable rows={d.payouts} columns={[{ key: 'number', label: 'Payout', render: (x) => <Link className="text-brand-700 hover:underline" to={`/r/partner_payout/${x.id}`}>{x.number}</Link> }, { key: 'netAmount', label: 'Net', align: 'right', render: (x) => formatINR(x.netAmount) }, { key: 'status', label: 'Status', render: (x) => <StatusBadge value={x.status} /> }, { key: 'paidAt', label: 'Paid', render: (x) => fmtDate(x.paidAt) }]} /></Card>}
    </div>
  );
}

export function PayoutActions(p: PanelProps) {
  const { can } = useAuth();
  const r = p.data.record;
  if (!can('payout.manage')) return null;
  return (
    <>
      {r.status === 'pending' && <Button variant="primary" onClick={() => p.openAction({ title: 'Mark payout paid', path: `/api/payouts/${r.id}/paid`, extra: { version: r.version }, initial: { paidAt: todayIST() }, intro: `Net ${formatINR(r.netAmount)} ${r.direction === 'to_partner' ? 'to' : 'from'} the partner.`, fields: [{ name: 'paymentRef', label: 'Bank / UTR reference', required: true }, { name: 'paidAt', label: 'Paid on', type: 'date', required: true }], success: 'Payout marked paid' })}>Mark paid</Button>}
      {r.status === 'paid' && <Button onClick={() => p.openAction({ title: 'Reconcile payout', path: `/api/payouts/${r.id}/reconcile`, initial: { bankAmount: (r.netAmount / 100).toFixed(2) }, fields: reconcileFields, success: 'Payout reconciled' })}>Reconcile</Button>}
    </>
  );
}

/** Commission tab on a project: ledger, running total, recalculation and adjustments. */
export function ProjectCommissionCard({ projectId, openAction }: { projectId: string; openAction: PanelProps['openAction'] }) {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['project-commission', projectId], queryFn: () => api.get<any>(`/api/projects/${projectId}/commission`), enabled: can('commission.read', 'commission.review') });
  if (!can('commission.read', 'commission.review')) return null;
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data;
  return (
    <Card title={`Commission ledger · ${formatINR(d.total)} + ${formatINR(d.tax)} tax`} bodyClass="p-0" actions={can('commission.review') && <>
      <Button size="sm" onClick={() => openAction({ title: 'Recalculate commission', path: `/api/projects/${projectId}/commission/recalculate`, fields: [], intro: 'Recomputes against verified collections and the applicable active rule. Differences are posted as new ledger entries; existing entries are never changed.', submitLabel: 'Recalculate', success: 'Commission recalculated' })}>Recalculate</Button>
      <Button size="sm" onClick={() => openAction({ title: 'Post manual adjustment', path: '/api/commission-adjustments', extra: { projectId }, initial: { direction: 'add' }, transform: ({ direction, ...b }) => ({ ...b, amount: (b.amount ?? 0) * (direction === 'deduct' ? -1 : 1) }), intro: 'Adjustments are permanent ledger entries with your name and reason.', fields: [{ name: 'direction', label: 'Direction', type: 'select', options: [['add', 'Add to partner commission'], ['deduct', 'Deduct from partner commission']] }, { name: 'amount', label: 'Amount (₹)', type: 'money', required: true }, { name: 'reason', label: 'Reason', type: 'textarea', required: true }], success: 'Adjustment posted' })}>Adjustment</Button>
    </>}>
      <DataTable rows={d.entries} empty="No commission accrued yet — accrual starts when customer payments are verified" columns={[
        { key: 'createdAt', label: 'Date', render: (e) => fmtDate(e.createdAt) },
        { key: 'entryType', label: 'Type', render: (e) => <Badge tone={e.entryType === 'reversal' ? 'danger' : e.entryType === 'adjustment' ? 'warning' : 'info'}>{e.entryType}</Badge> },
        { key: 'triggerType', label: 'Trigger', render: (e) => e.triggerType.replace(/_/g, ' ') },
        { key: 'basisAmount', label: 'Basis', align: 'right', render: (e) => formatINR(e.basisAmount) },
        { key: 'amount', label: 'Amount', align: 'right', render: (e) => formatINR(e.amount) },
        { key: 'status', label: 'Status', render: (e) => <StatusBadge value={e.status} /> },
        { key: 'note', label: 'Note', render: (e) => e.note ?? '' },
      ]} />
    </Card>
  );
}
