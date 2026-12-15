import { describe, expect, it } from 'vitest';
import { defaultProductParams as P } from '../src/modules/config/defaultProductConfig.js';
import { productParamsSchema } from '../src/modules/config/productConfig.schema.js';
import { compare, determineSegment, evaluateRule, runAssessment, scoreAttribute } from '../src/modules/assessment/engine.js';
import { deriveFeatures } from '../src/modules/assessment/features.js';
import { monthlyInstalment, principalFromInstalment } from '../src/common/money.js';
import { NOW, cbsMock, cleanScreening, goodGuarantor, inputFor, moe } from './fixtures.js';

const codes = (a: { reasons: { code: string }[] }) => a.reasons.map((r) => r.code);

describe('default product config', () => {
  it('passes its own schema validation', () => {
    expect(productParamsSchema.safeParse(P).success).toBe(true);
  });

  it('rejects a between rule whose bounds are not [min, max]', () => {
    const bad = structuredClone(P);
    bad.rules[0].value = [59, 20];
    expect(productParamsSchema.safeParse(bad).success).toBe(false);
  });

  it('rejects zero guarantors (guarantors are always required)', () => {
    const bad = structuredClone(P);
    bad.guarantor.minCount = 0;
    expect(productParamsSchema.safeParse(bad).success).toBe(false);
  });
});

describe('money helpers', () => {
  it('instalment and principal are inverse', () => {
    const inst = monthlyInstalment(10_000_000, 14, 24);
    expect(principalFromInstalment(inst, 14, 24)).toBeCloseTo(10_000_000, 0);
  });
});

describe('features from core banking', () => {
  it('returns empty features for unknown customers', () => {
    const f = deriveFeatures(null, NOW);
    expect(f.isExistingCustomer).toBe(false);
    expect(f.currentDpd).toBeNull();
  });

  it('derives salary regularity and obligations', async () => {
    const f = deriveFeatures(await cbsMock.findCustomerByNrc('9/MAHTANA(N)100003'), NOW);
    expect(f.salaryMonths6).toBe(4);
    expect(f.salaryRegularity).toBeCloseTo(0.67, 2);
    expect(f.internalMonthlyObligations).toBe(110_000);
    expect(f.maxDpd12m).toBe(15);
  });
});

describe('segmentation', () => {
  it('payroll requires the application employer to match the payroll employer', async () => {
    const f = deriveFeatures(await cbsMock.findCustomerByNrc('12/BAHANA(N)100001'), NOW);
    expect(determineSegment(f, moe, P)).toBe('PAYROLL');
    expect(determineSegment(f, { ...moe, code: 'OTHER' }, P)).toBe('ETB');
  });

  it('short history customers are NTB', async () => {
    const f = deriveFeatures(await cbsMock.findCustomerByNrc('14/PATHANA(N)100008'), NOW);
    expect(determineSegment(f, null, P)).toBe('NTB');
  });
});

describe('rules', () => {
  const e10 = P.rules.find((r) => r.code === 'NO_WRITE_OFF')!;
  it('skips rules scoped to other segments', () => {
    const r = evaluateRule(e10, { 'cbs.hasWrittenOff': null }, 'NTB');
    expect(r.applicable).toBe(false);
    expect(r.passed).toBe(true);
  });
  it('fails when data is missing; skips facts the source lacks when asked to', () => {
    expect(evaluateRule(e10, { 'cbs.hasWrittenOff': null }, 'ETB').passed).toBe(false);
    // A fact the data source does not have at all is not checked in eligibility screening.
    const skipped = evaluateRule(e10, {}, 'ETB', { unknownFacts: 'skip' });
    expect(skipped).toMatchObject({ applicable: false, passed: true });
  });
  it('compares values, including inclusive between', () => {
    expect(compare(5, 'gte', 5)).toBe(true);
    expect(compare('A', 'in', ['A', 'B'])).toBe(true);
    expect(compare('5', 'gte', 5)).toBe(false);
    expect(compare(20, 'between', [20, 59])).toBe(true);
    expect(compare(59, 'between', [20, 59])).toBe(true);
    expect(compare(60, 'between', [20, 59])).toBe(false);
  });
  it('applies a rule only when its conditions hold', () => {
    const e07 = P.rules.find((r) => r.code === 'E07')!;
    const salaried = { 'employment.type': 'SALARIED', 'employment.currentJobMonths': 3 };
    expect(evaluateRule(e07, salaried, 'PAYROLL')).toMatchObject({ applicable: true, passed: false, rejectCode: 'R07' });
    const partTime = { 'employment.type': 'PART_TIME', 'employment.currentJobMonths': 3 };
    expect(evaluateRule(e07, partTime, 'PAYROLL')).toMatchObject({ applicable: false, passed: true });
  });
});

