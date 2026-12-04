import { describe, expect, it } from 'vitest';
import { allocateProportionally, applyBps, formatINR, rupeesToPaise } from './money';
import { approvalChain, discountBps, evaluateQuotationApprovals, milestoneAmounts, priceQuotation } from './pricing';
import { commissionDelta, computeCommission } from './commission';
import { availableTransitions, findTransition } from './workflows';
import { DEFAULT_SETTINGS } from './config-defaults';

describe('money', () => {
  it('rounds bps half-up to whole paise', () => {
    expect(applyBps(10001, 1800)).toBe(1800); // 1800.18 → 1800
    expect(applyBps(10003, 5000)).toBe(5002); // 5001.5 → 5002
    expect(applyBps(-10003, 5000)).toBe(-5002);
  });
  it('allocates proportionally and exactly', () => {
    const parts = allocateProportionally(100, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100);
    expect(parts).toEqual([34, 33, 33]);
    expect(allocateProportionally(10, [0, 0])).toEqual([0, 0]);
  });
  it('converts and formats rupees', () => {
    expect(rupeesToPaise('12,34,567.50')).toBe(123456750);
    expect(formatINR(123456750)).toContain('12,34,567.50');
  });
});

describe('quotation pricing engine', () => {
  const items = [
    { qty: 1, unitPrice: 10_00_000_00, unitCost: 7_50_000_00, taxRateBps: 1800 }, // ₹10L elevator
    { qty: 1, unitPrice: 1_50_000_00, unitCost: 1_00_000_00, taxRateBps: 1800 }, // ₹1.5L installation
  ];
  it('computes subtotal, tax and grand total (discount before tax)', () => {
    const r = priceQuotation({ items, headerDiscount: 50_000_00, rules: { discountMode: 'before_tax' } });
    expect(r.subtotal).toBe(11_50_000_00);
    expect(r.netRevenue).toBe(11_00_000_00);
    expect(r.taxTotal).toBe(1_98_000_00); // 18% of 11,00,000
    expect(r.grandTotal).toBe(r.subtotal + r.taxTotal - 50_000_00);
    expect(r.lines.reduce((a, l) => a + l.allocatedHeaderDiscount, 0)).toBe(50_000_00);
    expect(r.costTotal).toBe(8_50_000_00);
    expect(r.marginBps).toBe(2273); // (11L − 8.5L) / 11L
  });
  it('computes tax on undiscounted value in after_tax mode', () => {
    const r = priceQuotation({ items, headerDiscount: 50_000_00, rules: { discountMode: 'after_tax' } });
    expect(r.taxTotal).toBe(2_07_000_00);
    expect(r.grandTotal).toBe(11_50_000_00 + 2_07_000_00 - 50_000_00);
  });
  it('handles fractional quantities and line discounts', () => {
    const r = priceQuotation({ items: [{ qty: 2.5, unitPrice: 1000_00, lineDiscount: 100_00, taxRateBps: 1200 }], rules: { discountMode: 'before_tax' } });
    expect(r.subtotal).toBe(2400_00);
    expect(r.taxTotal).toBe(288_00);
    expect(r.discount).toBe(100_00);
  });
  it('rejects discounts larger than the subtotal and negative values', () => {
    expect(() => priceQuotation({ items, headerDiscount: 99_99_99_999, rules: { discountMode: 'before_tax' } })).toThrow();
    expect(() => priceQuotation({ items: [{ qty: -1, unitPrice: 1, taxRateBps: 0 }], rules: { discountMode: 'before_tax' } })).toThrow();
  });
  it('flags approval exceptions from configured thresholds', () => {
    const cfg = DEFAULT_SETTINGS.quotation_approvals;
    const small = priceQuotation({ items, headerDiscount: 2_00_000_00, rules: { discountMode: 'before_tax' } }); // ~17% discount
    expect(discountBps(small)).toBeGreaterThan(cfg.executiveDiscountBps);
    const ex = evaluateQuotationApprovals(small, [{ name: 'Advance', percentageBps: 1000 }, { name: 'Rest', percentageBps: 9000 }], cfg);
    const codes = ex.map((e) => e.code);
    expect(codes).toContain('discount_exceeds_limit');
    expect(codes).toContain('payment_terms_exception');
    expect(approvalChain(ex).map((l) => l.role)).toEqual(['sales_manager', 'finance_manager', 'executive']);
    const clean = priceQuotation({ items, rules: { discountMode: 'before_tax' } });
    expect(evaluateQuotationApprovals(clean, DEFAULT_SETTINGS.quotation.defaultPaymentSchedule, cfg)).toEqual([]);
  });
  it('splits milestone amounts exactly', () => {
    const amounts = milestoneAmounts(13_57_000_01, DEFAULT_SETTINGS.quotation.defaultPaymentSchedule);
    expect(amounts.reduce((a, b) => a + b, 0)).toBe(13_57_000_01);
  });
});

