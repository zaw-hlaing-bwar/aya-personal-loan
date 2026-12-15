/**
 * Credit assessment engine. Pure functions only: no database or network access,
 * so every decision can be reproduced from its stored inputs and configuration version.
 */
import { monthlyInstalment, principalFromInstalment, roundDown } from '../../common/money.js';
import type {
  Grade,
  ProductParams,
  Rule,
  ScorecardAttribute,
  Segment,
} from '../config/productConfig.schema.js';
import type { CbsFeatures } from './features.js';

export type FactValue = number | string | boolean | null;
export type Facts = Record<string, FactValue>;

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
}

/** Policy rules (KNOCKOUT/REFER) and review rules (FREEZE/REVIEW) share this shape. */
export type RuleLike = Omit<Rule, 'severity'> & { severity: string };

export interface RuleResult {
  code: string;
  description: string;
  severity: string;
  fact: string;
  operator: Rule['operator'];
  expected: Rule['value'];
  actual: FactValue | undefined;
  applicable: boolean;
  passed: boolean;
  note?: string;
}

export interface ScoreLine {
  code: string;
  label: string;
  fact: string;
  value: FactValue | undefined;
  bin: string;
  points: number;
}

export interface LimitConstraint {
  code: string;
  label: string;
  amount: number | null;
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
    monthlyObligations: number;
    bufferedObligations: number;
    dbrCapPct: number;
    maxInstalment: number;
    instalmentAtFullDraw: number;
    dbrAtFullDrawPct: number | null;
    assumedTenorMonths: number;
  };
  recommendation: Recommendation;
  autoDecline: boolean;
  reasons: { code: string; message: string }[];
  approvalTier: { name: string; steps: { name: string; role: string }[] } | null;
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
  const observed = segment === 'PAYROLL' ? input.cbs.avgSalary : input.cbs.avgMonthlyInflow;

  let base: number;
  let baseSource: string;
  if (segment === 'PAYROLL') {
    base = Math.min(declared, observed ?? 0);
    baseSource = base === declared ? 'declared (lower than payroll salary)' : 'average payroll salary (6m)';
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
): Facts {
  const { cbs, applicant, employer, screening, guarantors } = input;
  const facts: Facts = {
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
  for (const [k, v] of Object.entries(cbs)) facts[`cbs.${k}`] = v as FactValue;
  return facts;
}

// ---------------------------------------------------------------- rules

export function evaluateRule(rule: RuleLike, facts: Facts, segment: Segment): RuleResult {
  const base = {
    code: rule.code,
    description: rule.description,
    severity: rule.severity,
    fact: rule.fact,
    operator: rule.operator,
    expected: rule.value,
    actual: facts[rule.fact],
  };
  if (rule.segments && rule.segments.length > 0 && !rule.segments.includes(segment)) {
    return { ...base, applicable: false, passed: true, note: `Not applicable to ${segment}` };
  }
  const actual = facts[rule.fact];
  if (actual === undefined) {
    return { ...base, applicable: true, passed: false, note: `Unknown fact "${rule.fact}"` };
  }
  if (actual === null) {
    return { ...base, applicable: true, passed: false, note: 'Data not available' };
  }
  return { ...base, applicable: true, passed: compare(actual, rule.operator, rule.value) };
}

export function compare(actual: FactValue, op: Rule['operator'], expected: Rule['value']): boolean {
  switch (op) {
    case 'eq':
      return actual === expected;
    case 'neq':
      return actual !== expected;
    case 'in':
      return Array.isArray(expected) && expected.includes(actual);
    case 'notIn':
      return Array.isArray(expected) && !expected.includes(actual);
    default: {
      if (typeof actual !== 'number' || typeof expected !== 'number') return false;
      if (op === 'gt') return actual > expected;
      if (op === 'gte') return actual >= expected;
      if (op === 'lt') return actual < expected;
      return actual <= expected; // lte
    }
  }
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
): { limit: Assessment['limit']; pricing: Assessment['pricing'] } {
  const annualRatePct = Math.min(p.pricing.annualRatePctByGrade[grade], p.pricing.maxAnnualRatePct);
  const tenor = p.affordability.assumedTenorMonths;
  const assessed = income.assessed;

  const monthlyObligations = input.cbs.internalMonthlyObligations + input.applicant.declaredMonthlyObligations;
  const bufferedObligations = Math.round(monthlyObligations * (1 + p.affordability.obligationBufferPct / 100));
  const dbrCapPct = p.affordability.dbrCapPctByGrade[grade];
  const maxInstalment = Math.max(0, Math.round(assessed * (dbrCapPct / 100) - bufferedObligations));

  const constraints: LimitConstraint[] = [
    { code: 'REQUESTED', label: 'Requested limit', amount: input.requestedLimit },
    { code: 'PRODUCT_MAX', label: 'Product maximum', amount: p.limits.maxLimit },
    { code: 'SEGMENT_CAP', label: `${segment} segment cap`, amount: p.limits.segmentCaps[segment] },
    {
      code: 'INCOME_MULTIPLE',
      label: `${p.incomeMultipleByGrade[grade]}× assessed income (grade ${grade})`,
      amount: Math.round(assessed * p.incomeMultipleByGrade[grade]),
    },
    {
      code: 'AFFORDABILITY',
      label: `Affordability (DBR ${dbrCapPct}%, ${tenor}m at ${annualRatePct}%)`,
      amount: Math.round(principalFromInstalment(maxInstalment, annualRatePct, tenor)),
    },
  ];
  if (input.employer && input.employer.exposureCap !== null) {
    constraints.push({
      code: 'EMPLOYER_CAP',
      label: `Remaining exposure cap for ${input.employer.name}`,
      amount: Math.max(0, input.employer.exposureCap - input.employer.currentExposure),
    });
  }

  const binding = constraints.reduce((min, c) => (c.amount !== null && (min.amount === null || c.amount < min.amount) ? c : min));
  const rawLimit = binding.amount ?? 0;
  let finalLimit = roundDown(rawLimit, p.limits.roundingUnit);
  const belowMinimum = finalLimit < p.limits.minLimit;
  if (belowMinimum) finalLimit = 0;

  const instalmentAtFullDraw = Math.round(monthlyInstalment(finalLimit, annualRatePct, tenor));
  return {
    pricing: { annualRatePct, processingFeePct: p.pricing.processingFeePct },
    limit: {
      constraints,
      bindingConstraint: binding.code,
      rawLimit,
      finalLimit,
      belowMinimum,
      monthlyObligations,
      bufferedObligations,
      dbrCapPct,
      maxInstalment,
      instalmentAtFullDraw,
      dbrAtFullDrawPct:
        assessed > 0 ? Math.round(((bufferedObligations + instalmentAtFullDraw) / assessed) * 1000) / 10 : null,
      assumedTenorMonths: tenor,
    },
  };
}

export function selectApprovalTier(amount: number, p: ProductParams) {
  const tier = p.approval.tiers.find((t) => t.maxAmount === null || amount <= t.maxAmount)!;
  return { name: tier.name, steps: tier.steps.map((s) => ({ name: s.name, role: s.role })) };
}

// ---------------------------------------------------------------- full run

export function runAssessment(input: AssessmentInput, p: ProductParams): Assessment {
  const segment = determineSegment(input.cbs, input.employer, p);
  const income = assessIncome(segment, input, p);
  const facts = buildFacts(segment, income, input);

  const ruleResults = p.rules.filter((r) => r.enabled).map((r) => evaluateRule(r, facts, segment));
  const knockouts = ruleResults.filter((r) => !r.passed && r.severity === 'KNOCKOUT');
  const refers = ruleResults.filter((r) => !r.passed && r.severity === 'REFER');

  const scoreResult = score(facts, p);
  const { limit, pricing } = calculateLimit(segment, scoreResult.grade, income, input, p);

  const reasons: Assessment['reasons'] = [];
  let recommendation: Recommendation;
  let autoDecline = false;

  if (knockouts.length > 0) {
    recommendation = 'DECLINE';
    autoDecline = p.decision.autoDeclineOnKnockout;
    knockouts.forEach((r) => reasons.push({ code: r.code, message: r.description + (r.note ? ` (${r.note})` : '') }));
  } else if (limit.belowMinimum) {
    recommendation = 'DECLINE';
    autoDecline = p.decision.autoDeclineOnKnockout;
    reasons.push({
      code: 'LIMIT_BELOW_MINIMUM',
      message: `Calculated limit is below the product minimum of ${p.limits.minLimit.toLocaleString()} (binding: ${limit.bindingConstraint})`,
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
    refers.forEach((r) => reasons.push({ code: r.code, message: r.description + (r.note ? ` (${r.note})` : '') }));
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
    recommendation,
    autoDecline,
    reasons,
    approvalTier: autoDecline ? null : selectApprovalTier(limit.finalLimit, p),
  };
}
