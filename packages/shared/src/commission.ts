import { applyBps, roundHalfUp } from './money';

/**
 * Commission engine. A commission rule comes from the partner's commercial agreement
 * (or a project-specific exception). Commission is recognised cumulatively from
 * VERIFIED, non-reversed collections: each recalculation computes the target commission
 * to date and the ledger records only the delta (accrual or reversal). This avoids
 * rounding drift and makes refunds/reversals produce traceable negative entries.
 */
export type CommissionType = 'percentage' | 'fixed' | 'milestone';
export type CommissionBasis = 'collected_amount' | 'contract_value';

export interface CommissionRuleInput {
  type: CommissionType;
  /** percentage only: what the rate applies to. collected_amount = verified collections; contract_value = rate × contract value, recognised as collected. */
  basis: CommissionBasis;
  rateBps?: number | null;
  fixedAmount?: number | null; // paise
  /** fixed only: recognise proportionally to collections, or only once fully collected. */
  fixedTrigger?: 'proportional' | 'on_full_collection' | null;
  /** milestone only: milestone key (payment schedule name) → bps of that milestone's collection, or a fixed paise amount. */
  milestoneRates?: Record<string, { rateBps?: number; fixedAmount?: number }> | null;
  /** If true, GST collected from the customer is excluded from the commission basis. */
  basisExcludesTax?: boolean | null;
  /** GST charged on the commission itself (bps), as configured by finance. 0 if not applicable. */
  taxRateBps?: number | null;
}

export interface MilestoneCollection {
  key: string;
  amountDue: number; // paise
  collected: number; // verified, non-reversed paise allocated to this milestone
}

export interface CommissionState {
  contractValue: number; // gross contract value incl. tax (paise)
  contractNet: number; // contract value excl. tax (paise)
  collected: number; // cumulative verified, non-reversed collections (paise)
  milestones: MilestoneCollection[];
}

export interface CommissionComputation {
  eligibleBasis: number;
  target: number; // commission earned to date (excl. tax)
  targetTax: number;
  breakdown: { label: string; basis: number; rateBps?: number; amount: number }[];
}

function eligible(amount: number, state: CommissionState, rule: CommissionRuleInput) {
  if (!rule.basisExcludesTax || state.contractValue <= 0) return amount;
  return roundHalfUp((amount * state.contractNet) / state.contractValue);
}

export function computeCommission(rule: CommissionRuleInput, state: CommissionState): CommissionComputation {
  const collected = Math.max(0, state.collected);
  const breakdown: CommissionComputation['breakdown'] = [];
  let target = 0;
  let eligibleBasis = 0;

  if (rule.type === 'percentage') {
    const rate = rule.rateBps ?? 0;
    if (rule.basis === 'collected_amount') {
      eligibleBasis = eligible(collected, state, rule);
      target = applyBps(eligibleBasis, rate);
      breakdown.push({ label: 'Verified collections', basis: eligibleBasis, rateBps: rate, amount: target });
    } else {
      const contractBasis = rule.basisExcludesTax ? state.contractNet : state.contractValue;
      const total = applyBps(contractBasis, rate);
      const ratio = state.contractValue > 0 ? Math.min(1, collected / state.contractValue) : 0;
      eligibleBasis = contractBasis;
      target = roundHalfUp(total * ratio);
      breakdown.push({ label: `Contract value × rate, recognised at ${(ratio * 100).toFixed(2)}% collected`, basis: contractBasis, rateBps: rate, amount: target });
    }
  } else if (rule.type === 'fixed') {
    const fixed = rule.fixedAmount ?? 0;
    const ratio = state.contractValue > 0 ? Math.min(1, collected / state.contractValue) : 0;
    eligibleBasis = collected;
    target = rule.fixedTrigger === 'on_full_collection' ? (ratio >= 1 ? fixed : 0) : roundHalfUp(fixed * ratio);
    breakdown.push({ label: rule.fixedTrigger === 'on_full_collection' ? 'Fixed commission on full collection' : 'Fixed commission, proportional to collection', basis: collected, amount: target });
  } else {
    const rates = rule.milestoneRates ?? {};
    for (const m of state.milestones) {
      const r = rates[m.key];
      if (!r) continue;
      const got = Math.min(Math.max(0, m.collected), m.amountDue);
      const basis = eligible(got, state, rule);
      let amount = 0;
      if (r.rateBps !== undefined) amount = applyBps(basis, r.rateBps);
      else if (r.fixedAmount !== undefined) amount = m.amountDue > 0 ? roundHalfUp((r.fixedAmount * got) / m.amountDue) : 0;
      eligibleBasis += basis;
      target += amount;
      breakdown.push({ label: `Milestone: ${m.key}`, basis, rateBps: r.rateBps, amount });
    }
  }

  return { eligibleBasis, target, targetTax: applyBps(target, rule.taxRateBps ?? 0), breakdown };
}

/** Delta to post to the ledger given what is already (net) recorded. Negative = reversal. */
export function commissionDelta(computation: CommissionComputation, alreadyRecorded: { amount: number; tax: number }) {
  return { amount: computation.target - alreadyRecorded.amount, tax: computation.targetTax - alreadyRecorded.tax };
}
