/**
 * Credit assessment engine. Pure functions only: no database or network access,
 * so every decision can be reproduced from its stored inputs and configuration version.
 */
import { monthlyInstalment } from '../../common/money.js';
import type { Grade, ProductParams, ScorecardAttribute, Segment } from '../config/productConfig.schema.js';
import {
  EligibilityInput,
  EligibilityOutcome,
  LimitConstraint,
  buildOutcome,
  calculateEligibleAmount,
  eligibilityFacts,
  payrollAverage,
  tenorOf,
} from './eligibility.js';
import type { CbsFeatures } from './features.js';
import { FactValue, Facts, RuleResult, evaluateRule } from './rules.js';

export { compare, evaluateRule } from './rules.js';
export type { FactValue, Facts, RuleLike, RuleResult } from './rules.js';
export type { LimitConstraint } from './eligibility.js';

export interface EmployerSnapshot {
  id: string;
  code: string;
  name: string;
  tier: string;
  isPayrollPartner: boolean;
  exposureCap: number | null;
  /** Sum of approved limits currently active for this employer's staff (excluding this application). */
  currentExposure: number;
}

export interface GuarantorCheck {
  guarantorId: string;
  fullName: string;
  nrc: string;
  age: number;
  monthlyIncome: number;
  negativeListHit: boolean;
  sanctionsHit: boolean;
  activeGuarantees: number;
  cbsCurrentDpd: number | null;
  cbsHasWrittenOff: boolean | null;
  eligible: boolean;
  reasons: string[];
}

export interface ScreeningResult {
  negativeListHit: boolean;
  negativeListMatches: { nrc: string; name: string; category: string; reason: string }[];
  sanctionsHit: boolean;
  sanctionsMatches: { name: string; list: string }[];
}

export interface AssessmentInput {
  now: Date;
  configVersion: number;
  applicant: {
    age: number;
    employmentMonths: number;
    residenceYears: number;
    dependents: number;
    declaredMonthlyIncome: number;
    declaredMonthlyObligations: number;
    documentedMonthlyIncome?: number | null;
  };
  requestedLimit: number;
  employer: EmployerSnapshot | null;
  cbs: CbsFeatures;
  screening: ScreeningResult;
  guarantors: GuarantorCheck[];
  /** Data for the AYAPay eligibility rules E01–E14. */
  eligibility: EligibilityInput;
  /** Facts the data source cannot supply (fact → reason): their rules are left for staff to confirm. */
  staffConfirm?: Record<string, string>;
}

export interface ScoreLine {
  code: string;
  label: string;
  fact: string;
  value: FactValue | undefined;
  bin: string;
  points: number;
}

export type Recommendation = 'APPROVE' | 'REFER' | 'DECLINE';

export interface Assessment {
  runAt: string;
  configVersion: number;
  scorecardVersion: string;
  segment: Segment;
  income: {
    declared: number;
    observed: number | null;
    documented: number | null;
    base: number;
    baseSource: string;
    haircutPct: number;
    assessed: number;
  };
  cbs: CbsFeatures;
  employer: EmployerSnapshot | null;
  screening: ScreeningResult;
  guarantors: GuarantorCheck[];
  facts: Facts;
  ruleResults: RuleResult[];
  knockoutFailed: boolean;
  referTriggered: boolean;
  score: { total: number; grade: Grade; breakdown: ScoreLine[] };
  pricing: { annualRatePct: number; processingFeePct: number };
  limit: {
    constraints: LimitConstraint[];
    bindingConstraint: string;
    rawLimit: number;
    finalLimit: number;
    belowMinimum: boolean;
    /** E14 amount before comparing with the request. */
    eligibleAmount: number;
    reducedOffer: boolean;
    monthlyObligations: number;
    bufferedObligations: number;
    maxInstalmentPct: number;
    maxInstalment: number;
    stressRatePct: number;
    instalmentAtFullDraw: number;
    /** All instalments (this limit fully drawn at the offered rate) as % of assessed income. */
    instalmentsToIncomePct: number | null;
    tenorMonths: number;
  };
  /** Customer-facing E01–E14 result: reject codes and messages in rule order, or the eligible amount. */
  eligibility: EligibilityOutcome;
  /** The E01–E14 input as it was, so the run can be replayed (impact preview). */
  eligibilityInput: EligibilityInput;
  recommendation: Recommendation;
  autoDecline: boolean;
  reasons: { code: string; message: string }[];
}

// ---------------------------------------------------------------- segment & income

export function determineSegment(cbs: CbsFeatures, employer: EmployerSnapshot | null, p: ProductParams): Segment {
  const isPayroll =
    cbs.isExistingCustomer &&
    cbs.payrollEmployerCode !== null &&
    employer !== null &&
    employer.code === cbs.payrollEmployerCode &&
    employer.isPayrollPartner &&
    (cbs.salaryMonths6 ?? 0) >= p.segmentation.payrollMinSalaryMonths;
  if (isPayroll) return 'PAYROLL';
  if (cbs.isExistingCustomer && cbs.monthsOfHistory >= p.segmentation.etbMinHistoryMonths) return 'ETB';
  return 'NTB';
}

