import { sql } from 'drizzle-orm';
import { schema, type Executor } from '../db';

/** Default prefixes; admins can change prefix/padding in Settings → Numbering. */
export const DEFAULT_SEQUENCES: Record<string, string> = {
  lead: 'LEAD', account: 'ACC', opportunity: 'OPP', survey: 'SRV', quotation: 'QTN', partner: 'PTR', proposal: 'PRP',
  project: 'PRJ', work_order: 'WO', issue: 'ISS', change_request: 'CR', inspection: 'INS', defect: 'DEF', invoice: 'INV',
  payment: 'PAY', refund: 'RFD', commission_statement: 'CST', payout: 'PO', asset: 'AST', contract: 'AMC', service_case: 'CASE',
  service_work_order: 'SWO', task: 'TSK', approval: 'APR', agreement: 'AGR',
};

/**
 * Allocate the next human-readable number atomically (row lock on the sequence).
 * Format: PREFIX-YYYY-00001 (yearly reset) or PREFIX-00001.
 */
export async function nextNumber(tx: Executor, orgId: string, key: string): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = DEFAULT_SEQUENCES[key] ?? key.toUpperCase();
  await tx.insert(schema.numberingSequences).values({ orgId, key, prefix, nextValue: 1, currentYear: year }).onConflictDoNothing();
  const res = await tx.execute(sql`
    UPDATE numbering_sequences
       SET next_value = CASE WHEN reset_yearly AND current_year IS DISTINCT FROM ${year} THEN 2 ELSE next_value + 1 END,
           current_year = ${year}
     WHERE org_id = ${orgId} AND key = ${key}
 RETURNING prefix, padding, reset_yearly, next_value - 1 AS allocated`);
  const row = res.rows[0] as { prefix: string; padding: number; reset_yearly: boolean; allocated: number | string };
  const n = String(row.allocated).padStart(row.padding, '0');
  return row.reset_yearly ? `${row.prefix}-${year}-${n}` : `${row.prefix}-${n}`;
}
