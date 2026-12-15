/**
 * Synthetic customer profiles for the AYAPay eligibility check, with the fields of the
 * "Test data" sheet (Day 2 preparation V0.1). Profiles are test data only: never real customers.
 */
import type { EligibilityInput, PayrollMonth, PayrollSource } from '../assessment/eligibility.js';
import { documentTypesFromAliases, payrollWindow } from '../assessment/eligibility.js';
import type { ProductParams } from '../config/productConfig.schema.js';

export interface EligibilityProfile {
  customerId: string;
  /** YYYY-MM-DD */
  applicationDate: string | null;
  payrollAccountNo: string;
  accountHolderName: string;
  nrcNo: string;
  accountHolderNrc: string;
  mobileNo: string;
  mobileRegisteredOwnName: boolean | null;
  dateOfBirth: string | null;
  maritalStatus: string;
  dependents: number | null;
  relationshipWithAya: string;
  /** As written: "AYA Bank", "AYAPay", "AYA Bank + AYAPay" or "None". */
  payrollSource: string;
  /** 6 monthly salary credits, oldest first; the last is the latest complete month. 0 = none. */
  payrollCredits6m: number[];
  /** Optional source per month (needed for split AYA Bank / AYAPay histories). */
  payrollSources6m: (PayrollSource | null)[] | null;
  /** As given in the file (worked out by whoever made the data). Checked, not trusted. */
  payrollConsecutiveMonths: number | null;
  ayaPayrollFlag: string | null;
  declaredMonthlySalary: number | null;
  employmentType: string;
  currentJobJoinDate: string | null;
  previousJobStart: string | null;
  previousJobEnd: string | null;
  contractEndDate: string | null;
  companyName: string;
  occupationType: string;
  loanTenorMonths: number | null;
  requestedAmount: number | null;
  existingAyaLoan: boolean | null;
  overdueDays: number | null;
  activePersonalLoans: number | null;
  existingMonthlyInstalments: number | null;
  hrLetterDate: string | null;
  documentsSubmitted: string[];
  watchlistFlag: boolean | null;
  /** Generated test data only: what the profile is meant to show. */
  group?: string;
  testCase?: string;
  expectedResult?: 'ELIGIBLE' | 'NOT_ELIGIBLE';
  expectedRejectCodes?: string[];
  expectedReducedOffer?: boolean;
  note?: string;
}

// ---------------------------------------------------------------- normalising values

/** "AYA Bank " → AYA_BANK; "AYAPay" → AYAPAY; "None"/"" → null. */
export function sourceCode(raw: string | null | undefined): PayrollSource | null {
  const s = (raw ?? '').replace(/\s+/g, '').toUpperCase();
  if (s === 'AYABANK' || s === 'AYA_BANK' || s === 'BANK') return 'AYA_BANK';
  if (s === 'AYAPAY' || s === 'WALLET') return 'AYAPAY';
  return null;
}

export function employmentCode(raw: string): string | null {
  const s = raw.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!s) return null;
  if (s === 'SALARIED' || s === 'SALARY' || s === 'PERMANENT') return 'SALARIED';
  if (s === 'PART_TIME' || s === 'PARTTIME') return 'PART_TIME';
  if (s === 'PAID_VOLUNTEER' || s === 'VOLUNTEER') return 'PAID_VOLUNTEER';
  if (s === 'GOVERNMENT' || s === 'GOVERNMENT_STAFF') return 'GOVERNMENT';
  if (s === 'SELF_EMPLOYED') return 'SELF_EMPLOYED';
  return s;
}

/** Local-midnight date from YYYY-MM-DD. */
export function parseDay(s: string | null | undefined): Date | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Per-month payroll with sources: the per-month list when given, otherwise the row's single source. */
export function payrollMonthsOf(p: EligibilityProfile, applicationDate: Date): PayrollMonth[] {
  const months = payrollWindow(applicationDate, 6);
  const credits = p.payrollCredits6m.length === 6 ? p.payrollCredits6m : [...Array(6 - Math.min(6, p.payrollCredits6m.length)).fill(0), ...p.payrollCredits6m.slice(-6)];
  const single = sourceCode(p.payrollSource);
  return months.map((month, i) => {
    const amount = credits[i] ?? 0;
    const source = p.payrollSources6m?.[i] ?? single;
    return { month, amount: amount > 0 ? amount : 0, source: amount > 0 ? source : null };
  });
}

export function profileToInput(p: EligibilityProfile, params: ProductParams, fallbackDate = new Date()): EligibilityInput {
  const at = parseDay(p.applicationDate) ?? fallbackDate;
  return {
    applicationDate: at,
    dateOfBirth: parseDay(p.dateOfBirth),
    nrc: p.nrcNo || null,
    accountHolderNrc: p.accountHolderNrc || null,
    payrollAccountNo: p.payrollAccountNo || null,
    // The data has no account status column: an account is taken as active.
    payrollAccountActive: true,
    mobileRegisteredOwnName: p.mobileRegisteredOwnName,
    payrollMonths: payrollMonthsOf(p, at),
    declaredSalary: p.declaredMonthlySalary ?? 0,
    employmentType: employmentCode(p.employmentType),
    currentJobJoinDate: parseDay(p.currentJobJoinDate),
    previousJobStart: parseDay(p.previousJobStart),
    previousJobEnd: parseDay(p.previousJobEnd),
    contractEndDate: parseDay(p.contractEndDate),
    tenorMonths: p.loanTenorMonths,
    requestedAmount: p.requestedAmount ?? 0,
    existingLoan: p.existingAyaLoan ?? false,
    overdueDays: p.overdueDays ?? 0,
    activePersonalLoans: p.activePersonalLoans ?? 0,
    existingMonthlyInstalments: p.existingMonthlyInstalments ?? 0,
    hrLetterDate: parseDay(p.hrLetterDate),
    documentsSubmitted: documentTypesFromAliases(p.documentsSubmitted, params),
    watchlist: p.watchlistFlag ?? false,
  };
}
