import { Link } from 'react-router';
import { StatusBadge, Badge } from '../components/ui';
import { formatINR, formatBps, fmtDate, fmtDateTime } from './format';
import { humanize, picklistLabel, useMeta } from './meta';
import { tr } from '../i18n';

/** Columns that hold integer paise. */
export const MONEY_FIELDS = new Set([
  'estimatedBudget', 'amount', 'unitPrice', 'unitCost', 'grandTotal', 'amountDue', 'amountReceived', 'taxable', 'tax', 'total', 'amountPaid', 'bankAmount',
  'difference', 'fixedAmount', 'totalAmount', 'totalTax', 'totalPayable', 'basisAmount', 'taxAmount', 'grossAmount', 'commissionDeducted', 'netAmount',
  'contractValue', 'proposedValue', 'contractNet', 'partnerContractValue', 'amountDelta', 'headerDiscount', 'discountTotal', 'taxTotal', 'costTotal', 'lineDiscount', 'subtotal',
]);

/** Columns whose values come from an admin picklist. */
export const PICKLIST_FIELDS: Record<string, string> = {
  source: 'lead_source', customerType: 'customer_category', elevatorCategory: 'elevator_category', lostReason: 'lost_reason', buildingType: 'building_type',
  method: 'payment_method', docType: 'partner_document_type', category: '', priority: '',
};

const STATUS_LIKE = new Set(['status', 'stage', 'health', 'priority', 'severity', 'reviewStatus', 'renewalStatus', 'readinessStatus', 'duplicateReviewStatus', 'result']);
const HIDDEN = new Set(['id', 'orgId', 'deletedAt', 'version', 'passwordHash', '_title']);

export function isHiddenField(k: string) { return HIDDEN.has(k); }

/** Fields shown on a record page header strip, never repeated in details. */
export function fieldLabel(k: string) {
  const special: Record<string, string> = { gstin: 'GSTIN', pan: 'PAN', bankIfsc: 'Bank IFSC', hsnSac: 'HSN / SAC', taxRateBps: 'Tax rate', rateBps: 'Rate', marginBps: 'Margin', percentageBps: 'Share', mobile: 'Mobile', sku: 'SKU' };
  if (special[k]) return tr(special[k]);
  return tr(humanize(k.replace(/Id$/, '').replace(/Bps$/, '')));
}

export function FieldValue({ field, value, refs, machine, object }: { field: string; value: any; refs?: Record<string, Record<string, string>>; machine?: string | null; object?: string }) {
  const meta = useMeta();
  if (value === null || value === undefined || value === '') return <span className="text-slate-400">—</span>;
  const refObj = meta.data?.refFields[field];
  if (refObj && typeof value === 'string') {
    const label = refs?.[refObj]?.[value];
    if (!label) return <span className="text-slate-500">Restricted or removed</span>;
    if (refObj === 'user') return <span>{label}</span>;
    return <Link className="text-brand-700 hover:underline" to={`/r/${refObj}/${value}`}>{label}</Link>;
  }
  if (MONEY_FIELDS.has(field) && typeof value === 'number') return <span className="tabular-nums">{formatINR(value)}</span>;
  if (/Bps$/.test(field) && typeof value === 'number') return <span className="tabular-nums">{formatBps(value)}</span>;
  if (field === 'status' || field === 'stage') return <StatusBadge machine={machine} value={value} />;
  if (STATUS_LIKE.has(field) && typeof value === 'string') return <StatusBadge value={value} />;
  if (typeof value === 'boolean') return <Badge tone={value ? 'success' : 'neutral'}>{value ? 'Yes' : 'No'}</Badge>;
  if (field in PICKLIST_FIELDS && PICKLIST_FIELDS[field] && typeof value === 'string') return <span>{picklistLabel(meta.data, PICKLIST_FIELDS[field], value)}</span>;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return <span>{fmtDate(value)}</span>;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) return <span>{fmtDateTime(value)}</span>;
  if (Array.isArray(value)) {
    if (value.every((v) => typeof v !== 'object')) return <span>{value.map((v) => tr(humanize(String(v)))).join(', ') || '—'}</span>;
    return <span className="text-slate-600">{value.length} item{value.length === 1 ? '' : 's'}</span>;
  }
  if (typeof value === 'object') return <code className="block max-h-40 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 text-xs">{JSON.stringify(value, null, 2)}</code>;
  if (typeof value === 'number') return <span className="tabular-nums">{value.toLocaleString('en-IN')}</span>;
  if (['category', 'type', 'entryType', 'triggerType', 'direction', 'visitType', 'inspectionType', 'basis', 'collectionMode', 'partnerRole', 'currentPhase'].includes(field)) return <span>{tr(humanize(value))}</span>;
  return <span className="whitespace-pre-wrap">{String(value)}</span>;
}
