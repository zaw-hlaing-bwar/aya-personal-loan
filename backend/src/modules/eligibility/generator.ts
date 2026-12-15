/**
 * Generates the corrected synthetic test data for the AYAPay eligibility check:
 * 500 profiles in the planned mix (sheet "Test data", Day 2 preparation V0.1), with
 * test cases TC01–TC22 as named rows. Deterministic: the same seed gives the same file.
 *
 * Expected results come from how each profile is built (which rule it is meant to break),
 * not from the engine, so running the engine over the file is a real test.
 * They assume the V0.1 draft thresholds in the default product settings.
 *
 * All data is synthetic. NRC numbers use the 9xxxxx range and names are generated.
 */
import { addMonths } from '../../common/money.js';
import { calculateEligibleAmount, type PayrollSource } from '../assessment/eligibility.js';
import { roundDown } from '../../common/money.js';
import type { ProductParams } from '../config/productConfig.schema.js';
import { isoDay, parseDay, type EligibilityProfile } from './profile.js';

export const DEMO_APPLICATION_DATE = '2026-12-16';

export const PROFILE_MIX = [
  { group: 'Eligible, normal', planned: 240, purpose: 'Happy path, both AYA Bank and AYAPay payroll' },
  { group: 'Eligible, on a threshold', planned: 60, purpose: 'Age 20 or 59, exactly 3 payroll months, HR letter 30 days old' },
  { group: 'Payroll flag = No', planned: 60, purpose: '2 months, 3 months with a gap, or no payroll' },
  { group: 'Fail one other rule (E01 to E13)', planned: 120, purpose: 'About 10 per rule, one reject reason each' },
  { group: 'Fail several rules', planned: 20, purpose: 'Check that every reason is returned' },
] as const;
type Group = (typeof PROFILE_MIX)[number]['group'];
const [NORMAL, THRESHOLD, PAYROLL_NO, FAIL_ONE, FAIL_MANY] = PROFILE_MIX.map((m) => m.group) as Group[];

const ALL_DOCS = ['nrc', 'household', 'ward_letter', 'selfie', 'bills_3m', 'hr_letter', 'payslips_3m'];
const TOWNSHIPS = ['12/BAHANA', '12/KAMAYA', '12/DAGAMA', '12/THAKATA', '12/LAMANA', '12/MAYAKA', '12/SAKHANA', '9/MAHTANA', '5/MAYANA', '14/PATHANA', '13/TAGANA', '7/PAKHANA'];
const MOBILE_PREFIX = ['25', '26', '42', '44', '45', '66', '69', '76', '77', '78', '79', '95', '96', '97', '98', '99'];
const GIVEN = ['Aung', 'Min', 'Thura', 'Kyaw', 'Zaw', 'Htet', 'Naing', 'Hein', 'Soe', 'Lin', 'Myo', 'Win', 'Thant', 'Phyo', 'Ye', 'Nay'];
const GIVEN_F = ['Aye', 'Hnin', 'Thandar', 'Su', 'Nilar', 'Khin', 'May', 'Thiri', 'Ei', 'Phyu', 'Wai', 'Yamin', 'Zin', 'Mon', 'Nwe', 'Cho'];
const OCCUPATIONS = ['Officer', 'Senior Officer', 'Supervisor', 'Assistant Manager', 'Manager', 'Teacher', 'Nurse', 'Engineer', 'Accountant', 'Driver', 'Technician', 'Clerk'];
const TENORS = [6, 9, 12, 18, 24, 30, 36];

/** Rules in report order and their reject codes (V0.1). */
const REJECT: Record<string, string> = {
  E01: 'R01', E02: 'R02', E03: 'R03', E04: 'R04', E05: 'R05', E06: 'R06', E07: 'R07',
  E08: 'R08', E09: 'R09', E10: 'R10', E11: 'R11', E12: 'R12', E13: 'R13',
};
const ONE_RULE_TARGETS = ['E01', 'E02', 'E03', 'E05', 'E06', 'E07', 'E08', 'E09', 'E10', 'E11', 'E12', 'E13'];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = () => number;
const int = (r: Rand, min: number, max: number) => min + Math.floor(r() * (max - min + 1));
const pick = <T,>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const round = (n: number, unit: number) => Math.round(n / unit) * unit;

