import { allocateProportionally, applyBps, roundHalfUp } from './money';

export interface PricingLineInput {
  qty: number; // may be fractional (e.g. 2.5 metres); computed to 3 decimals
  unitPrice: number; // paise
  unitCost?: number; // paise, internal
  lineDiscount?: number; // paise, absolute discount on this line
  taxRateBps: number; // e.g. GST 18% = 1800
}

export interface PricingRules {
  /** before_tax: discount reduces the taxable value (GST on discounted value). after_tax: discount applied to the taxed total. */
  discountMode: 'before_tax' | 'after_tax';
}

export interface PricingInput {
  items: PricingLineInput[];
  headerDiscount?: number; // paise
  rules: PricingRules;
}

export interface PricedLine {
  gross: number; // qty × unitPrice
  lineDiscount: number;
  allocatedHeaderDiscount: number;
  taxable: number;
  tax: number;
  total: number;
  cost: number;
}

export interface PricingResult {
  lines: PricedLine[];
  subtotal: number; // Σ gross − line discounts (before header discount)
  discount: number; // header discount + Σ line discounts
  taxTotal: number;
  grandTotal: number; // subtotal + tax − header discount  (see rules)
  netRevenue: number; // revenue excluding tax, after all discounts
  costTotal: number;
  marginAmount: number;
  marginBps: number | null; // null when net revenue is 0
}

function lineGross(qty: number, unitPrice: number) {
  // qty to 3 decimals to keep integer arithmetic stable
  return roundHalfUp((Math.round(qty * 1000) * unitPrice) / 1000);
}

/**
 * Quotation pricing engine.
 * Subtotal = Σ line items; Tax = configured GST per line; Grand Total = Subtotal + Tax − Discount.
 * In `before_tax` mode the header discount is allocated across lines (largest remainder) before tax.
 */
export function priceQuotation(input: PricingInput): PricingResult {
  const header = Math.max(0, input.headerDiscount ?? 0);
  const base = input.items.map((it) => {
    if (it.qty < 0) throw new Error('Quantity cannot be negative');
    if (it.unitPrice < 0) throw new Error('Unit price cannot be negative');
    const gross = lineGross(it.qty, it.unitPrice);
    const lineDiscount = Math.min(Math.max(0, it.lineDiscount ?? 0), gross);
    return { it, gross, lineDiscount, afterLine: gross - lineDiscount };
  });
  const subtotal = base.reduce((a, b) => a + b.afterLine, 0);
  if (header > subtotal) throw new Error('Discount cannot exceed the subtotal');

  const alloc = input.rules.discountMode === 'before_tax'
    ? allocateProportionally(header, base.map((b) => b.afterLine))
    : base.map(() => 0);

  const lines: PricedLine[] = base.map((b, i) => {
    const taxable = b.afterLine - alloc[i];
    const tax = applyBps(taxable, b.it.taxRateBps);
    return {
      gross: b.gross,
      lineDiscount: b.lineDiscount,
      allocatedHeaderDiscount: alloc[i],
      taxable,
      tax,
      total: taxable + tax,
      cost: lineGross(b.it.qty, b.it.unitCost ?? 0),
    };
  });

  const taxTotal = lines.reduce((a, l) => a + l.tax, 0);
  const lineDiscounts = lines.reduce((a, l) => a + l.lineDiscount, 0);
  const grandTotal = subtotal + taxTotal - header;
  const netRevenue = subtotal - header;
  const costTotal = lines.reduce((a, l) => a + l.cost, 0);
  const marginAmount = netRevenue - costTotal;
  return {
    lines,
    subtotal,
    discount: header + lineDiscounts,
    taxTotal,
    grandTotal,
    netRevenue,
    costTotal,
    marginAmount,
    marginBps: netRevenue > 0 ? roundHalfUp((marginAmount * 10000) / netRevenue) : null,
  };
}

