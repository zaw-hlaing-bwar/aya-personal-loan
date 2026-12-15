import { describe, expect, it } from 'vitest';
import { defaultProductParams as P } from '../src/modules/config/defaultProductConfig.js';
import { evaluateReview, ReviewInput } from '../src/modules/reviews/review.engine.js';
import type { Assessment, Facts } from '../src/modules/assessment/engine.js';
import { deriveFeatures } from '../src/modules/assessment/features.js';
import { MockCoreBankingAdapter } from '../src/modules/corebanking/mockCoreBanking.js';

const NOW = new Date('2026-12-15T10:00:00Z');
const monthsAgo = (n: number) => new Date(NOW.getFullYear(), NOW.getMonth() - n, NOW.getDate());

const cleanFacts: Facts = {
  'screening.negativeListHit': false,
  'screening.sanctionsHit': false,
  'cbs.hasWrittenOff': false,
  'cbs.currentDpd': 0,
  'cbs.monthsSinceLastSalary': 0,
  'guarantor.eligibleCount': 1,
};

function fakeAssessment(over: { facts?: Facts; grade?: string; assessed?: number; finalLimit?: number } = {}): Assessment {
  return {
    facts: { ...cleanFacts, ...over.facts },
    score: { grade: over.grade ?? 'A', total: 800, breakdown: [] },
    income: { assessed: over.assessed ?? 1_000_000 },
    limit: { finalLimit: over.finalLimit ?? 5_200_000 },
  } as unknown as Assessment;
}

function input(over: Partial<ReviewInput> & { a?: Parameters<typeof fakeAssessment>[0] } = {}): ReviewInput {
  return {
    now: NOW,
    limit: { status: 'ACTIVE', approvedLimit: 5_000_000, validFrom: monthsAgo(2), freezeSource: null, ...over.limit },
    origin: { segment: 'PAYROLL', grade: 'A', assessedIncome: 1_000_000, ...over.origin },
    assessment: fakeAssessment(over.a),
  };
}

