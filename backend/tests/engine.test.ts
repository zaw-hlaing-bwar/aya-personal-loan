import { describe, expect, it } from 'vitest';
import { defaultProductParams as P } from '../src/modules/config/defaultProductConfig.js';
import { productParamsSchema } from '../src/modules/config/productConfig.schema.js';
import {
  AssessmentInput,
  EmployerSnapshot,
  compare,
  determineSegment,
  evaluateRule,
  runAssessment,
  scoreAttribute,
  selectApprovalTier,
} from '../src/modules/assessment/engine.js';
import { deriveFeatures, CbsFeatures } from '../src/modules/assessment/features.js';
import { MockCoreBankingAdapter } from '../src/modules/corebanking/mockCoreBanking.js';
import { monthlyInstalment, principalFromInstalment } from '../src/common/money.js';

const NOW = new Date('2026-12-15T10:00:00Z');
const cbsMock = new MockCoreBankingAdapter(() => NOW);

const moe: EmployerSnapshot = {
  id: 'e1', code: 'GOV-MOE', name: 'Ministry of Education', tier: 'GOVERNMENT',
  isPayrollPartner: true, exposureCap: null, currentExposure: 0,
};

const cleanScreening = { negativeListHit: false, negativeListMatches: [], sanctionsHit: false, sanctionsMatches: [] };
const goodGuarantor = {
  guarantorId: 'g1', fullName: 'G', nrc: '12/BAHANA(N)999999', age: 45, monthlyIncome: 800_000,
  negativeListHit: false, sanctionsHit: false, activeGuarantees: 0, cbsCurrentDpd: null, cbsHasWrittenOff: null,
  eligible: true, reasons: [],
};

async function inputFor(nrc: string, over: Partial<AssessmentInput> = {}): Promise<AssessmentInput> {
  const cbs = deriveFeatures(await cbsMock.findCustomerByNrc(nrc), NOW);
  return {
    now: NOW,
    configVersion: 1,
    applicant: {
      age: 38, employmentMonths: 60, residenceYears: 6, dependents: 2,
      declaredMonthlyIncome: 700_000, declaredMonthlyObligations: 0, documentedMonthlyIncome: null,
    },
    requestedLimit: 5_000_000,
    employer: moe,
    cbs,
    screening: cleanScreening,
    guarantors: [goodGuarantor],
    ...over,
  };
}

describe('default product config', () => {
  it('passes its own schema validation', () => {
    expect(productParamsSchema.safeParse(P).success).toBe(true);
  });

  it('rejects an approval tier list whose last tier has an upper bound', () => {
    const bad = structuredClone(P);
    bad.approval.tiers[bad.approval.tiers.length - 1].maxAmount = 99;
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
  const rule = P.rules.find((r) => r.code === 'NO_CURRENT_DPD')!;
  it('skips rules scoped to other segments', () => {
    const r = evaluateRule(rule, { 'cbs.currentDpd': null }, 'NTB');
    expect(r.applicable).toBe(false);
    expect(r.passed).toBe(true);
  });
  it('fails when data is missing', () => {
    const r = evaluateRule(rule, { 'cbs.currentDpd': null }, 'ETB');
    expect(r.passed).toBe(false);
  });
  it('compares values', () => {
    expect(compare(5, 'gte', 5)).toBe(true);
    expect(compare('A', 'in', ['A', 'B'])).toBe(true);
    expect(compare('5', 'gte', 5)).toBe(false);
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
  it('payroll teacher: approved recommendation with an affordable, rounded limit', async () => {
    const a = runAssessment(await inputFor('12/BAHANA(N)100001'), P);
    expect(a.segment).toBe('PAYROLL');
    expect(a.knockoutFailed).toBe(false);
    expect(['A', 'B']).toContain(a.score.grade);
    expect(a.recommendation).toBe('APPROVE');
    expect(a.limit.finalLimit % P.limits.roundingUnit).toBe(0);
    expect(a.limit.finalLimit).toBeGreaterThanOrEqual(P.limits.minLimit);
    expect(a.limit.dbrAtFullDrawPct!).toBeLessThanOrEqual(a.limit.dbrCapPct);
    expect(a.approvalTier?.steps.length).toBeGreaterThan(0);
  });

  it('current arrears is a knock-out and auto-declines', async () => {
    const a = runAssessment(await inputFor('12/THAKATA(N)100005', { employer: null }), P);
    expect(a.segment).toBe('ETB');
    expect(a.knockoutFailed).toBe(true);
    expect(a.reasons.map((r) => r.code)).toContain('NO_CURRENT_DPD');
    expect(a.autoDecline).toBe(true);
    expect(a.approvalTier).toBeNull();
  });

  it('written-off facility is a knock-out', async () => {
    const a = runAssessment(await inputFor('5/MAYANA(N)100006', { employer: null }), P);
    expect(a.reasons.map((r) => r.code)).toContain('NO_WRITE_OFF');
  });

  it('irregular salary refers instead of approving', async () => {
    const emp = { ...moe, code: 'MOU-SMM', tier: 'MOU_PARTNER' };
    const a = runAssessment(await inputFor('9/MAHTANA(N)100003', { employer: emp }), P);
    expect(a.segment).toBe('PAYROLL');
    expect(a.referTriggered).toBe(true);
    expect(a.recommendation).not.toBe('APPROVE');
  });

  it('negative list hit is a knock-out', async () => {
    const a = runAssessment(
      await inputFor('12/BAHANA(N)100001', { screening: { ...cleanScreening, negativeListHit: true } }),
      P,
    );
    expect(a.reasons.map((r) => r.code)).toContain('NEGATIVE_LIST');
  });

  it('no eligible guarantor is a knock-out', async () => {
    const a = runAssessment(
      await inputFor('12/BAHANA(N)100001', { guarantors: [{ ...goodGuarantor, eligible: false }] }),
      P,
    );
    expect(a.reasons.map((r) => r.code)).toContain('GUARANTOR_ELIGIBLE');
  });

  it('NTB applicant uses declared income with a haircut and is capped by the NTB segment cap', async () => {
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
    expect(a.limit.finalLimit).toBeLessThanOrEqual(P.limits.segmentCaps.NTB);
  });

  it('employer exposure cap limits the amount', async () => {
    const a = runAssessment(
      await inputFor('12/BAHANA(N)100001', { employer: { ...moe, exposureCap: 10_000_000, currentExposure: 9_000_000 } }),
      P,
    );
    expect(a.limit.finalLimit).toBeLessThanOrEqual(1_000_000);
  });

  it('declared obligations reduce affordability', async () => {
    const base = runAssessment(await inputFor('12/BAHANA(N)100001'), P);
    const input = await inputFor('12/BAHANA(N)100001');
    input.applicant.declaredMonthlyObligations = 150_000;
    const withDebt = runAssessment(input, P);
    expect(withDebt.limit.maxInstalment).toBeLessThan(base.limit.maxInstalment);
  });
});

describe('approval tiers', () => {
  it('picks the tier by amount', () => {
    expect(selectApprovalTier(5_000_000, P).steps).toHaveLength(3);
    expect(selectApprovalTier(5_000_001, P).steps).toHaveLength(4);
    expect(selectApprovalTier(25_000_000, P).steps.at(-1)!.role).toBe('CREDIT_COMMITTEE');
  });
});

// Silence unused-type lint for CbsFeatures import in editors.
export type _T = CbsFeatures;
