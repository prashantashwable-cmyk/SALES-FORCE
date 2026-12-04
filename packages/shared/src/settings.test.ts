import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, SETTING_KEYS } from './config-defaults';
import { SETTING_SCHEMAS } from './setting-schemas';

describe('setting schemas', () => {
  it.each(SETTING_KEYS)('default %s is valid', (key) => {
    const r = SETTING_SCHEMAS[key].safeParse(DEFAULT_SETTINGS[key]);
    expect(r.success, JSON.stringify(!r.success && r.error.issues)).toBe(true);
  });
  it('rejects a payment schedule that does not total 100%', () => {
    const bad = { ...DEFAULT_SETTINGS.quotation, defaultPaymentSchedule: [{ name: 'All', percentageBps: 9000, dueDays: 0 }] };
    expect(SETTING_SCHEMAS.quotation.safeParse(bad).success).toBe(false);
  });
  it('rejects approval routing to an unknown role', () => {
    const bad = { ...DEFAULT_SETTINGS.approval_routing, refund: [{ role: 'intern', label: 'Intern' }] };
    expect(SETTING_SCHEMAS.approval_routing.safeParse(bad).success).toBe(false);
  });
});