export function assessIncome(segment: Segment, input: AssessmentInput, p: ProductParams): Assessment['income'] {
  const declared = input.applicant.declaredMonthlyIncome;
  const documented = input.applicant.documentedMonthlyIncome ?? null;
  const observed =
    segment === 'PAYROLL' ? (payrollAverage(input.eligibility.payrollMonths) ?? input.cbs.avgSalary) : input.cbs.avgMonthlyInflow;

  let base: number;
  let baseSource: string;
  if (segment === 'PAYROLL') {
    base = Math.min(declared, observed ?? 0);
    baseSource = base === declared ? 'declared (lower than payroll salary)' : 'average of latest 3 payroll credits';
  } else if (segment === 'ETB') {
    const evidence = documented ?? observed ?? 0;
    base = Math.min(declared, evidence);
    baseSource = base === declared ? 'declared' : documented !== null ? 'documented income' : 'average account inflow (6m)';
  } else {
    base = documented !== null ? Math.min(declared, documented) : declared;
    baseSource = documented !== null ? (base === declared ? 'declared' : 'documented income') : 'declared (not documented)';
  }
  const haircutPct = p.affordability.incomeHaircutPctBySegment[segment];
  return {
    declared,
    observed,
    documented,
    base,
    baseSource,
    haircutPct,
    assessed: Math.round(base * (1 - haircutPct / 100)),
  };
}

export function buildFacts(
  segment: Segment,
  income: Assessment['income'],
  input: AssessmentInput,
  p: ProductParams,
): Facts {
  const { cbs, applicant, employer, screening, guarantors } = input;
  const facts: Facts = {
    ...eligibilityFacts(input.eligibility, p, segment),
    segment,
    requestedLimit: input.requestedLimit,
    'applicant.age': applicant.age,
    'applicant.employmentMonths': applicant.employmentMonths,
    'applicant.residenceYears': applicant.residenceYears,
    'applicant.dependents': applicant.dependents,
    'income.declared': income.declared,
    'income.base': income.base,
    'income.assessed': income.assessed,
    'income.documented': income.documented !== null,
    'income.declaredToInflowRatio':
      cbs.avgMonthlyInflow && cbs.avgMonthlyInflow > 0
        ? Math.round((income.declared / cbs.avgMonthlyInflow) * 100) / 100
        : null,
    'employer.known': employer !== null,
    'employer.tier': employer?.tier ?? null,
    'employer.isPayrollPartner': employer?.isPayrollPartner ?? false,
    'screening.negativeListHit': screening.negativeListHit,
    'screening.sanctionsHit': screening.sanctionsHit,
    'guarantor.count': guarantors.length,
    'guarantor.eligibleCount': guarantors.filter((g) => g.eligible).length,
  };
  for (const [k, v] of Object.entries(cbs)) {
    if (v === null || ['number', 'string', 'boolean'].includes(typeof v)) facts[`cbs.${k}`] = v as FactValue;
  }
  return facts;
}

// ---------------------------------------------------------------- scoring

export function scoreAttribute(attr: ScorecardAttribute, facts: Facts): ScoreLine {
  const value = facts[attr.fact];
  const line = { code: attr.code, label: attr.label, fact: attr.fact, value };
  if (value === null || value === undefined) {
    return { ...line, bin: 'no data', points: attr.nullPoints };
  }
  if (attr.type === 'range') {
    if (typeof value !== 'number') return { ...line, bin: 'not numeric', points: attr.nullPoints };
    const bin = attr.bins.find(
      (b) => (b.min === null || b.min === undefined || value >= b.min) && (b.max === null || b.max === undefined || value < b.max),
    );
    if (!bin) return { ...line, bin: 'out of range', points: 0 };
    const label = bin.label ?? `${bin.min ?? '-∞'} to <${bin.max ?? '∞'}`;
    return { ...line, bin: label, points: bin.points };
  }
  const bin = attr.bins.find((b) => b.values.includes(value));
  if (!bin) return { ...line, bin: 'other', points: attr.defaultPoints };
  return { ...line, bin: bin.label ?? bin.values.join(', '), points: bin.points };
}

export function score(facts: Facts, p: ProductParams): Assessment['score'] {
  const breakdown = p.scorecard.attributes.map((a) => scoreAttribute(a, facts));
  const total = p.scorecard.baseScore + breakdown.reduce((s, l) => s + l.points, 0);
  const cutoffs = p.scorecard.gradeCutoffs;
  const grade = (cutoffs.find((c) => total >= c.minScore) ?? cutoffs[cutoffs.length - 1]).grade;
  return { total, grade, breakdown };
}

// ---------------------------------------------------------------- limit