const day = (s: string) => parseDay(s)!;
const plusDays = (s: string, n: number) => {
  const d = day(s);
  d.setDate(d.getDate() + n);
  return isoDay(d);
};
const plusMonths = (s: string, n: number) => isoDay(addMonths(day(s), n));
const minusYears = (s: string, n: number) => {
  const d = day(s);
  d.setFullYear(d.getFullYear() - n);
  return isoDay(d);
};

/** Months in a row with a credit from a recognised source, counting back from the latest month. */
function run(credits: number[], sources: (PayrollSource | null)[]): number {
  let n = 0;
  for (let i = 5; i >= 0 && credits[i] > 0 && sources[i] !== null; i--) n++;
  return n;
}

const SOURCE_LABEL: Record<PayrollSource, string> = { AYA_BANK: 'AYA Bank', AYAPAY: 'AYAPay' };
function sourceLabel(sources: (PayrollSource | null)[]): string {
  const used = [...new Set(sources.filter((s): s is PayrollSource => s !== null))];
  if (used.length === 0) return 'None';
  return used.map((s) => SOURCE_LABEL[s]).join(' + ');
}

interface Ctx {
  r: Rand;
  p: ProductParams;
}

/** A profile that passes every rule. */
function baseProfile(i: number, { r }: Ctx): EligibilityProfile {
  const app = DEMO_APPLICATION_DATE;
  const female = r() < 0.5;
  const age = int(r, 23, 55);
  const dob = plusDays(minusYears(app, age), -int(r, 1, 360));
  const honorific = female ? (age >= 35 ? 'Daw' : 'Ma') : age >= 35 ? 'U' : 'Ko';
  const names = female ? GIVEN_F : GIVEN;
  const name = `${honorific} ${pick(r, names)} ${pick(r, names)}${r() < 0.4 ? ` ${pick(r, names)}` : ''}`;
  const nrc = `${pick(r, TOWNSHIPS)}(N)${900000 + i}`;
  const salary = round(400_000 + Math.pow(r(), 2) * 2_100_000, 10_000);

  // Payroll: 3–6 months in a row ending last month; AYA Bank, AYAPay, or moved from AYA Bank to AYAPay.
  const months = r() < 0.7 ? 6 : int(r, 4, 5);
  const kind = r();
  const credits = Array.from({ length: 6 }, (_, m) => (m >= 6 - months ? salary : 0));
  const sources: (PayrollSource | null)[] = credits.map((c, m) => {
    if (!c) return null;
    if (kind < 0.5) return 'AYA_BANK';
    if (kind < 0.85) return 'AYAPAY';
    return m >= 4 ? 'AYAPAY' : 'AYA_BANK';
  });
  const declared = round(salary * (1 + (r() - 0.5) * 0.1), 1000);

  const empRoll = r();
  const employmentType = empRoll < 0.85 ? 'Salaried' : empRoll < 0.95 ? 'Part-time' : 'Paid volunteer';
  const tenor = pick(r, TENORS);
  const jobMonths = int(r, 7, 180);
  const join = plusDays(plusMonths(app, -jobMonths), -int(r, 0, 20));
  let previousJobStart: string | null = null;
  let previousJobEnd: string | null = null;
  if (jobMonths < 24) {
    previousJobEnd = plusDays(join, -int(r, 10, 60));
    previousJobStart = plusMonths(previousJobEnd, -int(r, 12, 60));
  }
  const maturity = plusMonths(app, tenor);
  const contractEnd = employmentType === 'Salaried' ? null : plusDays(maturity, int(r, 30, 400));

  const hasLoan = r() < 0.15;
  return {
    customerId: `SYN-${String(i).padStart(6, '0')}`,
    applicationDate: app,
    payrollAccountNo: `1${String(i).padStart(4, '0')}${int(r, 100000, 999999)}`,
    accountHolderName: name,
    nrcNo: nrc,
    accountHolderNrc: nrc,
    mobileNo: `09${pick(r, MOBILE_PREFIX)}${String(int(r, 0, 9_999_999)).padStart(7, '0')}`,
    mobileRegisteredOwnName: true,
    dateOfBirth: dob,
    maritalStatus: r() < 0.55 ? 'Married' : 'Single',
    dependents: int(r, 0, 5),
    relationshipWithAya: r() < 0.6 ? 'Payroll + Deposit' : 'Payroll',
    payrollSource: sourceLabel(sources),
    payrollCredits6m: credits,
    payrollSources6m: sources,
    payrollConsecutiveMonths: 0, // set by finish()
    ayaPayrollFlag: null,
    declaredMonthlySalary: declared,
    employmentType,
    currentJobJoinDate: join,
    previousJobStart,
    previousJobEnd,
    contractEndDate: contractEnd,
    companyName: `Synthetic Company ${int(r, 1, 120)}`,
    occupationType: pick(r, OCCUPATIONS),
    loanTenorMonths: tenor,
    requestedAmount: 0, // set by finish()
    existingAyaLoan: hasLoan,
    overdueDays: 0,
    activePersonalLoans: 0,
    existingMonthlyInstalments: hasLoan ? round(salary * (0.05 + r() * 0.07), 1000) : 0,
    hrLetterDate: plusDays(app, -int(r, 0, 29)),
    documentsSubmitted: [...ALL_DOCS],
    watchlistFlag: false,
  };
}

