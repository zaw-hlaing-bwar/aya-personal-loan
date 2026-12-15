import { describe, expect, it } from 'vitest';
import { evaluateRule, type RuleLike } from '../src/modules/assessment/rules.js';

/** E10 as configured: knock-out when the customer has an overdue AYA loan. */
const E10 = {
  code: 'E10', description: 'No overdue AYA loan', fact: 'loans.overdueDays', operator: 'lte', value: 0,
  severity: 'KNOCKOUT', enabled: true, rejectCode: 'R10',
} as RuleLike;
const NOTE = 'Cannot be checked from AYA Pay. Staff to confirm.';

describe('a rule on data the source cannot supply', () => {
  it('is left for staff to confirm: it neither passes on the empty default nor rejects', () => {
    const r = evaluateRule(E10, { 'loans.overdueDays': 0 }, 'ETB', { staffConfirm: { 'loans.overdueDays': NOTE } });
    expect(r).toMatchObject({ manual: true, applicable: false, actual: null, note: NOTE });
  });

  it('is evaluated as usual when the source has loan data', () => {
    const overdue = evaluateRule(E10, { 'loans.overdueDays': 45 }, 'ETB', {});
    expect(overdue.manual).toBeUndefined();
    expect(overdue).toMatchObject({ applicable: true, passed: false });
    expect(evaluateRule(E10, { 'loans.overdueDays': 0 }, 'ETB', {})).toMatchObject({ applicable: true, passed: true });
  });

  it('leaves other rules alone', () => {
    const other = { ...E10, code: 'E09', fact: 'loan.tenorMonths' } as RuleLike;
    const r = evaluateRule(other, { 'loan.tenorMonths': 0 }, 'ETB', { staffConfirm: { 'loans.overdueDays': NOTE } });
    expect(r.manual).toBeUndefined();
    expect(r.passed).toBe(true);
  });
});
