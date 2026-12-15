import { describe, expect, it } from 'vitest';
import { buildFacts, determineSegment, runAssessment } from '../src/modules/assessment/engine.js';
import { defaultProductParams as P } from '../src/modules/config/defaultProductConfig.js';
import { FACTS } from '../src/modules/config/facts.js';
import { checkProposal } from '../src/modules/config/proposalChecks.js';
import { reviewFacts } from '../src/modules/reviews/review.engine.js';
import { NOW, inputFor } from './fixtures.js';

const sampleInput = () => inputFor('12/BAHANA(N)100001', { employer: null });

const idx = (code: string) => P.rules.findIndex((r) => r.code === code);

describe('fact catalogue', () => {
  it('lists exactly the facts the engines produce (except the customer id)', async () => {
    const input = await sampleInput();
    const a = runAssessment(input, P);
    const produced = Object.keys(
      reviewFacts({
        now: NOW,
        limit: { status: 'ACTIVE', approvedLimit: 1, validFrom: NOW },
        origin: { segment: 'ETB', grade: 'B', assessedIncome: 1 },
        assessment: a,
      }),
    ).filter((k) => k !== 'cbs.customerId');
    expect(FACTS.map((f) => f.key).sort()).toEqual(produced.sort());
    // and the application-scope ones are what buildFacts makes
    const seg = determineSegment(input.cbs, input.employer, P);
    const appKeys = Object.keys(buildFacts(seg, a.income, input, P)).filter((k) => k !== 'cbs.customerId');
    expect(FACTS.filter((f) => f.scope === 'application').map((f) => f.key).sort()).toEqual(appKeys.sort());
  });
});

describe('checkProposal', () => {
  it('accepts the default configuration; the only warning is the rule switched off until confirmed', () => {
    const r = checkProposal(P);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([{ path: 'rules', message: '1 policy rule(s) are switched off' }]);
    expect(P.rules.filter((x) => !x.enabled).map((x) => x.code)).toEqual(['E01_MATURITY']);
    expect(r.params).not.toBeNull();
  });

  it('returns schema errors with paths', () => {
    const bad = structuredClone(P);
    bad.limits.minLimit = 99_000_000;
    const r = checkProposal(bad);
    expect(r.params).toBeNull();
    expect(r.errors).toContainEqual({ path: 'limits.minLimit', message: 'minLimit must be <= maxLimit' });
  });

  it('rejects unknown facts and review-only facts in policy rules', () => {
    const bad = structuredClone(P);
    bad.rules[0].fact = 'applicant.agee';
    bad.rules[1].fact = 'review.gradeDrop';
    const paths = checkProposal(bad).errors.map((e) => e.path);
    expect(paths).toEqual(expect.arrayContaining(['rules.0.fact', 'rules.1.fact']));
  });

  it('rejects values that do not fit the fact', () => {
    const bad = structuredClone(P);
    bad.rules[idx('E04')].value = 'three'; // payroll months gte "three"
    bad.rules[idx('E13')].value = 'no'; // watchlist eq "no"
    bad.rules.push({ code: 'SEG', description: 'x', fact: 'segment', operator: 'in', value: ['PAYROLL', 'VIP'], severity: 'REFER', enabled: true });
    bad.rules.push({ code: 'TIER', description: 'x', fact: 'employer.tier', operator: 'gt', value: 1, severity: 'REFER', enabled: true });
    const n = P.rules.length;
    const errs = checkProposal(bad).errors;
    expect(errs.map((e) => e.path)).toEqual([`rules.${idx('E04')}.value`, `rules.${idx('E13')}.value`, `rules.${n}.value`, `rules.${n + 1}.operator`]);
  });

  it('allows review facts in review rules', () => {
    const p = structuredClone(P);
    p.review.rules[0].fact = 'review.monthsActive';
    p.review.rules[0].operator = 'gte';
    p.review.rules[0].value = 1;
    expect(checkProposal(p).errors).toEqual([]);
  });

  it('rejects range scoring on a non-numeric fact and backwards bins', () => {
    const bad = structuredClone(P);
    const attr = bad.scorecard.attributes.find((a) => a.code === 'AGE')!;
    attr.fact = 'segment';
    const inc = bad.scorecard.attributes.find((a) => a.code === 'INCOME')!;
    if (inc.type === 'range') inc.bins[1] = { min: 900_000, max: 500_000, points: 1 };
    const paths = checkProposal(bad).errors.map((e) => e.path);
    expect(paths.some((p) => p.endsWith('.type'))).toBe(true);
    expect(paths.some((p) => p.endsWith('.bins.1.max'))).toBe(true);
  });

  it('warns about caps above the maximum, rates above the ceiling and switched-off rules', () => {
    const p = structuredClone(P);
    p.limits.segmentCaps.NTB = 40_000_000;
    p.pricing.annualRatePctByGrade.E = 20;
    p.rules[idx('E13')].enabled = false; // the watchlist rule
    const r = checkProposal(p);
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.path)).toEqual(
      expect.arrayContaining(['limits.segmentCaps.NTB', 'pricing.annualRatePctByGrade.E', 'rules']),
    );
    expect(r.warnings.some((w) => w.message.includes('negative list'))).toBe(true);
  });

  it('warns when a knock-out rule has no reject code or customer message', () => {
    const p = structuredClone(P);
    delete p.rules[idx('E03')].rejectCode;
    delete p.rules[idx('E04')].messageMy;
    const paths = checkProposal(p).warnings.map((w) => w.path);
    expect(paths).toEqual(expect.arrayContaining([`rules.${idx('E03')}.rejectCode`, `rules.${idx('E04')}.rejectCode`]));
  });

  it('checks the conditions of a rule like the rule itself', () => {
    const bad = structuredClone(P);
    bad.rules[idx('E07')].when = [{ fact: 'employment.type', operator: 'in', value: ['SALARIED', 'ASTRONAUT'] }];
    expect(checkProposal(bad).errors.map((e) => e.path)).toContain(`rules.${idx('E07')}.when.0.value`);
  });
});
