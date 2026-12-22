import { and, asc, count, desc, eq, getTableColumns, gte, ilike, inArray, isNotNull, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { schema as s, type Executor } from '../db';
import type { Actor } from './actor';
import { badRequest, notFound } from './errors';
import { getObject, OBJECTS, REF_FIELDS, type ObjectDef } from './registry';
import { scopeFor } from './scope';

export interface ListQuery {
  search?: string;
  page?: number;
  pageSize?: number;
  sort?: string;
  dir?: 'asc' | 'desc';
  /** field → "value" | "in:a,b" | "gte:x" | "lte:x" | "null" | "notnull" */
  filters?: Record<string, string>;
}

export function baseConditions(def: ObjectDef, actor: Actor): SQL[] | null {
  const scope = scopeFor(def.key, actor);
  if (scope === false) return null;
  const cols = getTableColumns(def.table) as Record<string, any>;
  const conds: SQL[] = [];
  if (def.orgScoped && cols.orgId) conds.push(eq(cols.orgId, actor.orgId));
  if (def.softDelete && cols.deletedAt) conds.push(isNull(cols.deletedAt));
  if (scope) conds.push(scope);
  return conds;
}

function filterCondition(col: any, raw: string): SQL {
  if (raw === 'null') return isNull(col);
  if (raw === 'notnull') return isNotNull(col);
  const m = /^(in|gte|lte|ne):(.*)$/s.exec(raw);
  if (m) {
    const [, op, v] = m;
    if (op === 'in') return inArray(col, v.split(',').filter(Boolean));
    if (op === 'gte') return gte(col, coerce(col, v));
    if (op === 'lte') return lte(col, coerce(col, v));
    if (op === 'ne') return sql`${col} is distinct from ${coerce(col, v)}`;
  }
  return eq(col, coerce(col, raw));
}

function coerce(col: any, v: string): any {
  const t = col.columnType as string;
  if (t === 'PgBoolean') return v === 'true';
  if (t === 'PgInteger' || t === 'PgBigInt53') return Number(v);
  if (t === 'PgTimestamp') return new Date(v);
  return v;
}

export async function listRecords(db: Executor, actor: Actor, key: string, q: ListQuery) {
  const def = getObject(key);
  const conds = baseConditions(def, actor);
  const page = Math.max(1, q.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, q.pageSize ?? 25));
  if (!conds) return { rows: [], total: 0, page, pageSize, refs: {} };
  const cols = getTableColumns(def.table) as Record<string, any>;

  if (q.search?.trim()) {
    const term = `%${q.search.trim().replace(/[%_]/g, (c) => `\\${c}`)}%`;
    const parts = def.search.filter((f) => cols[f]).map((f) => ilike(cols[f], term));
    if (parts.length) conds.push(or(...parts)!);
  }
  for (const [field, raw] of Object.entries(q.filters ?? {})) {
    const col = cols[field];
    if (!col) throw badRequest(`Unknown filter field "${field}"`);
    conds.push(filterCondition(col, raw));
  }
  const sortField = q.sort && cols[q.sort] ? q.sort : def.defaultSort.field;
  const dir = q.sort && cols[q.sort] ? (q.dir ?? 'asc') : def.defaultSort.dir;
  const sortCol = cols[sortField];
  const where = conds.length ? and(...conds) : undefined;

  const [rows, [{ total }]] = await Promise.all([
    db.select().from(def.table).where(where).orderBy(dir === 'desc' ? sql`${sortCol} desc nulls last` : sql`${sortCol} asc nulls last`, desc(cols.id)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ total: count() }).from(def.table).where(where),
  ]);
  const out = (rows as any[]).map((r) => (def.redact ? def.redact(actor, r) : r)).map((r) => ({ ...r, _title: def.title(r) }));
  return { rows: out, total: Number(total), page, pageSize, refs: await resolveRefs(db, actor, out) };
}

/** Fetch a record only if visible to the actor. Returns 404 (not 403) to avoid disclosing existence. */
export async function getVisible<T = any>(db: Executor, actor: Actor, key: string, id: string, opts: { raw?: boolean } = {}): Promise<T> {
  const def = getObject(key);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound(def.label);
  const conds = baseConditions(def, actor);
  if (!conds) throw notFound(def.label);
  const cols = getTableColumns(def.table) as Record<string, any>;
  const [row] = await db.select().from(def.table).where(and(eq(cols.id, id), ...conds)).limit(1);
  if (!row) throw notFound(def.label);
  return (opts.raw || !def.redact ? row : def.redact(actor, row)) as T;
}

export async function isVisible(db: Executor, actor: Actor, key: string, id: string) {
  try {
    await getVisible(db, actor, key, id, { raw: true });
    return true;
  } catch {
    return false;
  }
}