describe('commission engine', () => {
  const state = (collected: number) => ({ contractValue: 11_80_000_00, contractNet: 10_00_000_00, collected, milestones: [] as any[] });
  it('percentage on verified collections excluding GST', () => {
    const c = computeCommission({ type: 'percentage', basis: 'collected_amount', rateBps: 500, basisExcludesTax: true, taxRateBps: 1800 }, state(5_90_000_00));
    expect(c.eligibleBasis).toBe(5_00_000_00);
    expect(c.target).toBe(25_000_00);
    expect(c.targetTax).toBe(4_500_00);
  });
  it('does not assume full project value when basis is collections', () => {
    const c = computeCommission({ type: 'percentage', basis: 'collected_amount', rateBps: 500, basisExcludesTax: false }, state(1_00_000_00));
    expect(c.target).toBe(5_000_00);
  });
  it('contract-value basis is recognised in proportion to collection', () => {
    const c = computeCommission({ type: 'percentage', basis: 'contract_value', rateBps: 500, basisExcludesTax: true }, state(5_90_000_00));
    expect(c.target).toBe(25_000_00); // 5% of 10L = 50k, 50% collected
  });
  it('fixed commission on full collection only', () => {
    const rule = { type: 'fixed' as const, basis: 'collected_amount' as const, fixedAmount: 40_000_00, fixedTrigger: 'on_full_collection' as const };
    expect(computeCommission(rule, state(11_00_000_00)).target).toBe(0);
    expect(computeCommission(rule, state(11_80_000_00)).target).toBe(40_000_00);
  });
  it('milestone-based commission', () => {
    const c = computeCommission(
      { type: 'milestone', basis: 'collected_amount', milestoneRates: { booking: { rateBps: 1000 }, final: { fixedAmount: 10_000_00 } }, basisExcludesTax: false },
      { contractValue: 100_000_00, contractNet: 100_000_00, collected: 0, milestones: [{ key: 'booking', amountDue: 30_000_00, collected: 30_000_00 }, { key: 'final', amountDue: 70_000_00, collected: 35_000_00 }] },
    );
    expect(c.target).toBe(3_000_00 + 5_000_00);
  });
  it('produces a negative delta (reversal) when collections drop after a refund', () => {
    const rule = { type: 'percentage' as const, basis: 'collected_amount' as const, rateBps: 500, basisExcludesTax: false, taxRateBps: 1800 };
    const before = computeCommission(rule, state(2_00_000_00));
    const after = computeCommission(rule, state(1_50_000_00));
    const d = commissionDelta(after, { amount: before.target, tax: before.targetTax });
    expect(d.amount).toBe(-2_500_00);
    expect(d.tax).toBe(-450_00);
  });
});

describe('workflow machines', () => {
  it('requires a reason to mark a lead lost and hides system transitions', () => {
    expect(findTransition('lead', 'mark_lost')?.requires).toContain('reason');
    const actions = availableTransitions('lead', 'quotation_sent', ['lead.update_own']).map((t) => t.action);
    expect(actions).toContain('mark_lost');
    expect(actions).not.toContain('won');
  });
  it('project cannot jump from installation to completed', () => {
    const t = findTransition('project', 'complete');
    expect(t?.from).toEqual(['handover_pending']);
  });
});