describe('scoring', () => {
  it('uses half-open range bins', () => {
    const attr = P.scorecard.attributes.find((a) => a.code === 'INCOME')!;
    expect(scoreAttribute(attr, { 'income.assessed': 499_999 }).points).toBe(20);
    expect(scoreAttribute(attr, { 'income.assessed': 500_000 }).points).toBe(60);
  });
  it('gives null points when data is missing', () => {
    const attr = P.scorecard.attributes.find((a) => a.code === 'MAX_DPD')!;
    expect(scoreAttribute(attr, { 'cbs.maxDpd12m': null }).points).toBe(30);
  });
});

describe('full assessment', () => {
  it('payroll teacher: approved, with the E14 amount (5 x salary) offered against a higher request', async () => {
    const a = runAssessment(await inputFor('12/BAHANA(N)100001'), P);
    expect(a.segment).toBe('PAYROLL');
    expect(a.knockoutFailed, JSON.stringify(a.reasons)).toBe(false);
    expect(['A', 'B']).toContain(a.score.grade);
    expect(a.recommendation).toBe('APPROVE');
    // 650,000 salary x 5 = 3,250,000, rounded down to 3,200,000; 5,000,000 was requested.
    expect(a.limit.bindingConstraint).toBe('SALARY_MULTIPLE');
    expect(a.limit.eligibleAmount).toBe(3_200_000);
    expect(a.limit.finalLimit).toBe(3_200_000);
    expect(a.limit.reducedOffer).toBe(true);
    expect(a.eligibility).toMatchObject({ eligible: true, failures: [], eligibleAmount: 3_200_000, offeredAmount: 3_200_000 });
    expect(a.eligibility.messageEn).toContain('3,200,000');
  });

  it('current arrears is a knock-out (E10) and auto-declines', async () => {
    const a = runAssessment(await inputFor('12/THAKATA(N)100005', { employer: null }), P);
    expect(a.knockoutFailed).toBe(true);
    expect(codes(a)).toContain('E10');
    expect(a.eligibility.rejectCodes).toContain('R10');
    expect(a.autoDecline).toBe(true);
  });

  it('written-off facility is a knock-out', async () => {
    const a = runAssessment(await inputFor('5/MAYANA(N)100006', { employer: null }), P);
    expect(codes(a)).toContain('NO_WRITE_OFF');
  });

  it('salary missed last month breaks the consecutive payroll run (E04)', async () => {
    const emp = { ...moe, code: 'MOU-SMM', tier: 'MOU_PARTNER' };
    const a = runAssessment(await inputFor('9/MAHTANA(N)100003', { employer: emp }, { declaredSalary: 900_000 }), P);
    expect(a.knockoutFailed).toBe(true);
    expect(codes(a)).toContain('E04');
  });

  it('past arrears over 30 days refers instead of approving', async () => {
    const input = await inputFor('12/BAHANA(N)100001');
    input.cbs = { ...input.cbs, maxDpd12m: 45 };
    const a = runAssessment(input, P);
    expect(a.knockoutFailed).toBe(false);
    expect(a.referTriggered).toBe(true);
    expect(a.recommendation).not.toBe('APPROVE');
  });

  it('negative list hit is a knock-out (E13)', async () => {
    const a = runAssessment(await inputFor('12/BAHANA(N)100001', { screening: { ...cleanScreening, negativeListHit: true } }), P);
    expect(codes(a)).toContain('E13');
    expect(a.eligibility.rejectCodes).toContain('R13');
  });

  it('no eligible guarantor is a knock-out', async () => {
    const a = runAssessment(await inputFor('12/BAHANA(N)100001', { guarantors: [{ ...goodGuarantor, eligible: false }] }), P);
    expect(codes(a)).toContain('GUARANTOR_ELIGIBLE');
  });

  it('returns every failure in rule order, with reject codes and messages in both languages', async () => {
    const a = runAssessment(
      await inputFor('12/BAHANA(N)100001', {}, { mobileRegisteredOwnName: false, tenorMonths: 48, hrLetterDate: new Date('2026-10-01') }),
      P,
    );
    expect(a.eligibility.failures.map((f) => f.code)).toEqual(['E03', 'E09', 'E11']);
    expect(a.eligibility.rejectCodes).toEqual(['R03', 'R09', 'R11']);
    expect(a.eligibility.messages.every((m) => m.en && m.my)).toBe(true);
  });

  it('declared salary more than 10% away from payroll credits fails E06', async () => {
    const a = runAssessment(await inputFor('12/BAHANA(N)100001', {}, { declaredSalary: 800_000 }), P);
    expect(codes(a)).toContain('E06');
  });

  it('NTB applicant uses declared income with a haircut; without AYA payroll E04 fails', async () => {
    const a = runAssessment(
      await inputFor('7/PAKHANA(N)555555', {
        employer: null,
        requestedLimit: 50_000_000,
        applicant: {
          age: 40, employmentMonths: 120, residenceYears: 10, dependents: 1,
          declaredMonthlyIncome: 10_000_000, declaredMonthlyObligations: 0, documentedMonthlyIncome: 10_000_000,
        },
      }),
      P,
    );
    expect(a.segment).toBe('NTB');
    expect(a.income.assessed).toBe(8_000_000);
    expect(codes(a)).toContain('E04');
    expect(a.limit.finalLimit).toBeLessThanOrEqual(P.limits.segmentCaps.NTB);
  });

  it('employer exposure cap limits the amount', async () => {
    const a = runAssessment(
      await inputFor('12/BAHANA(N)100001', { employer: { ...moe, exposureCap: 10_000_000, currentExposure: 9_000_000 } }),
      P,
    );
    expect(a.limit.bindingConstraint).toBe('EMPLOYER_CAP');
    expect(a.limit.finalLimit).toBe(1_000_000);
  });

  it('existing instalments reduce affordability', async () => {
    const base = runAssessment(await inputFor('12/BAHANA(N)100001'), P);
    const input = await inputFor('12/BAHANA(N)100001', {
      applicant: { ...(await inputFor('12/BAHANA(N)100001')).applicant, declaredMonthlyObligations: 150_000 },
    });
    const withDebt = runAssessment(input, P);
    expect(withDebt.limit.maxInstalment).toBe(base.limit.maxInstalment - 150_000);
    expect(withDebt.limit.finalLimit).toBeLessThan(base.limit.finalLimit);
  });

  it('an eligible amount below the minimum declines with R14', async () => {
    const input = await inputFor('12/BAHANA(N)100001', { employer: { ...moe, exposureCap: 10_000_000, currentExposure: 9_800_000 } });
    const a = runAssessment(input, P);
    expect(a.limit.belowMinimum).toBe(true);
    expect(a.eligibility.eligible).toBe(false);
    expect(a.eligibility.rejectCodes).toContain('R14');
  });
});

describe('payroll features', () => {
  it('counts the consecutive payroll run', async () => {
    const f = deriveFeatures(await cbsMock.findCustomerByNrc('12/BAHANA(N)100001'), NOW);
    expect(f.payrollConsecutiveMonths).toBeGreaterThanOrEqual(3);
  });
});