/** E14 amount for a profile, as the bank would offer it (payroll customers: no haircut). */
function eligibleFor(prof: EligibilityProfile, p: ProductParams): number {
  const credits = prof.payrollCredits6m.filter((c) => c > 0).slice(-3);
  const avg = credits.length ? credits.reduce((a, b) => a + b, 0) / credits.length : null;
  const salary = Math.round(avg !== null ? Math.min(prof.declaredMonthlySalary ?? 0, avg) : prof.declaredMonthlySalary ?? 0);
  return calculateEligibleAmount(
    {
      salary,
      requested: Number.MAX_SAFE_INTEGER,
      tenorMonths: prof.loanTenorMonths ?? p.affordability.assumedTenorMonths,
      existingInstalments: prof.existingMonthlyInstalments ?? 0,
      segment: 'PAYROLL',
    },
    p,
  ).eligibleAmount;
}

/** Fills the worked-out columns and the request: within the eligible amount, or above it for a reduced offer. */
function finish(prof: EligibilityProfile, { r, p }: Ctx, opts: { reduced?: boolean; requested?: number } = {}): EligibilityProfile {
  const sources = prof.payrollSources6m ?? prof.payrollCredits6m.map(() => null);
  prof.payrollConsecutiveMonths = run(prof.payrollCredits6m, sources);
  prof.ayaPayrollFlag = prof.payrollConsecutiveMonths >= 3 ? 'Yes' : 'No';
  prof.payrollSource = sourceLabel(sources.map((s, i) => (prof.payrollCredits6m[i] > 0 ? s : null)));
  if (opts.requested !== undefined) {
    prof.requestedAmount = opts.requested;
  } else {
    const eligible = eligibleFor(prof, p);
    if (opts.reduced) {
      prof.requestedAmount = Math.min(p.limits.maxLimit * 2, roundDown(eligible * (1.2 + r() * 0.8), 100_000) + 100_000);
    } else {
      prof.requestedAmount = Math.max(p.limits.minLimit, roundDown(eligible * (0.3 + r() * 0.7), 100_000));
    }
  }
  if (prof.expectedResult === 'ELIGIBLE') prof.expectedReducedOffer = !!opts.reduced;
  return prof;
}

const expectFail = (prof: EligibilityProfile, rules: string[]) => {
  const codes = [...new Set(rules.map((x) => REJECT[x]))].sort();
  prof.expectedResult = 'NOT_ELIGIBLE';
  prof.expectedRejectCodes = codes;
  return prof;
};
const expectPass = (prof: EligibilityProfile) => {
  prof.expectedResult = 'ELIGIBLE';
  prof.expectedRejectCodes = [];
  return prof;
};