/** Discount as bps of the pre-discount value (Σ gross). */
export function discountBps(result: PricingResult): number {
  const gross = result.lines.reduce((a, l) => a + l.gross, 0);
  return gross > 0 ? roundHalfUp((result.discount * 10000) / gross) : 0;
}

// ---------------------------------------------------------------------------
// Quotation approval rules (configurable thresholds; server is authoritative)
// ---------------------------------------------------------------------------

export interface ApprovalLevel {
  role: string; // role key whose members can decide this level
  label: string;
}

export interface QuotationApprovalConfig {
  /** Maximum discount (bps) the quotation owner's team may give without approval. */
  maxDiscountBpsWithoutApproval: number;
  /** Discount above this bps additionally needs executive approval. */
  executiveDiscountBps: number;
  /** Minimum gross margin (bps). Below this requires approval. */
  minMarginBps: number;
  /** Grand total (paise) at/above which executive approval is required. */
  highValueAmount: number;
  /** Advance (first milestone) percentage below this (bps) is an exceptional payment term. */
  minAdvanceBps: number;
}

export interface PaymentMilestoneInput {
  name: string;
  percentageBps: number;
  dueDays?: number;
}

export interface ApprovalException {
  code: 'discount_exceeds_limit' | 'margin_below_minimum' | 'high_value' | 'payment_terms_exception';
  message: string;
  levels: ApprovalLevel[];
}

export function evaluateQuotationApprovals(
  result: PricingResult,
  milestones: PaymentMilestoneInput[],
  cfg: QuotationApprovalConfig,
): ApprovalException[] {
  const ex: ApprovalException[] = [];
  const dBps = discountBps(result);
  const manager: ApprovalLevel = { role: 'sales_manager', label: 'Sales Manager' };
  const exec: ApprovalLevel = { role: 'executive', label: 'Owner / Executive' };
  const finance: ApprovalLevel = { role: 'finance_manager', label: 'Finance Manager' };
  if (dBps > cfg.maxDiscountBpsWithoutApproval) {
    ex.push({
      code: 'discount_exceeds_limit',
      message: `Discount ${(dBps / 100).toFixed(2)}% exceeds the ${(cfg.maxDiscountBpsWithoutApproval / 100).toFixed(2)}% limit`,
      levels: dBps > cfg.executiveDiscountBps ? [manager, exec] : [manager],
    });
  }
  if (result.marginBps !== null && result.costTotal > 0 && result.marginBps < cfg.minMarginBps) {
    ex.push({
      code: 'margin_below_minimum',
      message: `Margin ${(result.marginBps / 100).toFixed(2)}% is below the ${(cfg.minMarginBps / 100).toFixed(2)}% minimum`,
      levels: [manager, exec],
    });
  }
  if (result.grandTotal >= cfg.highValueAmount) {
    ex.push({ code: 'high_value', message: 'High-value quotation requires executive approval', levels: [exec] });
  }
  const sum = milestones.reduce((a, m) => a + m.percentageBps, 0);
  const first = milestones[0]?.percentageBps ?? 0;
  if (milestones.length > 0 && (sum !== 10000 || first < cfg.minAdvanceBps)) {
    ex.push({
      code: 'payment_terms_exception',
      message: sum !== 10000 ? 'Payment milestones do not total 100%' : `Advance ${(first / 100).toFixed(0)}% is below the ${(cfg.minAdvanceBps / 100).toFixed(0)}% standard`,
      levels: [finance],
    });
  }
  return ex;
}

/** Merge exception levels into an ordered, de-duplicated approval chain. */
export function approvalChain(exceptions: ApprovalException[]): ApprovalLevel[] {
  const order = ['sales_manager', 'finance_manager', 'executive'];
  const roles = new Map<string, ApprovalLevel>();
  for (const e of exceptions) for (const l of e.levels) roles.set(l.role, l);
  return [...roles.values()].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
}

/** Split a contract value into milestone amounts that sum exactly to the total. */
export function milestoneAmounts(total: number, milestones: PaymentMilestoneInput[]): number[] {
  return allocateProportionally(total, milestones.map((m) => m.percentageBps));
}
