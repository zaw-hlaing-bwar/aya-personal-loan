/**
 * AYAPay Personal Loan eligibility (rules E01–E14). Pure functions: the same input and
 * configuration always give the same answer, so results can be reproduced and tested.
 *
 * Two callers:
 *  - origination (engine.ts) builds EligibilityInput from the application and core banking;
 *  - eligibility screening (runEligibility) takes a flat customer profile, e.g. imported test data.
 */
import { addMonths, ageOn, principalFromInstalment, roundDown } from '../../common/money.js';
import { NRC_REGEX, normalizeNrc } from '../../common/validate.js';
import type { ProductParams, Segment } from '../config/productConfig.schema.js';
import { Facts, RuleResult, evaluateRule } from './rules.js';

export const PAYROLL_SOURCES = ['AYA_BANK', 'AYAPAY'] as const;
export type PayrollSource = (typeof PAYROLL_SOURCES)[number];

export const EMPLOYMENT_TYPES = ['SALARIED', 'GOVERNMENT', 'SELF_EMPLOYED', 'PART_TIME', 'PAID_VOLUNTEER'] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

/** Salary credited in one calendar month. amount 0 = no salary that month. */
export interface PayrollMonth {
  month: string; // YYYY-MM
  amount: number;
  source: PayrollSource | null;
}

export interface EligibilityInput {
  applicationDate: Date;
  dateOfBirth: Date | null;
  nrc: string | null;
  /** NRC of the payroll account's holder (null = account not found). */
  accountHolderNrc: string | null;
  payrollAccountNo: string | null;
  /** false = closed, dormant or not found. */
  payrollAccountActive: boolean;
  mobileRegisteredOwnName: boolean | null;
  /** The 6 complete calendar months before the application, oldest first; the last is the latest month. */
  payrollMonths: PayrollMonth[];
  declaredSalary: number;
  employmentType: string | null;
  currentJobJoinDate: Date | null;
  previousJobStart: Date | null;
  previousJobEnd: Date | null;
  contractEndDate: Date | null;
  tenorMonths: number | null;
  requestedAmount: number;
  existingLoan: boolean;
  overdueDays: number;
  activePersonalLoans: number;
  existingMonthlyInstalments: number;
  hrLetterDate: Date | null;
  /** Document types submitted (as in the product's document list, e.g. NRC_FRONT). */
  documentsSubmitted: string[];
  watchlist: boolean;
}

// ---------------------------------------------------------------- dates

const DAY = 86_400_000;
const dayNumber = (d: Date) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
/** Whole days from `from` to `to` (negative when `to` is earlier). */
export const daysBetween = (from: Date, to: Date) => dayNumber(to) - dayNumber(from);

/** Completed months from `from` to `to`. */
export function fullMonthsBetween(from: Date, to: Date): number {
  let m = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
  if (to.getDate() < from.getDate()) m--;
  return m;
}

export const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/** The 6 complete calendar months before `on`, oldest first. */
export function payrollWindow(on: Date, months = 6): string[] {
  const keys: string[] = [];
  for (let i = months; i >= 1; i--) keys.push(monthKey(new Date(on.getFullYear(), on.getMonth() - i, 1)));
  return keys;
}

// ---------------------------------------------------------------- payroll (E04, E06)

/** Months in a row with a salary credit, counting back from the latest month. Sources combine. */
export function payrollRun(months: PayrollMonth[]): number {
  let n = 0;
  for (let i = months.length - 1; i >= 0 && months[i].amount > 0 && months[i].source !== null; i--) n++;
  return n;
}

/**
 * Average of the latest `n` salary credits in the window (months without salary are skipped,
 * so a payroll gap is reported once, by E04, and not again by E06). null = no salary at all.
 */
export function payrollAverage(months: PayrollMonth[], n = 3): number | null {
  const credits = months.filter((m) => m.amount > 0).slice(-n);
  if (credits.length === 0) return null;
  return Math.round(credits.reduce((s, m) => s + m.amount, 0) / credits.length);
}

// ---------------------------------------------------------------- documents (E12)

export function requiredApplicantDocuments(p: ProductParams, segment: Segment) {
  return p.documents.filter((d) => d.owner === 'APPLICANT' && d.requiredFor.includes(segment));
}

