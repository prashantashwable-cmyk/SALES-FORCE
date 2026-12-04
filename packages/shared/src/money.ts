/**
 * All money is stored and computed as integer paise (1 INR = 100 paise) to avoid
 * floating-point drift. Rates are integer basis points (1% = 100 bps).
 */

/** Round half away from zero to an integer. */
export function roundHalfUp(n: number): number {
  return n < 0 ? -Math.round(-n) : Math.round(n);
}

/** amount × bps / 10000, rounded half-up to whole paise. */
export function applyBps(amountPaise: number, bps: number): number {
  return roundHalfUp((amountPaise * bps) / 10000);
}

export function rupeesToPaise(rupees: number | string): number {
  const n = typeof rupees === 'string' ? Number(rupees.replace(/[,₹\s]/g, '')) : rupees;
  if (!Number.isFinite(n)) throw new Error(`Invalid amount: ${rupees}`);
  return roundHalfUp(n * 100);
}

export function paiseToRupees(paise: number): number {
  return paise / 100;
}

/** Format paise as Indian Rupees with Indian digit grouping (e.g. ₹12,34,567.00). */
export function formatINR(paise: number | null | undefined, opts: { decimals?: boolean } = {}): string {
  if (paise === null || paise === undefined || Number.isNaN(paise)) return '—';
  const decimals = opts.decimals ?? true;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: decimals ? 2 : 0,
  }).format(paise / 100);
}

/** Compact INR for dashboards: ₹1.2 Cr, ₹45.6 L, ₹12.3 K. */
export function formatINRCompact(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '—';
  const r = paise / 100;
  const abs = Math.abs(r);
  if (abs >= 1e7) return `₹${(r / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `₹${(r / 1e5).toFixed(2)} L`;
  if (abs >= 1e3) return `₹${(r / 1e3).toFixed(1)} K`;
  return `₹${r.toFixed(0)}`;
}

export function formatBps(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return '—';
  return `${(bps / 100).toFixed(2)}%`;
}

/**
 * Split `total` across `weights` proportionally so the parts sum exactly to `total`
 * (largest-remainder method). Used for discount allocation and milestone amounts.
 */
export function allocateProportionally(total: number, weights: number[]): number[] {
  const sumW = weights.reduce((a, b) => a + b, 0);
  if (sumW <= 0 || weights.length === 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sumW);
  const floors = raw.map((r) => Math.floor(r));
  let remainder = total - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; remainder > 0 && k < order.length; k++, remainder--) floors[order[k].i] += 1;
  return floors;
}
