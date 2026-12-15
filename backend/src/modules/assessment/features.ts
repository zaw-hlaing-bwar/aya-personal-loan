import type { CbsCustomer } from '../corebanking/types.js';
import { PayrollMonth, PayrollSource, payrollRun } from './eligibility.js';

/** Behavioural features derived from core banking data. null = not available (e.g. new-to-bank). */
export interface CbsFeatures {
  isExistingCustomer: boolean;
  customerId: string | null;
  relationshipMonths: number | null;
  /** Complete calendar months of account history available (max 6 used). */
  monthsOfHistory: number;
  avgMonthlyInflow: number | null;
  salaryMonths6: number | null;
  avgSalary: number | null;
  salaryRegularity: number | null;
  /** Complete months since the last salary credit (0 = paid last month). null = none in the 6-month window. */
  monthsSinceLastSalary: number | null;
  avgMonthEndBalance: number | null;
  balanceVolatility: number | null;
  internalOutstanding: number;
  internalMonthlyObligations: number;
  activeFacilityCount: number;
  currentDpd: number | null;
  maxDpd12m: number | null;
  hasWrittenOff: boolean | null;
  payrollEmployerCode: string | null;
  /** Salary credits per month for the last 6 complete months, oldest first, with the channel (AYA Bank or AYAPay). */
  payrollMonths: PayrollMonth[];
  /** Months in a row with salary, ending last month, both channels combined (rule E04). */
  payrollConsecutiveMonths: number;
  /** Active loan facilities at the bank (rule E10). */
  activePersonalLoans: number;
}

const LOOKBACK = 6;

function monthsBetween(from: Date, to: Date): number {
  return (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
}

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

export function deriveFeatures(cbs: CbsCustomer | null, now: Date): CbsFeatures {
  if (!cbs) {
    return {
      isExistingCustomer: false,
      customerId: null,
      relationshipMonths: null,
      monthsOfHistory: 0,
      avgMonthlyInflow: null,
      salaryMonths6: null,
      avgSalary: null,
      salaryRegularity: null,
      monthsSinceLastSalary: null,
      avgMonthEndBalance: null,
      balanceVolatility: null,
      internalOutstanding: 0,
      internalMonthlyObligations: 0,
      activeFacilityCount: 0,
      currentDpd: null,
      maxDpd12m: null,
      hasWrittenOff: null,
      payrollEmployerCode: null,
      payrollMonths: window6(now).map((month) => ({ month, amount: 0, source: null })),
      payrollConsecutiveMonths: 0,
      activePersonalLoans: 0,
    };
  }

  // The last LOOKBACK complete calendar months (the current month is incomplete).
  const window = window6(now);
  const sourceByMonth = new Map<string, PayrollSource>();

  const inflowByMonth = new Map<string, number>();
  const salaryByMonth = new Map<string, number>();
  const balanceByMonth = new Map<string, number>();
  const monthsSeen = new Set<string>();

  for (const acc of cbs.accounts) {
    if (acc.type === 'WALLET') {
      // AYAPay wallet: only salary credits count (the money is moved to the bank account and counted there).
      for (const t of acc.transactions) {
        const m = t.date.slice(0, 7);
        if (!window.includes(m) || t.direction !== 'CR' || t.category !== 'SALARY') continue;
        salaryByMonth.set(m, (salaryByMonth.get(m) ?? 0) + t.amount);
        sourceByMonth.set(m, 'AYAPAY');
      }
      continue;
    }
    for (const b of acc.monthEndBalances) {
      if (!window.includes(b.month)) continue;
      monthsSeen.add(b.month);
      balanceByMonth.set(b.month, (balanceByMonth.get(b.month) ?? 0) + b.balance);
    }
    for (const t of acc.transactions) {
      const m = t.date.slice(0, 7);
      if (!window.includes(m) || t.direction !== 'CR') continue;
      inflowByMonth.set(m, (inflowByMonth.get(m) ?? 0) + t.amount);
      if (t.category === 'SALARY') {
        salaryByMonth.set(m, (salaryByMonth.get(m) ?? 0) + t.amount);
        if (!sourceByMonth.has(m)) sourceByMonth.set(m, 'AYA_BANK');
      }
    }
  }

  const history = window.filter((m) => monthsSeen.has(m));
  const n = history.length;
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  const inflows = history.map((m) => inflowByMonth.get(m) ?? 0);
  const salaries = [...salaryByMonth.values()];
  const balances = history.map((m) => balanceByMonth.get(m) ?? 0);

  let volatility: number | null = null;
  if (n >= 2) {
    const mean = sum(balances) / n;
    const sd = Math.sqrt(sum(balances.map((b) => (b - mean) ** 2)) / n);
    volatility = mean > 0 ? Math.round((sd / mean) * 1000) / 1000 : 1;
  }

  const active = cbs.facilities.filter((f) => f.status === 'ACTIVE');
  const payrollMonths: PayrollMonth[] = window.map((month) => ({
    month,
    amount: salaryByMonth.get(month) ?? 0,
    source: sourceByMonth.get(month) ?? null,
  }));
  const lastSalaryIdx = window.map((m) => salaryByMonth.has(m)).lastIndexOf(true);

  return {
    isExistingCustomer: true,
    customerId: cbs.customerId,
    relationshipMonths: Math.max(0, monthsBetween(new Date(cbs.customerSince), now)),
    monthsOfHistory: n,
    avgMonthlyInflow: n ? Math.round(sum(inflows) / n) : null,
    salaryMonths6: salaryByMonth.size,
    avgSalary: salaries.length ? Math.round(sum(salaries) / salaries.length) : null,
    salaryRegularity: n ? Math.round((salaryByMonth.size / LOOKBACK) * 100) / 100 : null,
    monthsSinceLastSalary: lastSalaryIdx === -1 ? null : window.length - 1 - lastSalaryIdx,
    avgMonthEndBalance: n ? Math.round(sum(balances) / n) : null,
    balanceVolatility: volatility,
    internalOutstanding: sum(active.map((f) => f.outstanding)),
    internalMonthlyObligations: sum(active.map((f) => f.monthlyInstalment)),
    activeFacilityCount: active.length,
    currentDpd: Math.max(0, ...active.map((f) => f.currentDpd)),
    maxDpd12m: Math.max(0, ...cbs.facilities.map((f) => f.maxDpd12m)),
    hasWrittenOff: cbs.facilities.some((f) => f.status === 'WRITTEN_OFF'),
    payrollEmployerCode: cbs.payroll?.employerCode ?? null,
    payrollMonths,
    payrollConsecutiveMonths: payrollRun(payrollMonths),
    activePersonalLoans: active.filter((f) => f.type === 'LOAN').length,
  };
}

function window6(now: Date): string[] {
  const window: string[] = [];
  for (let i = LOOKBACK; i >= 1; i--) window.push(monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  return window;
}
