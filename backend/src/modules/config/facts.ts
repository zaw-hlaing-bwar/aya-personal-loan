import { EMPLOYER_TIERS, GRADES, SEGMENTS } from './productConfig.schema.js';

/**
 * The data points that policy rules, review rules and scorecard attributes can check.
 * Keys must match what buildFacts (assessment) and reviewFacts (review) produce:
 * tests/facts.test.ts keeps the two in step.
 */
export type FactKind = 'number' | 'boolean' | 'text' | 'segment' | 'grade' | 'employerTier';
export type FactUnit = 'MMK' | 'months' | 'days' | 'years' | 'ratio' | 'count' | 'grade steps';

export interface FactDef {
  key: string;
  label: string;
  kind: FactKind;
  unit?: FactUnit;
  /** application = available at origination and in reviews; review = only in periodic reviews. */
  scope: 'application' | 'review';
  /** Shown to the person writing a rule. */
  note?: string;
}

const F = (key: string, label: string, kind: FactKind, unit?: FactUnit, note?: string): FactDef => ({
  key, label, kind, unit, note, scope: key.startsWith('review.') ? 'review' : 'application',
});

const NO_DATA_NTB = 'No data for new-to-bank customers: a rule on it fails unless limited to PAYROLL/ETB.';

export const FACTS: FactDef[] = [
  F('segment', 'Customer segment', 'segment'),
  F('requestedLimit', 'Requested limit', 'number', 'MMK', 'In reviews this is the product maximum.'),
  F('applicant.age', 'Applicant age', 'number', 'years'),
  F('applicant.employmentMonths', 'Months with current employer', 'number', 'months'),
  F('applicant.residenceYears', 'Years at current address', 'number', 'years'),
  F('applicant.dependents', 'Number of dependents', 'number', 'count'),
  F('income.declared', 'Declared monthly income', 'number', 'MMK'),
  F('income.base', 'Income used before haircut', 'number', 'MMK'),
  F('income.assessed', 'Assessed monthly income (after haircut)', 'number', 'MMK'),
  F('income.documented', 'Income confirmed by payslip or statement', 'boolean'),
  F('income.declaredToInflowRatio', 'Declared income ÷ average account inflow', 'number', 'ratio', NO_DATA_NTB),
  F('employer.known', 'Employer is in the employer master', 'boolean'),
  F('employer.tier', 'Employer tier', 'employerTier', undefined, 'No data when the employer is not in the master.'),
  F('employer.isPayrollPartner', 'Employer pays salaries through the bank', 'boolean'),
  F('screening.negativeListHit', 'On the internal negative list', 'boolean'),
  F('screening.sanctionsHit', 'Sanctions / watchlist match', 'boolean'),
  F('guarantor.count', 'Guarantors added', 'number', 'count'),
  F('guarantor.eligibleCount', 'Eligible guarantors', 'number', 'count'),
  F('cbs.isExistingCustomer', 'Existing bank customer', 'boolean'),
  F('cbs.relationshipMonths', 'Months as bank customer', 'number', 'months', NO_DATA_NTB),
  F('cbs.monthsOfHistory', 'Months of account history (of last 6)', 'number', 'months'),
  F('cbs.avgMonthlyInflow', 'Average monthly inflow (6 months)', 'number', 'MMK', NO_DATA_NTB),
  F('cbs.salaryMonths6', 'Months with a salary credit (of last 6)', 'number', 'months', NO_DATA_NTB),
  F('cbs.avgSalary', 'Average salary credit', 'number', 'MMK', NO_DATA_NTB),
  F('cbs.salaryRegularity', 'Salary regularity (share of last 6 months)', 'number', 'ratio', NO_DATA_NTB),
  F('cbs.monthsSinceLastSalary', 'Months since last salary credit (0 = last month)', 'number', 'months', 'No data when no salary in the last 6 months.'),
  F('cbs.avgMonthEndBalance', 'Average month-end balance', 'number', 'MMK', NO_DATA_NTB),
  F('cbs.balanceVolatility', 'Balance volatility (0 = steady)', 'number', 'ratio', NO_DATA_NTB),
  F('cbs.internalOutstanding', 'Outstanding with the bank', 'number', 'MMK'),
  F('cbs.internalMonthlyObligations', 'Monthly instalments with the bank', 'number', 'MMK'),
  F('cbs.activeFacilityCount', 'Active facilities with the bank', 'number', 'count'),
  F('cbs.currentDpd', 'Days overdue now', 'number', 'days', NO_DATA_NTB),
  F('cbs.maxDpd12m', 'Worst days overdue (12 months)', 'number', 'days', NO_DATA_NTB),
  F('cbs.hasWrittenOff', 'Has a written-off facility', 'boolean', undefined, NO_DATA_NTB),
  F('cbs.payrollEmployerCode', 'Payroll employer code', 'text', undefined, 'No data when not on payroll.'),
  F('review.gradeNow', 'Grade now', 'grade'),
  F('review.gradeAtApproval', 'Grade at approval', 'grade'),
  F('review.gradeDrop', 'Grade steps worse than at approval', 'number', 'grade steps'),
  F('review.incomeChangeRatio', 'Assessed income now ÷ at approval', 'number', 'ratio'),
  F('review.monthsActive', 'Months since the limit started', 'number', 'months'),
  F('review.recalculatedLimit', 'Limit recalculated today', 'number', 'MMK'),
];

export const FACT_BY_KEY = new Map(FACTS.map((f) => [f.key, f]));

/** Allowed values for the enumerated kinds. */
export const KIND_VALUES: Partial<Record<FactKind, readonly string[]>> = {
  segment: SEGMENTS,
  grade: GRADES,
  employerTier: EMPLOYER_TIERS,
};