const LABELS: Record<string, { table: any; label: (r: any) => string; cols: string[] }> = {
  user: { table: s.users, label: (r) => r.name, cols: ['id', 'name'] },
  account: { table: s.accounts, label: (r) => r.name, cols: ['id', 'name'] },
  contact: { table: s.contacts, label: (r) => r.name, cols: ['id', 'name'] },
  site: { table: s.sites, label: (r) => r.name, cols: ['id', 'name'] },
  partner: { table: s.partners, label: (r) => r.companyName, cols: ['id', 'companyName'] },
  project: { table: s.projects, label: (r) => `${r.number} · ${r.name}`, cols: ['id', 'number', 'name'] },
  opportunity: { table: s.opportunities, label: (r) => `${r.number} · ${r.name}`, cols: ['id', 'number', 'name'] },
  lead: { table: s.leads, label: (r) => `${r.number} · ${r.customerName}`, cols: ['id', 'number', 'customerName'] },
  quotation: { table: s.quotations, label: (r) => r.number, cols: ['id', 'number'] },
  asset: { table: s.assets, label: (r) => `${r.number} · ${r.elevatorIdentifier}`, cols: ['id', 'number', 'elevatorIdentifier'] },
  maintenance_contract: { table: s.maintenanceContracts, label: (r) => r.number, cols: ['id', 'number'] },
  survey: { table: s.surveys, label: (r) => r.number, cols: ['id', 'number'] },
  work_order: { table: s.workOrders, label: (r) => `${r.number} · ${r.title}`, cols: ['id', 'number', 'title'] },
  inspection: { table: s.inspections, label: (r) => r.number, cols: ['id', 'number'] },
  commission_statement: { table: s.commissionStatements, label: (r) => r.number, cols: ['id', 'number'] },
  payment_schedule: { table: s.paymentSchedules, label: (r) => r.name, cols: ['id', 'name'] },
  invoice: { table: s.invoices, label: (r) => r.number, cols: ['id', 'number'] },
  payment: { table: s.payments, label: (r) => r.number, cols: ['id', 'number'] },
  commission_rule: { table: s.commissionRules, label: (r) => r.name, cols: ['id', 'name'] },
  service_case: { table: s.serviceCases, label: (r) => r.number, cols: ['id', 'number'] },
  partner_proposal: { table: s.partnerProposals, label: (r) => r.number, cols: ['id', 'number'] },
  partner_agreement: { table: s.partnerAgreements, label: (r) => r.agreementNo, cols: ['id', 'agreementNo'] },
  defect: { table: s.defects, label: (r) => r.number, cols: ['id', 'number'] },
  product: { table: s.productCatalog, label: (r) => r.name, cols: ['id', 'name'] },
};

/** Batch-resolve display labels for reference columns: { user: { id: 'Name' }, account: {...} }. */
export async function resolveRefs(db: Executor, actor: Actor, rows: any[]): Promise<Record<string, Record<string, string>>> {
  const wanted: Record<string, Set<string>> = {};
  for (const r of rows) {
    for (const [field, obj] of Object.entries(REF_FIELDS)) {
      const v = r?.[field];
      if (typeof v === 'string' && v.length === 36 && v !== '00000000-0000-0000-0000-000000000000') (wanted[obj] ??= new Set()).add(v);
    }
  }
  const out: Record<string, Record<string, string>> = {};
  await Promise.all(Object.entries(wanted).map(async ([obj, ids]) => {
    const meta = LABELS[obj];
    if (!meta) return;
    const cols = getTableColumns(meta.table) as Record<string, any>;
    const sel = Object.fromEntries(meta.cols.map((c) => [c, cols[c]]));
    const found = await db.select(sel).from(meta.table).where(and(inArray(cols.id, [...ids]), cols.orgId ? eq(cols.orgId, actor.orgId) : undefined));
    // Partner and customer users get a full label only for records they may open. For anything
    // else they see the reference number at most — a label such as "OPP-… · <customer name>"
    // would otherwise disclose customer identity or another partner's data.
    let visible: Set<string> | null = null;
    const def = OBJECTS[obj];
    if (actor.kind !== 'internal' && obj !== 'user' && def) {
      const conds = baseConditions(def, actor);
      const dcols = getTableColumns(def.table) as Record<string, any>;
      const ok = conds ? await db.select({ id: dcols.id }).from(def.table).where(and(inArray(dcols.id, [...ids]), ...conds)) : [];
      visible = new Set((ok as any[]).map((r) => r.id));
    }
    const restricted = (r: any) => (typeof r.number === 'string' ? r.number : 'Restricted');
    out[obj] = Object.fromEntries((found as any[]).map((r) => [r.id, !visible || visible.has(r.id) ? meta.label(r) : restricted(r)]));
  }));
  // The system actor appears as "AIEC Automation"
  for (const r of rows) {
    for (const [field, obj] of Object.entries(REF_FIELDS)) {
      if (obj === 'user' && r?.[field] === '00000000-0000-0000-0000-000000000000') (out.user ??= {})[r[field]] = 'AIEC Automation';
    }
  }
  return out;
}

/** Global search across every object the actor can see. */
export async function globalSearch(db: Executor, actor: Actor, term: string, perObject = 5) {
  const keys = ['lead', 'account', 'contact', 'opportunity', 'quotation', 'partner', 'project', 'work_order', 'survey', 'service_case', 'asset', 'payment', 'invoice', 'maintenance_contract', 'defect', 'partner_proposal'];
  const results = await Promise.all(keys.map(async (k) => {
    const def = OBJECTS[k];
    const res = await listRecords(db, actor, k, { search: term, pageSize: perObject });
    return res.rows.map((r) => ({ object: k, objectLabel: def.label, id: r.id, title: def.title(r), status: def.statusField ? r[def.statusField] : undefined }));
  }));
  return results.flat();
}

export { asc, desc };