// ---------------------------------------------------------------- one change per rule

/** Breaks one rule. Each variant breaks only that rule on a base profile. */
function breakRule(rule: string, prof: EligibilityProfile, v: number, r: Rand): string {
  const app = DEMO_APPLICATION_DATE;
  switch (rule) {
    case 'E01': {
      const age = [18, 19, 60, 61, 62][v % 5];
      prof.dateOfBirth = plusDays(minusYears(app, age), -int(r, 0, 300));
      if (age < 20) {
        prof.currentJobJoinDate = plusMonths(app, -int(r, 7, 12));
        prof.previousJobEnd = plusDays(prof.currentJobJoinDate, -30);
        prof.previousJobStart = plusMonths(prof.previousJobEnd, -6);
        prof.employmentType = 'Salaried';
        prof.contractEndDate = null;
      }
      return `Age ${age}`;
    }
    case 'E02':
      if (v % 3 === 2) {
        prof.nrcNo = prof.nrcNo.replace(/\d{6}$/, (d) => d.slice(0, 5));
        prof.accountHolderNrc = prof.nrcNo;
        return 'NRC not in a valid format (5 digits)';
      }
      prof.accountHolderNrc = prof.nrcNo.replace(/\d{6}$/, (d) => String(Number(d) === 999999 ? 900000 : Number(d) + 1));
      return 'NRC does not match the account holder';
    case 'E03':
      prof.mobileRegisteredOwnName = false;
      return 'Mobile not registered in own name';
    case 'E05':
      prof.payrollAccountNo = v % 2 ? prof.payrollAccountNo.slice(0, 10) : `${prof.payrollAccountNo}${int(r, 0, 9)}`;
      return `Payroll account has ${prof.payrollAccountNo.length} digits`;
    case 'E06': {
      const avg = prof.payrollCredits6m.filter((c) => c > 0).slice(-1)[0];
      if (v % 3 === 0) {
        prof.declaredMonthlySalary = round(avg * (1.2 + r() * 0.3), 1000);
        return 'Declared salary well above payroll';
      }
      if (v % 3 === 1) {
        prof.declaredMonthlySalary = round(avg * (0.6 + r() * 0.25), 1000);
        return 'Declared salary well below payroll';
      }
      const low = round(int(r, 200_000, 290_000), 10_000);
      prof.payrollCredits6m = prof.payrollCredits6m.map((c) => (c > 0 ? low : 0));
      prof.declaredMonthlySalary = low;
      prof.existingAyaLoan = false;
      prof.existingMonthlyInstalments = 0;
      return 'Salary below the minimum';
    }
    case 'E07':
      prof.employmentType = 'Salaried';
      prof.contractEndDate = null;
      if (v % 2 === 0) {
        prof.currentJobJoinDate = plusMonths(app, -int(r, 1, 5));
        prof.previousJobEnd = plusDays(prof.currentJobJoinDate, -20);
        prof.previousJobStart = plusMonths(prof.previousJobEnd, -36);
        return 'Under 6 months in the current job';
      }
      prof.currentJobJoinDate = plusMonths(app, -int(r, 6, 23));
      prof.previousJobStart = null;
      prof.previousJobEnd = null;
      return 'Under 2 years in the current job, no previous job dates';
    case 'E08': {
      prof.employmentType = v % 2 ? 'Paid volunteer' : 'Part-time';
      prof.loanTenorMonths = pick(r, [18, 24, 30, 36]);
      const maturity = plusMonths(app, prof.loanTenorMonths);
      prof.contractEndDate = plusDays(maturity, -int(r, 1, 150));
      return 'Contract ends before loan maturity';
    }
    case 'E09':
      prof.employmentType = 'Salaried';
      prof.contractEndDate = null;
      prof.loanTenorMonths = [3, 4, 5, 37, 48, 60][v % 6];
      return `Tenor ${prof.loanTenorMonths} months`;
    case 'E10':
      prof.existingAyaLoan = true;
      prof.existingMonthlyInstalments = round((prof.declaredMonthlySalary ?? 0) * 0.08, 1000);
      if (v % 2 === 0) {
        prof.overdueDays = int(r, 1, 90);
        return `Existing AYA loan ${prof.overdueDays} days overdue`;
      }
      prof.activePersonalLoans = int(r, 1, 2);
      return `${prof.activePersonalLoans} active AYA personal loan(s)`;
    case 'E11':
      if (v % 4 === 3) {
        prof.hrLetterDate = null;
        return 'No HR letter';
      }
      prof.hrLetterDate = plusDays(app, -int(r, 31, 60));
      return 'HR letter older than 30 days';
    case 'E12': {
      const drop = ALL_DOCS[v % ALL_DOCS.length];
      prof.documentsSubmitted = ALL_DOCS.filter((d) => d !== drop);
      return `Missing ${drop}`;
    }
    case 'E13':
      prof.watchlistFlag = true;
      return 'On the internal watchlist';
    case 'E04': {
      // Two months only, ending last month: still a salary average, so only E04 fails.
      const amt = prof.payrollCredits6m.filter((c) => c > 0).slice(-1)[0];
      prof.payrollCredits6m = [0, 0, 0, 0, amt, amt];
      prof.payrollSources6m = [null, null, null, null, 'AYAPAY', 'AYAPAY'];
      return 'Only 2 months of payroll';
    }
  }
  throw new Error(`No change defined for ${rule}`);
}