/** Document types for names used in imported data ("nrc" → NRC_FRONT and NRC_BACK). Unknown names are kept as given. */
export function documentTypesFromAliases(names: string[], p: ProductParams): string[] {
  const out = new Set<string>();
  for (const raw of names) {
    const name = raw.trim().toLowerCase();
    if (!name) continue;
    const hits = p.documents.filter((d) => d.owner === 'APPLICANT' && (d.aliases ?? []).some((a) => a.toLowerCase() === name));
    if (hits.length) hits.forEach((d) => out.add(d.type));
    else out.add(raw.trim().toUpperCase());
  }
  return [...out];
}

// ---------------------------------------------------------------- facts

export function tenorOf(input: Pick<EligibilityInput, 'tenorMonths'>, p: ProductParams): number {
  return input.tenorMonths ?? p.affordability.assumedTenorMonths;
}

/** The data points rules E01–E13 check. Keys are listed in config/facts.ts. */
export function eligibilityFacts(input: EligibilityInput, p: ProductParams, segment: Segment): Facts {
  const at = input.applicationDate;
  const maturity = addMonths(at, tenorOf(input, p));
  const nrc = input.nrc ? normalizeNrc(input.nrc) : null;
  const nrcValid = nrc !== null && NRC_REGEX.test(nrc);
  const holder = input.accountHolderNrc ? normalizeNrc(input.accountHolderNrc) : null;
  const acct = (input.payrollAccountNo ?? '').trim();
  const avg3 = payrollAverage(input.payrollMonths);
  const currentJobMonths = input.currentJobJoinDate ? fullMonthsBetween(input.currentJobJoinDate, at) : null;
  const required = requiredApplicantDocuments(p, segment);
  const submitted = new Set(input.documentsSubmitted);
  const missing = [...new Set(required.map((d) => d.type))].filter((t) => !submitted.has(t));
  const run = payrollRun(input.payrollMonths);
  const runSources = new Set(input.payrollMonths.slice(input.payrollMonths.length - run).map((m) => m.source));

  return {
    'applicant.age': input.dateOfBirth ? ageOn(input.dateOfBirth, at) : null,
    'applicant.ageAtMaturity': input.dateOfBirth ? ageOn(input.dateOfBirth, maturity) : null,
    'applicant.nrcValid': nrcValid,
    'applicant.nrcMatchesAccount': nrcValid && holder !== null && holder === nrc,
    'applicant.mobileOwnName': input.mobileRegisteredOwnName,
    'payroll.accountDigits': /^\d+$/.test(acct) ? acct.length : 0,
    'payroll.accountValid': /^\d{11}$/.test(acct) && input.payrollAccountActive,
    'payroll.consecutiveMonths': run,
    'payroll.sources': run === 0 ? 'NONE' : runSources.size > 1 ? 'BOTH' : [...runSources][0] ?? 'NONE',
    'payroll.average3m': avg3,
    'income.declared': input.declaredSalary,
    'income.declaredToPayrollRatio': avg3 ? Math.round((input.declaredSalary / avg3) * 1000) / 1000 : null,
    'employment.type': input.employmentType,
    'employment.currentJobMonths': currentJobMonths,
    'employment.previousJobGiven':
      input.previousJobStart !== null && input.previousJobEnd !== null && input.previousJobStart <= input.previousJobEnd,
    'employment.contractDaysAfterMaturity': input.contractEndDate ? daysBetween(maturity, input.contractEndDate) : null,
    'loan.tenorMonths': input.tenorMonths,
    'loans.existing': input.existingLoan,
    'loans.overdueDays': input.overdueDays,
    'loans.activePersonalLoans': input.activePersonalLoans,
    'loans.monthlyInstalments': input.existingMonthlyInstalments,
    'documents.hrLetterAgeDays': input.hrLetterDate ? daysBetween(input.hrLetterDate, at) : null,
    'documents.missingCount': missing.length,
    'documents.missing': missing.join(', '),
    'screening.watchlistHit': input.watchlist,
  };
}

// ---------------------------------------------------------------- amount (E14)

export interface LimitConstraint {
  code: string;
  label: string;
  amount: number | null;
}