export function calculateLimit(
  segment: Segment,
  grade: Grade,
  income: Assessment['income'],
  input: AssessmentInput,
  p: ProductParams,
): { limit: Assessment['limit']; pricing: Assessment['pricing']; amount: ReturnType<typeof calculateEligibleAmount> } {
  const annualRatePct = Math.min(p.pricing.annualRatePctByGrade[grade], p.pricing.maxAnnualRatePct);
  const tenor = tenorOf(input.eligibility, p);
  const monthlyObligations = input.cbs.internalMonthlyObligations + input.applicant.declaredMonthlyObligations;
  const amount = calculateEligibleAmount(
    {
      salary: income.assessed,
      requested: input.requestedLimit,
      tenorMonths: tenor,
      existingInstalments: monthlyObligations,
      segment,
      employerCap:
        input.employer && input.employer.exposureCap !== null
          ? { name: input.employer.name, remaining: input.employer.exposureCap - input.employer.currentExposure }
          : null,
    },
    p,
  );
  const finalLimit = amount.offeredAmount;
  const instalmentAtFullDraw = Math.round(monthlyInstalment(finalLimit, annualRatePct, tenor));
  const binding = input.requestedLimit <= amount.eligibleAmount && !amount.belowMinimum ? 'REQUESTED' : amount.bindingConstraint;
  return {
    amount,
    pricing: { annualRatePct, processingFeePct: p.pricing.processingFeePct },
    limit: {
      constraints: [{ code: 'REQUESTED', label: 'Requested limit', amount: input.requestedLimit }, ...amount.constraints],
      bindingConstraint: binding,
      rawLimit: Math.min(input.requestedLimit, amount.rawAmount),
      finalLimit,
      belowMinimum: amount.belowMinimum,
      eligibleAmount: amount.eligibleAmount,
      reducedOffer: amount.reducedOffer,
      monthlyObligations,
      bufferedObligations: amount.bufferedInstalments,
      maxInstalmentPct: amount.maxInstalmentPct,
      maxInstalment: amount.maxInstalment,
      stressRatePct: amount.stressRatePct,
      instalmentAtFullDraw,
      instalmentsToIncomePct:
        income.assessed > 0
          ? Math.round(((amount.bufferedInstalments + instalmentAtFullDraw) / income.assessed) * 1000) / 10
          : null,
      tenorMonths: tenor,
    },
  };
}

// ---------------------------------------------------------------- full run

const ruleReason = (r: RuleResult) =>
  `${r.rejectCode ? `[${r.rejectCode}] ` : ''}${r.description}${r.note ? ` (${r.note})` : ''}`;

export function runAssessment(input: AssessmentInput, p: ProductParams): Assessment {
  const segment = determineSegment(input.cbs, input.employer, p);
  const income = assessIncome(segment, input, p);
  const facts = buildFacts(segment, income, input, p);

  const ruleResults = p.rules.filter((r) => r.enabled).map((r) => evaluateRule(r, facts, segment, { staffConfirm: input.staffConfirm }));
  const knockouts = ruleResults.filter((r) => !r.passed && r.severity === 'KNOCKOUT');
  const refers = ruleResults.filter((r) => !r.passed && r.severity === 'REFER');

  const scoreResult = score(facts, p);
  const { limit, pricing, amount } = calculateLimit(segment, scoreResult.grade, income, input, p);
  const eligibility = buildOutcome(ruleResults, amount, p);

  const reasons: Assessment['reasons'] = [];
  let recommendation: Recommendation;
  let autoDecline = false;

  if (knockouts.length > 0) {
    recommendation = 'DECLINE';
    autoDecline = p.decision.autoDeclineOnKnockout;
    knockouts.forEach((r) => reasons.push({ code: r.code, message: ruleReason(r) }));
  } else if (limit.belowMinimum) {
    recommendation = 'DECLINE';
    autoDecline = p.decision.autoDeclineOnKnockout;
    reasons.push({
      code: 'LIMIT_BELOW_MINIMUM',
      message: `Eligible amount (E14) is below the product minimum of ${p.limits.minLimit.toLocaleString()} (binding: ${limit.bindingConstraint})`,
    });
  } else if (p.decision.autoDeclineGrades.includes(scoreResult.grade)) {
    recommendation = 'DECLINE';
    autoDecline = true;
    reasons.push({ code: 'GRADE_DECLINE', message: `Risk grade ${scoreResult.grade} is set to auto-decline` });
  } else {
    recommendation = p.decision.recommendationByGrade[scoreResult.grade];
    if (recommendation === 'DECLINE') {
      reasons.push({ code: 'GRADE_DECLINE', message: `Risk grade ${scoreResult.grade} is recommended for decline` });
    }
    if (refers.length > 0 && recommendation === 'APPROVE') recommendation = 'REFER';
    refers.forEach((r) => reasons.push({ code: r.code, message: ruleReason(r) }));
  }

  return {
    runAt: input.now.toISOString(),
    configVersion: input.configVersion,
    scorecardVersion: p.scorecard.version,
    segment,
    income,
    cbs: input.cbs,
    employer: input.employer,
    screening: input.screening,
    guarantors: input.guarantors,
    facts,
    ruleResults,
    knockoutFailed: knockouts.length > 0,
    referTriggered: refers.length > 0,
    score: scoreResult,
    pricing,
    limit,
    eligibility,
    eligibilityInput: input.eligibility,
    recommendation,
    autoDecline,
    reasons,
  };
}