// ---------------------------------------------------------------- test cases TC01–TC22

function testCases(ctx: Ctx, next: () => number): EligibilityProfile[] {
  const app = DEMO_APPLICATION_DATE;
  const tc = (code: string, group: Group, note: string, build: (b: EligibilityProfile) => void, finishOpts?: Parameters<typeof finish>[2]) => {
    const b = baseProfile(next(), ctx);
    // Fixed, readable values for the named cases.
    b.employmentType = 'Salaried';
    b.currentJobJoinDate = plusMonths(app, -40);
    b.previousJobStart = null;
    b.previousJobEnd = null;
    b.contractEndDate = null;
    b.payrollCredits6m = Array(6).fill(850_000);
    b.payrollSources6m = Array(6).fill('AYA_BANK');
    b.declaredMonthlySalary = 850_000;
    b.loanTenorMonths = 24;
    b.existingAyaLoan = false;
    b.existingMonthlyInstalments = 0;
    b.dateOfBirth = '1991-05-20';
    b.hrLetterDate = '2026-12-01';
    build(b);
    b.testCase = code;
    b.group = group;
    b.note = note;
    return finish(b, ctx, finishOpts);
  };
  const two = (b: EligibilityProfile) => {
    b.payrollCredits6m = [0, 0, 0, 0, 850_000, 850_000];
    b.payrollSources6m = [null, null, null, null, 'AYA_BANK', 'AYA_BANK'];
  };
  return [
    tc('TC01', NORMAL, 'Happy path, AYA Bank payroll for 6 months', (b) => expectPass(b), { requested: 3_000_000 }),
    tc('TC02', THRESHOLD, 'AYAPay payroll for exactly 3 consecutive months', (b) => {
      b.payrollCredits6m = [0, 0, 0, 850_000, 850_000, 850_000];
      b.payrollSources6m = [null, null, null, 'AYAPAY', 'AYAPAY', 'AYAPAY'];
      expectPass(b);
    }, { requested: 3_000_000 }),
    tc('TC03', PAYROLL_NO, 'Only 2 months of payroll', (b) => { two(b); expectFail(b, ['E04']); }, { requested: 3_000_000 }),
    tc('TC04', PAYROLL_NO, '3 months of payroll with a gap', (b) => {
      b.payrollCredits6m = [0, 0, 850_000, 0, 850_000, 850_000];
      b.payrollSources6m = [null, null, 'AYA_BANK', null, 'AYA_BANK', 'AYA_BANK'];
      expectFail(b, ['E04']);
    }, { requested: 3_000_000 }),
    tc('TC05', PAYROLL_NO, '3 consecutive months, but none last month', (b) => {
      b.payrollCredits6m = [850_000, 850_000, 850_000, 0, 0, 0];
      b.payrollSources6m = ['AYA_BANK', 'AYA_BANK', 'AYA_BANK', null, null, null];
      expectFail(b, ['E04']);
    }, { requested: 3_000_000 }),
    tc('TC06', NORMAL, '2 months AYA Bank, then 1 month AYAPay (sources combine)', (b) => {
      b.payrollCredits6m = [0, 0, 0, 850_000, 850_000, 850_000];
      b.payrollSources6m = [null, null, null, 'AYA_BANK', 'AYA_BANK', 'AYAPAY'];
      expectPass(b);
    }, { requested: 3_000_000 }),
    tc('TC07', THRESHOLD, 'Age exactly 20', (b) => {
      b.dateOfBirth = minusYears(app, 20);
      b.currentJobJoinDate = plusMonths(app, -12);
      b.previousJobEnd = plusDays(b.currentJobJoinDate, -30);
      b.previousJobStart = plusMonths(b.previousJobEnd, -6);
      expectPass(b);
    }, { requested: 3_000_000 }),
    tc('TC08', FAIL_ONE, 'Age 19', (b) => {
      b.dateOfBirth = minusYears(app, 19);
      b.currentJobJoinDate = plusMonths(app, -12);
      b.previousJobEnd = plusDays(b.currentJobJoinDate, -30);
      b.previousJobStart = plusMonths(b.previousJobEnd, -6);
      expectFail(b, ['E01']);
    }, { requested: 3_000_000 }),
    tc('TC09', FAIL_ONE, 'Age 60', (b) => { b.dateOfBirth = minusYears(app, 60); expectFail(b, ['E01']); }, { requested: 3_000_000 }),
    tc('TC10', FAIL_ONE, 'NRC does not match the account holder', (b) => {
      b.accountHolderNrc = b.nrcNo.replace(/\d{6}$/, (d) => String(Number(d) + 1));
      expectFail(b, ['E02']);
    }, { requested: 3_000_000 }),
    tc('TC11', FAIL_ONE, 'Mobile not registered in own name', (b) => { b.mobileRegisteredOwnName = false; expectFail(b, ['E03']); }, { requested: 3_000_000 }),
    tc('TC12', FAIL_ONE, 'Payroll account number has 10 digits', (b) => { b.payrollAccountNo = b.payrollAccountNo.slice(0, 10); expectFail(b, ['E05']); }, { requested: 3_000_000 }),
    tc('TC13', FAIL_ONE, 'Declared salary 30% above payroll average', (b) => { b.declaredMonthlySalary = 1_105_000; expectFail(b, ['E06']); }, { requested: 3_000_000 }),
    tc('TC14', FAIL_ONE, '1 year in current job, no previous job dates', (b) => { b.currentJobJoinDate = plusMonths(app, -12); expectFail(b, ['E07']); }, { requested: 3_000_000 }),
    tc('TC15', FAIL_ONE, 'Contract ends before loan maturity', (b) => {
      b.employmentType = 'Part-time';
      b.contractEndDate = plusDays(plusMonths(app, 24), -60);
      expectFail(b, ['E08']);
    }, { requested: 3_000_000 }),
    tc('TC16', FAIL_ONE, 'Tenor outside the allowed range (48 months)', (b) => { b.loanTenorMonths = 48; expectFail(b, ['E09']); }, { requested: 3_000_000 }),
    tc('TC17', FAIL_ONE, 'Existing AYA loan 5 days overdue', (b) => {
      b.existingAyaLoan = true;
      b.overdueDays = 5;
      b.existingMonthlyInstalments = 80_000;
      expectFail(b, ['E10']);
    }, { requested: 3_000_000 }),
    tc('TC18', FAIL_ONE, 'HR letter 45 days old', (b) => { b.hrLetterDate = plusDays(app, -45); expectFail(b, ['E11']); }, { requested: 3_000_000 }),
    tc('TC19', FAIL_ONE, 'Ward recommendation letter missing', (b) => {
      b.documentsSubmitted = ALL_DOCS.filter((d) => d !== 'ward_letter');
      expectFail(b, ['E12']);
    }, { requested: 3_000_000 }),
    tc('TC20', FAIL_ONE, 'Applicant on internal watchlist (generic message only)', (b) => { b.watchlistFlag = true; expectFail(b, ['E13']); }, { requested: 3_000_000 }),
    tc('TC21', NORMAL, 'Requested amount above the eligible amount: reduced offer', (b) => expectPass(b), { requested: 10_000_000, reduced: true }),
    tc('TC22', FAIL_MANY, 'Age 60 and only 2 months of payroll', (b) => {
      b.dateOfBirth = minusYears(app, 60);
      two(b);
      expectFail(b, ['E01', 'E04']);
    }, { requested: 3_000_000 }),
  ];
}

