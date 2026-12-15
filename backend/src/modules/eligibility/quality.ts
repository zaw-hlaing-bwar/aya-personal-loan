/**
 * Data-quality report for imported eligibility test data: what is wrong with individual
 * rows, and whether the file as a whole can test every rule and the planned profile mix.
 */
import { ageOn } from '../../common/money.js';
import { NRC_REGEX, normalizeNrc } from '../../common/validate.js';
import type { EligibilityRun } from '../assessment/eligibility.js';
import { payrollRun } from '../assessment/eligibility.js';
import type { ProductParams } from '../config/productConfig.schema.js';
import { PROFILE_MIX } from './generator.js';
import { employmentCode, parseDay, payrollMonthsOf, sourceCode, type EligibilityProfile } from './profile.js';
import type { StructureNote } from './workbook.js';

export type Severity = 'ERROR' | 'WARNING' | 'INFO';

export interface QualityIssue {
  code: string;
  severity: Severity;
  field: string;
  message: string;
  count: number;
  /** Up to 5 customer ids. */
  examples: string[];
}

export interface RuleCoverage {
  rule: string;
  rejectCode: string | null;
  description: string;
  /** Profiles failing this rule (alone or with others). */
  failing: number;
  /** Profiles failing only this rule. */
  failingAlone: number;
}

export interface QualityReport {
  rows: number;
  structure: StructureNote[];
  issues: QualityIssue[];
  coverage: RuleCoverage[];
  mix: { group: string; planned: number; actual: number }[];
  /** Short conclusions for the data team. */
  summary: string[];
}

const KNOWN_SOURCES = ['aya bank', 'ayapay', 'none', 'aya bank + ayapay'];
const KNOWN_EMPLOYMENT = ['SALARIED', 'PART_TIME', 'PAID_VOLUNTEER', 'GOVERNMENT', 'SELF_EMPLOYED'];
const MOBILE = /^(\+?95|0)9\d{7,9}$/;