export interface EligibleAmount {
  salary: number;
  tenorMonths: number;
  /** Rate used for the affordability check: the product's maximum rate, so any grade's price fits. */
  stressRatePct: number;
  existingInstalments: number;
  bufferedInstalments: number;
  maxInstalmentPct: number;
  maxInstalment: number;
  constraints: LimitConstraint[];
  bindingConstraint: string;
  rawAmount: number;
  /** Rounded down to the rounding unit; 0 when below the product minimum. */
  eligibleAmount: number;
  requested: number;
  /** min(requested, eligible). */
  offeredAmount: number;
  /** The request was above the eligible amount, so the bank offers less (TC21). */
  reducedOffer: boolean;
  belowMinimum: boolean;
}

export function calculateEligibleAmount(
  args: {
    salary: number;
    requested: number;
    tenorMonths: number;
    existingInstalments: number;
    segment: Segment;
    employerCap?: { name: string; remaining: number } | null;
  },
  p: ProductParams,
): EligibleAmount {
  const e = p.eligibility;
  const stressRatePct = p.pricing.maxAnnualRatePct;
  const bufferedInstalments = Math.round(args.existingInstalments * (1 + p.affordability.obligationBufferPct / 100));
  const maxInstalment = Math.max(0, Math.round((args.salary * e.maxInstalmentPctOfSalary) / 100 - bufferedInstalments));

  const constraints: LimitConstraint[] = [
    { code: 'PRODUCT_MAX', label: 'Product maximum (E14 cap)', amount: p.limits.maxLimit },
    { code: 'SEGMENT_CAP', label: `${args.segment} segment cap`, amount: p.limits.segmentCaps[args.segment] },
    { code: 'SALARY_MULTIPLE', label: `${e.salaryMultiple}× monthly salary`, amount: Math.round(args.salary * e.salaryMultiple) },
    {
      code: 'AFFORDABILITY',
      label: `All instalments ≤ ${e.maxInstalmentPctOfSalary}% of salary (${args.tenorMonths}m at ${stressRatePct}%)`,
      amount: Math.round(principalFromInstalment(maxInstalment, stressRatePct, args.tenorMonths)),
    },
  ];
  if (args.employerCap) {
    constraints.push({
      code: 'EMPLOYER_CAP',
      label: `Remaining exposure cap for ${args.employerCap.name}`,
      amount: Math.max(0, args.employerCap.remaining),
    });
  }
  const binding = constraints.reduce((min, c) => (c.amount !== null && (min.amount === null || c.amount < min.amount) ? c : min));
  const rawAmount = binding.amount ?? 0;
  let eligibleAmount = roundDown(rawAmount, p.limits.roundingUnit);
  const belowMinimum = eligibleAmount < p.limits.minLimit;
  if (belowMinimum) eligibleAmount = 0;
  const offeredAmount = belowMinimum ? 0 : Math.min(args.requested, eligibleAmount);

  return {
    salary: args.salary,
    tenorMonths: args.tenorMonths,
    stressRatePct,
    existingInstalments: args.existingInstalments,
    bufferedInstalments,
    maxInstalmentPct: e.maxInstalmentPctOfSalary,
    maxInstalment,
    constraints,
    bindingConstraint: binding.code,
    rawAmount,
    eligibleAmount,
    requested: args.requested,
    offeredAmount,
    reducedOffer: !belowMinimum && args.requested > eligibleAmount,
    belowMinimum,
  };
}

// ---------------------------------------------------------------- outcome

export interface EligibilityFailure {
  code: string;
  rejectCode: string;
  severity: string;
  messageEn: string;
  messageMy: string;
}

export interface EligibilityOutcome {
  /** No knock-out rule failed and the eligible amount reaches the product minimum. */
  eligible: boolean;
  /** A REFER rule failed: eligible, but a person must look. */
  referred: boolean;
  /** Every failed rule, in rule order. */
  failures: EligibilityFailure[];
  /** Reject codes of knock-out failures, once each, in rule order (e.g. R01, R04). */
  rejectCodes: string[];
  /** One customer message per reject code, in the same order. */
  messages: { rejectCode: string; en: string; my: string }[];
  eligibleAmount: number;
  offeredAmount: number;
  reducedOffer: boolean;
  /** The E14 message when eligible. */
  messageEn: string | null;
  messageMy: string | null;
}