// ---------------------------------------------------------------- the 500

export function generateProfiles(p: ProductParams, seed = 20261216): EligibilityProfile[] {
  const r = mulberry32(seed);
  const ctx: Ctx = { r, p };
  let n = 0;
  const next = () => ++n;
  const out: EligibilityProfile[] = testCases(ctx, next);
  const count = (g: Group) => out.filter((x) => x.group === g).length;
  const app = DEMO_APPLICATION_DATE;

  // Eligible, normal: about one in eight asks for more than the bank can offer.
  while (count(NORMAL) < 240) {
    const b = expectPass(baseProfile(next(), ctx));
    b.group = NORMAL;
    const reduced = r() < 0.125;
    b.note = reduced ? 'Requested above eligible amount: reduced offer' : `${b.payrollSource} payroll, ${b.employmentType.toLowerCase()}`;
    out.push(finish(b, ctx, { reduced }));
  }

  // Eligible, on a threshold.
  const thresholds: [number, string, (b: EligibilityProfile) => void][] = [
    [7, 'Age exactly 20', (b) => {
      b.dateOfBirth = minusYears(app, 20);
      b.employmentType = 'Salaried';
      b.contractEndDate = null;
      b.currentJobJoinDate = plusMonths(app, -int(r, 7, 12));
      b.previousJobEnd = plusDays(b.currentJobJoinDate, -30);
      b.previousJobStart = plusMonths(b.previousJobEnd, -6);
    }],
    [8, 'Age 59 (60th birthday tomorrow)', (b) => { b.dateOfBirth = plusDays(minusYears(app, 60), 1); }],
    [7, 'Exactly 3 payroll months', (b) => {
      const amt = b.payrollCredits6m[5];
      b.payrollCredits6m = [0, 0, 0, amt, amt, amt];
      const s = pick(r, ['AYA_BANK', 'AYAPAY'] as const);
      b.payrollSources6m = [null, null, null, s, s, s];
    }],
    [8, 'HR letter exactly 30 days old', (b) => { b.hrLetterDate = plusDays(app, -30); }],
    [6, 'Declared salary exactly 10% above payroll', (b) => { b.declaredMonthlySalary = Math.round(b.payrollCredits6m[5] * 1.1); }],
    [4, 'Declared salary exactly 10% below payroll', (b) => { b.declaredMonthlySalary = Math.round(b.payrollCredits6m[5] * 0.9); }],
    [4, 'Tenor 6 months (minimum)', (b) => { b.loanTenorMonths = 6; if (b.contractEndDate) b.contractEndDate = plusMonths(app, 12); }],
    [4, 'Tenor 36 months (maximum)', (b) => { b.loanTenorMonths = 36; if (b.contractEndDate) b.contractEndDate = plusMonths(app, 40); }],
    [5, 'Exactly 6 months in the current job', (b) => {
      b.employmentType = 'Salaried';
      b.contractEndDate = null;
      b.currentJobJoinDate = plusMonths(app, -6);
      b.previousJobEnd = plusDays(b.currentJobJoinDate, -15);
      b.previousJobStart = plusMonths(b.previousJobEnd, -30);
    }],
    [5, 'Contract ends on the loan maturity date', (b) => {
      b.employmentType = 'Part-time';
      b.contractEndDate = plusMonths(app, b.loanTenorMonths ?? 24);
    }],
  ];
  for (const [times, note, apply] of thresholds) {
    for (let k = 0; k < times && count(THRESHOLD) < 60; k++) {
      const b = expectPass(baseProfile(next(), ctx));
      apply(b);
      b.group = THRESHOLD;
      b.note = note;
      out.push(finish(b, ctx));
    }
  }

  // Payroll flag = No.
  const payrollNo: [number, string, (amt: number) => [number[], (PayrollSource | null)[]]][] = [
    [19, 'Only 2 months of payroll', (a) => [[0, 0, 0, 0, a, a], [null, null, null, null, 'AYAPAY', 'AYAPAY']]],
    [14, '3 months of payroll with a gap', (a) => [[0, a, a, 0, a, a], [null, 'AYA_BANK', 'AYA_BANK', null, 'AYA_BANK', 'AYA_BANK']]],
    [9, '3 months in a row, none last month', (a) => [[0, a, a, a, 0, 0], [null, 'AYAPAY', 'AYAPAY', 'AYAPAY', null, null]]],
    [10, 'No payroll at all', () => [[0, 0, 0, 0, 0, 0], [null, null, null, null, null, null]]],
    [5, 'Only last month', (a) => [[0, 0, 0, 0, 0, a], [null, null, null, null, null, 'AYA_BANK']]],
  ];
  for (const [times, note, shape] of payrollNo) {
    for (let k = 0; k < times && count(PAYROLL_NO) < 60; k++) {
      const b = expectFail(baseProfile(next(), ctx), ['E04']);
      [b.payrollCredits6m, b.payrollSources6m] = shape(b.payrollCredits6m[5]);
      b.relationshipWithAya = b.payrollCredits6m.some((c) => c > 0) ? 'Payroll + Deposit' : 'Deposit';
      b.group = PAYROLL_NO;
      b.note = note;
      out.push(finish(b, ctx, { requested: round(int(r, 5, 40) * 100_000, 100_000) }));
    }
  }

  // Fail one other rule: 10 per rule, fewer where a named test case already covers it.
  for (const rule of ONE_RULE_TARGETS) {
    const have = out.filter((x) => x.group === FAIL_ONE && x.expectedRejectCodes?.[0] === REJECT[rule]).length;
    for (let v = have; v < 10 && count(FAIL_ONE) < 120; v++) {
      const b = expectFail(baseProfile(next(), ctx), [rule]);
      b.note = breakRule(rule, b, v, r);
      b.group = FAIL_ONE;
      out.push(finish(b, ctx, { requested: round(int(r, 5, 40) * 100_000, 100_000) }));
    }
  }

  // Fail several rules: 2 or 3 rules that do not affect each other.
  const combinable = ['E01', 'E02', 'E03', 'E04', 'E05', 'E06', 'E07', 'E09', 'E10', 'E11', 'E12', 'E13'];
  while (count(FAIL_MANY) < 20) {
    const k = r() < 0.6 ? 2 : 3;
    const chosen = new Set<string>();
    while (chosen.size < k) chosen.add(pick(r, combinable));
    const rules = [...chosen].sort();
    const b = expectFail(baseProfile(next(), ctx), rules);
    // E04 first, so that E06 compares with the remaining payroll months.
    const notes = [...rules].sort((a, z) => (a === 'E04' ? -1 : z === 'E04' ? 1 : a.localeCompare(z))).map((rule, i) => breakRule(rule, b, i, r));
    b.group = FAIL_MANY;
    b.note = notes.join('; ');
    out.push(finish(b, ctx, { requested: round(int(r, 5, 40) * 100_000, 100_000) }));
  }

  return out;
}