export function qualityReport(
  profiles: EligibilityProfile[],
  runs: EligibilityRun[],
  p: ProductParams,
  extra: { structure?: StructureNote[]; cellProblems?: Map<number, { field: string; message: string }[]> } = {},
): QualityReport {
  const issues = new Map<string, QualityIssue>();
  let intended: string[] = [];
  /** Problems a generated profile was built to have (its expected reject codes) are not data errors. */
  const INTENDED: Record<string, string> = {
    NRC_FORMAT: 'R02', HOLDER_NRC_FORMAT: 'R02', NO_HR_LETTER: 'R11', NO_CONTRACT_END: 'R08', AGE_OUTSIDE_PLAN: 'R01', NO_SALARY: 'R06',
  };
  const add = (code: string, severity: Severity, field: string, message: string, id: string) => {
    if (INTENDED[code] && intended.includes(INTENDED[code])) return;
    const i = issues.get(code) ?? { code, severity, field, message, count: 0, examples: [] };
    i.count++;
    if (i.examples.length < 5) i.examples.push(id || '(no id)');
    issues.set(code, i);
  };
  const aliases = new Set(p.documents.flatMap((d) => (d.aliases ?? []).map((a) => a.toLowerCase())));
  const ids = new Map<string, number>();

  profiles.forEach((x, idx) => {
    const id = x.customerId;
    intended = x.expectedRejectCodes ?? [];
    for (const prob of extra.cellProblems?.get(idx) ?? []) add(`UNREADABLE_${prob.field.toUpperCase()}`, 'ERROR', prob.field, `Value cannot be read: ${prob.message}`, id);
    if (!id) add('NO_ID', 'ERROR', 'customer_id', 'customer_id is empty', id);
    ids.set(id, (ids.get(id) ?? 0) + 1);

    const at = parseDay(x.applicationDate);
    if (!at) add('NO_APPLICATION_DATE', 'ERROR', 'application_date', 'application_date is empty', id);
    const dob = parseDay(x.dateOfBirth);
    if (!dob) add('NO_DOB', 'ERROR', 'date_of_birth', 'date_of_birth is empty', id);
    else if (at) {
      const age = ageOn(dob, at);
      if (age < 18 || age > 62) add('AGE_OUTSIDE_PLAN', 'WARNING', 'date_of_birth', 'Age outside the planned 18–62 range', id);
    }

    const nrc = normalizeNrc(x.nrcNo);
    if (!NRC_REGEX.test(nrc)) add('NRC_FORMAT', 'ERROR', 'nrc_no', 'nrc_no is not in NRC format (e.g. 12/BAHANA(N)123456), so E02 fails', id);
    if (x.accountHolderNrc && !NRC_REGEX.test(normalizeNrc(x.accountHolderNrc))) {
      add('HOLDER_NRC_FORMAT', 'ERROR', 'account_holder_nrc', 'account_holder_nrc is not in NRC format', id);
    }
    if (!MOBILE.test(x.mobileNo.replace(/[\s-]/g, ''))) {
      add('MOBILE_FORMAT', 'WARNING', 'mobile_no', 'mobile_no is not a local mobile number (09 + 7–9 digits); masked numbers cannot be checked', id);
    }
    if (!/^\d+$/.test(x.payrollAccountNo)) add('ACCOUNT_NOT_DIGITS', 'ERROR', 'payroll_account_no', 'payroll_account_no is not all digits', id);
    if (x.mobileRegisteredOwnName === null) add('NO_MOBILE_FLAG', 'ERROR', 'mobile_registered_own_name', 'mobile_registered_own_name is empty', id);

    // Payroll
    if (x.payrollSource !== x.payrollSource.trim()) add('SOURCE_SPACES', 'WARNING', 'payroll_source', 'payroll_source has extra spaces (e.g. "AYA Bank ")', id);
    if (!KNOWN_SOURCES.includes(x.payrollSource.trim().toLowerCase())) {
      add('SOURCE_UNKNOWN', 'ERROR', 'payroll_source', 'payroll_source is not AYA Bank, AYAPay or None', id);
    }
    if (x.payrollCredits6m.length !== 6) add('CREDITS_NOT_6', 'ERROR', 'payroll_credits_6m', 'payroll_credits_6m does not have 6 amounts', id);
    const credited = x.payrollCredits6m.some((c) => c > 0);
    if (!x.payrollSources6m && sourceCode(x.payrollSource) === null && credited) {
      add('NONE_WITH_CREDITS', 'ERROR', 'payroll_source', 'payroll_source is None but salary credits are listed: E04 counts no payroll', id);
    }
    const months = payrollMonthsOf(x, at ?? new Date());
    const runLen = payrollRun(months);
    if (x.payrollConsecutiveMonths !== null && x.payrollConsecutiveMonths !== runLen) {
      add('CONSECUTIVE_WRONG', 'ERROR', 'payroll_consecutive_months', 'payroll_consecutive_months does not match the credits and source', id);
    }
    const flag = x.ayaPayrollFlag?.trim().toLowerCase();
    if (flag && (flag === 'yes') !== runLen >= 3) {
      add('FLAG_WRONG', 'ERROR', 'aya_payroll_flag', 'aya_payroll_flag does not match the credits (Yes needs 3+ months in a row ending last month)', id);
    }
    if (!x.declaredMonthlySalary) add('NO_SALARY', 'ERROR', 'declared_monthly_salary', 'declared_monthly_salary is empty or 0', id);

    // Employment
    const emp = employmentCode(x.employmentType);
    if (!emp || !KNOWN_EMPLOYMENT.includes(emp)) add('EMPLOYMENT_UNKNOWN', 'ERROR', 'employment_type', 'employment_type is not Salaried, Part-time or Paid volunteer', id);
    if (!x.currentJobJoinDate) add('NO_JOIN_DATE', 'ERROR', 'current_job_join_date', 'current_job_join_date is empty', id);
    if ((emp === 'PART_TIME' || emp === 'PAID_VOLUNTEER') && !x.contractEndDate) {
      add('NO_CONTRACT_END', 'ERROR', 'contract_end_date', 'Part-time or paid volunteer without contract_end_date: E08 fails', id);
    }
    if (emp === 'SALARIED' && x.contractEndDate) add('CONTRACT_FOR_SALARIED', 'INFO', 'contract_end_date', 'contract_end_date given for a salaried profile (not used)', id);
    if (x.loanTenorMonths === null) add('NO_TENOR', 'ERROR', 'loan_tenor_months', 'loan_tenor_months is empty', id);
    if (!x.requestedAmount) add('NO_REQUEST', 'ERROR', 'requested_amount', 'requested_amount is empty', id);
    if (x.existingAyaLoan === null) add('NO_LOAN_FLAG', 'WARNING', 'existing_aya_loan', 'existing_aya_loan is empty (taken as No)', id);
    if (x.existingAyaLoan === false && ((x.overdueDays ?? 0) > 0 || (x.activePersonalLoans ?? 0) > 0)) {
      add('LOAN_CONTRADICTION', 'ERROR', 'existing_aya_loan', 'existing_aya_loan is No but overdue days or active loans are above 0', id);
    }
    if (!x.hrLetterDate) add('NO_HR_LETTER', 'ERROR', 'hr_letter_date', 'hr_letter_date is empty: E11 fails', id);
    const unknownDocs = x.documentsSubmitted.filter((d) => !aliases.has(d.toLowerCase()));
    if (unknownDocs.length) add('DOC_UNKNOWN', 'WARNING', 'documents_submitted', `Unknown document names (known: ${[...aliases].join(', ')})`, id);
    if (x.watchlistFlag === null) add('NO_WATCHLIST', 'WARNING', 'watchlist_flag', 'watchlist_flag is empty (taken as false)', id);
  });
  for (const [id, n] of ids) if (id && n > 1) add('DUPLICATE_ID', 'ERROR', 'customer_id', 'customer_id appears more than once', id);

  // ---- dataset level
  const rows = profiles.length;
  const ruleOrder = p.rules.filter((r) => r.enabled && /^E\d\d/.test(r.code));
  const coverage: RuleCoverage[] = [];
  const byRule = new Map<string, RuleCoverage>();
  for (const r of ruleOrder) {
    const key = r.code.slice(0, 3);
    const existing = byRule.get(key);
    if (!existing) {
      const c: RuleCoverage = { rule: key, rejectCode: r.rejectCode ?? null, description: r.description, failing: 0, failingAlone: 0 };
      byRule.set(key, c);
      coverage.push(c);
    } else if (r.code === key) {
      existing.description = r.description;
    }
  }
  for (const run of runs) {
    const failed = new Set(run.ruleResults.filter((r) => r.applicable && !r.passed && /^E\d\d/.test(r.code)).map((r) => r.code.slice(0, 3)));
    for (const k of failed) {
      const c = byRule.get(k);
      if (!c) continue;
      c.failing++;
      if (failed.size === 1) c.failingAlone++;
    }
  }
  const dataset = (code: string, severity: Severity, field: string, message: string) =>
    issues.set(code, { code, severity, field, message, count: rows, examples: [] });
  for (const c of coverage) {
    if (c.failing === rows && rows > 0) dataset(`ALL_FAIL_${c.rule}`, 'ERROR', c.rule, `Every profile fails ${c.rule} (${c.description}): the file cannot test anything after it`);
    else if (c.failingAlone === 0) dataset(`NO_CASE_${c.rule}`, 'WARNING', c.rule, `No profile fails ${c.rule} on its own: its reject code ${c.rejectCode ?? ''} is not tested`);
  }
  const distinct = <T,>(xs: T[]) => new Set(xs).size;
  if (rows > 1 && distinct(profiles.map((x) => x.requestedAmount)) === 1) dataset('ONE_REQUEST', 'WARNING', 'requested_amount', `Every requested_amount is ${profiles[0].requestedAmount?.toLocaleString()}: E14 reduced offers are hardly tested`);
  const tenors = [...new Set(profiles.map((x) => x.loanTenorMonths))].sort((a, b) => (a ?? 0) - (b ?? 0));
  if (rows > 1 && !tenors.some((t) => t !== null && (t < 6 || t > 36))) dataset('TENOR_RANGE', 'WARNING', 'loan_tenor_months', `Tenors used: ${tenors.join(', ')}. None is outside 6–36, so E09 is not tested`);
  if (rows > 1 && profiles.every((x) => x.payrollCredits6m.every((c) => c === x.declaredMonthlySalary))) {
    dataset('SALARY_EQUALS_CREDITS', 'WARNING', 'declared_monthly_salary', 'Declared salary always equals every payroll credit: the ±10% check (E06) is never near its limit');
  }
  const ages = runs.map((r) => r.facts['applicant.age']).filter((a): a is number => typeof a === 'number');
  for (const edge of [20, 59]) {
    if (rows > 1 && !ages.includes(edge)) dataset(`NO_AGE_${edge}`, 'INFO', 'date_of_birth', `No profile is exactly ${edge}: the E01 boundary is not tested`);
  }
  if (rows > 1 && !runs.some((r) => r.facts['payroll.consecutiveMonths'] === 3)) dataset('NO_RUN_3', 'INFO', 'payroll_credits_6m', 'No profile has exactly 3 payroll months: the E04 boundary is not tested');
  if (rows > 1 && !runs.some((r) => r.outcome.reducedOffer)) dataset('NO_REDUCED_OFFER', 'INFO', 'requested_amount', 'No eligible profile asks for more than it can get (TC21)');

  // Planned mix, worked out from the results.
  const eligible = runs.filter((r) => r.outcome.eligible).length;
  const knockoutCodes = runs.map((r) => r.outcome.rejectCodes);
  const payrollNo = knockoutCodes.filter((c) => c.length === 1 && c[0] === 'R04').length;
  const failOne = knockoutCodes.filter((c) => c.length === 1 && c[0] !== 'R04').length;
  const failMany = knockoutCodes.filter((c) => c.length > 1).length;
  const mix = [
    { group: PROFILE_MIX[0].group + ' / ' + PROFILE_MIX[1].group, planned: PROFILE_MIX[0].planned + PROFILE_MIX[1].planned, actual: eligible },
    { group: PROFILE_MIX[2].group, planned: PROFILE_MIX[2].planned, actual: payrollNo },
    { group: PROFILE_MIX[3].group, planned: PROFILE_MIX[3].planned, actual: failOne },
    { group: PROFILE_MIX[4].group, planned: PROFILE_MIX[4].planned, actual: failMany },
  ];

  const list = [...issues.values()].sort((a, b) => sev(a.severity) - sev(b.severity) || b.count - a.count);
  const errors = list.filter((i) => i.severity === 'ERROR');
  const summary: string[] = [
    `${rows} profiles read; ${eligible} eligible under the current rules.`,
    errors.length
      ? `${errors.length} kinds of error, the largest: ${errors.slice(0, 3).map((e) => `${e.message} (${e.count})`).join('; ')}.`
      : 'No errors in individual values.',
    `Rules with no single-failure test: ${coverage.filter((c) => c.failingAlone === 0).map((c) => c.rule).join(', ') || 'none'}.`,
  ];
  return { rows, structure: extra.structure ?? [], issues: list, coverage, mix, summary };
}

const sev = (s: Severity) => (s === 'ERROR' ? 0 : s === 'WARNING' ? 1 : 2);