const MY_DIGITS = '၀၁၂၃၄၅၆၇၈၉';
export const formatMmk = (n: number) => n.toLocaleString('en-US');
const toMyanmarDigits = (s: string) => s.replace(/[0-9]/g, (d) => MY_DIGITS[Number(d)]);

export function buildOutcome(ruleResults: RuleResult[], amount: EligibleAmount, p: ProductParams): EligibilityOutcome {
  const e = p.eligibility;
  const failed = ruleResults.filter((r) => r.applicable && !r.passed);
  const failures: EligibilityFailure[] = failed.map((r) => ({
    code: r.code,
    rejectCode: r.rejectCode ?? r.code,
    severity: r.severity,
    messageEn: r.messageEn ?? r.description,
    messageMy: r.messageMy ?? r.messageEn ?? r.description,
  }));
  const knockouts = failures.filter((f) => f.severity === 'KNOCKOUT');
  if (knockouts.length === 0 && amount.belowMinimum) {
    knockouts.push({
      code: 'E14',
      rejectCode: e.belowMinimumRejectCode,
      severity: 'KNOCKOUT',
      messageEn: e.belowMinimumMessageEn,
      messageMy: e.belowMinimumMessageMy,
    });
    failures.push(knockouts[0]);
  }
  const messages: EligibilityOutcome['messages'] = [];
  for (const f of knockouts) {
    if (!messages.some((m) => m.rejectCode === f.rejectCode)) messages.push({ rejectCode: f.rejectCode, en: f.messageEn, my: f.messageMy });
  }
  const eligible = knockouts.length === 0;
  // "Eligible for up to": the most the customer can get, even when they asked for less.
  const shown = formatMmk(amount.eligibleAmount);
  return {
    eligible,
    referred: eligible && failures.some((f) => f.severity === 'REFER'),
    failures,
    rejectCodes: messages.map((m) => m.rejectCode),
    messages,
    eligibleAmount: eligible ? amount.eligibleAmount : 0,
    offeredAmount: eligible ? amount.offeredAmount : 0,
    reducedOffer: eligible && amount.reducedOffer,
    messageEn: eligible ? e.eligibleMessageEn.replace('{amount}', shown) : null,
    messageMy: eligible ? e.eligibleMessageMy.replace('{amount}', toMyanmarDigits(shown)) : null,
  };
}

// ---------------------------------------------------------------- screening a profile

export interface EligibilityRun {
  segment: Segment;
  income: { declared: number; payrollAverage: number | null; base: number; haircutPct: number; assessed: number };
  facts: Facts;
  ruleResults: RuleResult[];
  amount: EligibleAmount;
  outcome: EligibilityOutcome;
}

/**
 * Eligibility for a customer profile without an application (bulk screening, test data).
 * Rules on data a profile does not carry (guarantors, core banking history) are skipped.
 */
export function runEligibility(input: EligibilityInput, p: ProductParams): EligibilityRun {
  const run = payrollRun(input.payrollMonths);
  const segment: Segment = run >= p.segmentation.payrollMinSalaryMonths ? 'PAYROLL' : 'ETB';
  const facts = eligibilityFacts(input, p, segment);
  const avg = payrollAverage(input.payrollMonths);
  const base = avg !== null ? Math.min(input.declaredSalary, avg) : input.declaredSalary;
  const haircutPct = p.affordability.incomeHaircutPctBySegment[segment];
  const assessed = Math.round(base * (1 - haircutPct / 100));
  facts.segment = segment;
  facts.requestedLimit = input.requestedAmount;
  facts['income.base'] = base;
  facts['income.assessed'] = assessed;

  const ruleResults = p.rules.filter((r) => r.enabled).map((r) => evaluateRule(r, facts, segment, { unknownFacts: 'skip' }));
  const amount = calculateEligibleAmount(
    {
      salary: assessed,
      requested: input.requestedAmount,
      tenorMonths: tenorOf(input, p),
      existingInstalments: input.existingMonthlyInstalments,
      segment,
    },
    p,
  );
  return {
    segment,
    income: { declared: input.declaredSalary, payrollAverage: avg, base, haircutPct, assessed },
    facts,
    ruleResults,
    amount,
    outcome: buildOutcome(ruleResults, amount, p),
  };
}