describe('periodic review decision', () => {
  it('clean review: no change and nothing to decide', () => {
    const r = evaluateReview(input(), P);
    expect(r.recommendation.action).toBe('NO_CHANGE');
    expect(r.needsDecision).toBe(false);
    expect(r.autoFreeze).toBe(false);
  });

  it('negative list hit: freeze immediately and ask for a decision', () => {
    const r = evaluateReview(input({ a: { facts: { 'screening.negativeListHit': true } } }), P);
    expect(r.recommendation.action).toBe('FREEZE');
    expect(r.autoFreeze).toBe(true);
    expect(r.needsDecision).toBe(true);
    expect(r.recommendation.reasons.map((x) => x.code)).toContain('REV_NEGATIVE_LIST');
  });

  it('auto-freeze can be switched off', () => {
    const p = structuredClone(P);
    p.review.autoFreeze = false;
    const r = evaluateReview(input({ a: { facts: { 'screening.negativeListHit': true } } }), p);
    expect(r.recommendation.action).toBe('FREEZE');
    expect(r.autoFreeze).toBe(false);
  });

  it('payroll salary stopped for 3 months freezes; the rule does not apply to ETB customers', () => {
    const stopped = { 'cbs.monthsSinceLastSalary': 3 };
    expect(evaluateReview(input({ a: { facts: stopped } }), P).recommendation.action).toBe('FREEZE');
    const etb = evaluateReview(input({ a: { facts: stopped }, origin: { segment: 'ETB', grade: 'A', assessedIncome: 1_000_000 } }), P);
    expect(etb.recommendation.action).toBe('NO_CHANGE');
  });

  it('already frozen and still failing: keep frozen, a human decides', () => {
    const r = evaluateReview(
      input({ limit: { status: 'FROZEN', approvedLimit: 5_000_000, validFrom: monthsAgo(2), freezeSource: 'REVIEW' }, a: { facts: { 'cbs.currentDpd': 45 } } }),
      P,
    );
    expect(r.recommendation.action).toBe('NO_CHANGE');
    expect(r.autoFreeze).toBe(false);
    expect(r.needsDecision).toBe(true);
  });

  it('frozen by a review and now clean: recommend unfreeze', () => {
    const r = evaluateReview(input({ limit: { status: 'FROZEN', approvedLimit: 5_000_000, validFrom: monthsAgo(2), freezeSource: 'REVIEW' } }), P);
    expect(r.recommendation.action).toBe('UNFREEZE');
  });

  it('frozen manually: a review never recommends unfreezing it', () => {
    const r = evaluateReview(input({ limit: { status: 'FROZEN', approvedLimit: 5_000_000, validFrom: monthsAgo(2), freezeSource: 'MANUAL' } }), P);
    expect(r.recommendation.action).toBe('NO_CHANGE');
    expect(r.needsDecision).toBe(false);
  });

  it('capacity fell: recommend a decrease, rounded down', () => {
    const r = evaluateReview(input({ a: { finalLimit: 3_150_000 } }), P);
    expect(r.recommendation.action).toBe('DECREASE');
    expect(r.recommendation.proposedLimit).toBe(3_100_000);
  });

  it('small drops within tolerance do not trigger a decrease', () => {
    expect(evaluateReview(input({ a: { finalLimit: 4_600_000 } }), P).recommendation.action).toBe('NO_CHANGE');
  });

  it('no capacity left: recommend freeze (not automatic)', () => {
    const r = evaluateReview(input({ a: { finalLimit: 0 } }), P);
    expect(r.recommendation.action).toBe('FREEZE');
    expect(r.autoFreeze).toBe(false);
  });

  it('good grade, long enough on book, more capacity: recommend an increase, capped', () => {
    const r = evaluateReview(input({ limit: { status: 'ACTIVE', approvedLimit: 5_000_000, validFrom: monthsAgo(8) }, a: { finalLimit: 9_000_000 } }), P);
    expect(r.recommendation.action).toBe('INCREASE');
    expect(r.recommendation.proposedLimit).toBe(7_500_000); // capped at +50%
    expect(r.recommendation.maxEligibleLimit).toBe(7_500_000);
  });

  it('no increase too early, for weaker grades, or when a review rule fails', () => {
    const base = { a: { finalLimit: 9_000_000 } };
    expect(evaluateReview(input(base), P).recommendation.action).toBe('NO_CHANGE'); // 2 months
    const long = { status: 'ACTIVE' as const, approvedLimit: 5_000_000, validFrom: monthsAgo(8) };
    expect(evaluateReview(input({ limit: long, a: { finalLimit: 9_000_000, grade: 'C' } }), P).recommendation.action).toBe('NO_CHANGE');
    const incomeDrop = evaluateReview(input({ limit: long, a: { finalLimit: 9_000_000, assessed: 600_000 } }), P);
    expect(incomeDrop.recommendation.action).toBe('NO_CHANGE');
    expect(incomeDrop.needsDecision).toBe(true);
    expect(incomeDrop.recommendation.reasons.map((x) => x.code)).toContain('REV_INCOME_DROP');
  });

  it('grade dropping two steps needs a decision', () => {
    const r = evaluateReview(input({ a: { grade: 'C' } }), P);
    expect(r.needsDecision).toBe(true);
    expect(r.recommendation.reasons.map((x) => x.code)).toContain('REV_GRADE_DROP');
  });
});

describe('months since last salary', () => {
  it('is 0 when salary arrived last month, and grows when it stops', async () => {
    const cbs = new MockCoreBankingAdapter(() => NOW);
    const teacher = deriveFeatures(await cbs.findCustomerByNrc('12/BAHANA(N)100001'), NOW);
    expect(teacher.monthsSinceLastSalary).toBe(0);
    const irregular = deriveFeatures(await cbs.findCustomerByNrc('9/MAHTANA(N)100003'), NOW);
    expect(irregular.monthsSinceLastSalary).toBe(1); // missed last month
    expect(deriveFeatures(await cbs.findCustomerByNrc('12/DAGAMA(N)100004'), NOW).monthsSinceLastSalary).toBeNull();
  });
});
