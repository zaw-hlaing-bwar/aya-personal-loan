import type { CbsAccount, CbsAccountLookup, CbsCustomer, CbsFacility, CbsTransaction, CoreBankingAdapter } from './types.js';

/**
 * DUMMY core banking data, used until the real core banking API is integrated.
 * Each profile produces 12 months of transactions ending this month, generated
 * deterministically (same NRC gives the same data within a month).
 */
interface Profile {
  customerId: string;
  fullName: string;
  nrc: string;
  dateOfBirth: string;
  phone: string;
  customerSince: string;
  payroll?: { employerCode: string; employerName: string };
  /** Monthly salary credited by the payroll employer. */
  salary?: number;
  /** Months (0 = this month, 1 = last month, ...) in which salary did NOT arrive. */
  missingSalaryMonths?: number[];
  /** Salary goes to the AYAPay wallet in months 0..walletSalaryFrom (and to the bank account before). */
  walletSalaryFrom?: number;
  /** Other monthly inflows (transfers, cash deposits). */
  otherInflow: number;
  /** Share of inflows spent each month (0..1). */
  spendRatio: number;
  openingBalance: number;
  /** Only this many recent months of history exist (default 12). */
  historyMonths?: number;
  facilities: CbsFacility[];
  scenario: string;
}

const PROFILES: Profile[] = [
  {
    customerId: 'CIF0001001', fullName: 'Daw Aye Aye Mon', nrc: '12/BAHANA(N)100001', dateOfBirth: '1986-04-12',
    phone: '09420000001', customerSince: '2015-06-01',
    payroll: { employerCode: 'GOV-MOE', employerName: 'Ministry of Education' },
    salary: 650_000, otherInflow: 50_000, spendRatio: 0.85, openingBalance: 900_000, facilities: [],
    scenario: 'Payroll, government teacher, clean history',
  },
  {
    customerId: 'CIF0001002', fullName: 'U Kyaw Zin Htet', nrc: '12/KAMAYA(N)100002', dateOfBirth: '1982-09-30',
    phone: '09420000002', customerSince: '2012-02-15',
    payroll: { employerCode: 'MOU-GLT', employerName: 'Golden Lotus Trading Co., Ltd.' },
    salary: 2_400_000, otherInflow: 300_000, spendRatio: 0.8, openingBalance: 4_500_000,
    facilities: [
      { facilityId: 'CC-778001', type: 'CARD', limit: 3_000_000, outstanding: 900_000, monthlyInstalment: 150_000, currentDpd: 0, maxDpd12m: 0, status: 'ACTIVE' },
    ],
    scenario: 'Payroll, MOU partner, high income, existing card in good standing',
  },
  {
    customerId: 'CIF0001003', fullName: 'Ma Thandar Win', nrc: '9/MAHTANA(N)100003', dateOfBirth: '1994-01-20',
    phone: '09420000003', customerSince: '2021-08-10',
    payroll: { employerCode: 'MOU-SMM', employerName: 'Shwe Myint Mo Manufacturing' },
    salary: 900_000, missingSalaryMonths: [1, 4], otherInflow: 20_000, spendRatio: 0.95, openingBalance: 200_000,
    facilities: [
      { facilityId: 'LN-552013', type: 'LOAN', limit: 2_000_000, outstanding: 600_000, monthlyInstalment: 110_000, currentDpd: 0, maxDpd12m: 15, status: 'ACTIVE' },
    ],
    scenario: 'Payroll with irregular salary and a past 15-day arrear (expect REFER)',
  },
  {
    customerId: 'CIF0001004', fullName: 'Ko Min Thu', nrc: '12/DAGAMA(N)100004', dateOfBirth: '1990-07-05',
    phone: '09420000004', customerSince: '2019-03-01',
    otherInflow: 1_300_000, spendRatio: 0.8, openingBalance: 2_000_000, facilities: [],
    scenario: 'Existing customer, salary paid elsewhere, steady inflows',
  },
  {
    customerId: 'CIF0001005', fullName: 'U Hla Myint', nrc: '12/THAKATA(N)100005', dateOfBirth: '1978-11-11',
    phone: '09420000005', customerSince: '2016-05-20',
    otherInflow: 1_000_000, spendRatio: 0.98, openingBalance: 300_000,
    facilities: [
      { facilityId: 'LN-440120', type: 'LOAN', limit: 5_000_000, outstanding: 3_200_000, monthlyInstalment: 260_000, currentDpd: 45, maxDpd12m: 45, status: 'ACTIVE' },
    ],
    scenario: 'Existing customer currently 45 days overdue (expect knock-out)',
  },
  {
    customerId: 'CIF0001006', fullName: 'Daw Nilar Aung', nrc: '5/MAYANA(N)100006', dateOfBirth: '1980-02-28',
    phone: '09420000006', customerSince: '2014-10-10',
    otherInflow: 800_000, spendRatio: 0.9, openingBalance: 500_000,
    facilities: [
      { facilityId: 'LN-300045', type: 'LOAN', limit: 3_000_000, outstanding: 2_100_000, monthlyInstalment: 0, currentDpd: 0, maxDpd12m: 0, status: 'WRITTEN_OFF' },
    ],
    scenario: 'Existing customer with a written-off loan (expect knock-out)',
  },
  {
    customerId: 'CIF0001007', fullName: 'Ko Zaw Lin', nrc: '12/LAMANA(N)100007', dateOfBirth: '1998-12-01',
    phone: '09420000007', customerSince: '2022-01-05',
    otherInflow: 250_000, spendRatio: 0.97, openingBalance: 50_000, facilities: [],
    scenario: 'Existing customer with low inflows (expect income knock-out or small limit)',
  },
  {
    customerId: 'CIF0001008', fullName: 'Ma Su Su Hlaing', nrc: '14/PATHANA(N)100008', dateOfBirth: '1996-06-15',
    phone: '09420000008', customerSince: new Date(Date.now() - 95 * 86_400_000).toISOString().slice(0, 10),
    otherInflow: 700_000, spendRatio: 0.9, openingBalance: 100_000, historyMonths: 3, facilities: [],
    scenario: 'Account opened about 3 months ago: too little history, treated as new-to-bank',
  },
  {
    customerId: 'CIF0001009', fullName: 'Ko Aung Myo Min', nrc: '12/MAYAKA(N)100009', dateOfBirth: '1993-03-08',
    phone: '09420000009', customerSince: '2020-11-01',
    payroll: { employerCode: 'MOU-GLT', employerName: 'Golden Lotus Trading Co., Ltd.' },
    salary: 1_100_000, walletSalaryFrom: 12, otherInflow: 60_000, spendRatio: 0.85, openingBalance: 400_000, facilities: [],
    scenario: 'AYAPay payroll: salary paid into the AYAPay wallet every month',
  },
  {
    customerId: 'CIF0001010', fullName: 'Ma Hnin Wai Phyo', nrc: '12/SAKHANA(N)100010', dateOfBirth: '1997-08-21',
    phone: '09420000010', customerSince: '2019-04-15',
    payroll: { employerCode: 'GOV-MOE', employerName: 'Ministry of Education' },
    salary: 520_000, walletSalaryFrom: 1, missingSalaryMonths: [4, 5, 6], otherInflow: 30_000, spendRatio: 0.9, openingBalance: 250_000, facilities: [],
    scenario: 'Payroll moved from AYA Bank to AYAPay last month: 3-month run across both sources (sources combine)',
  },
  {
    customerId: 'CIF0001011', fullName: 'Daw Hnin Wai', nrc: '12/LAMANA(N)100011', dateOfBirth: '1991-08-08',
    phone: '09420000011', customerSince: '2018-06-01',
    payroll: { employerCode: 'GOV-MOH', employerName: 'Ministry of Health' },
    salary: 550_000, otherInflow: 20_000, spendRatio: 0.9, openingBalance: 300_000, facilities: [],
    scenario: 'Government nurse, AYA Bank payroll for years',
  },
  {
    customerId: 'CIF0001012', fullName: 'U Ye Lin Aung', nrc: '9/MAHTANA(N)100012', dateOfBirth: '1989-05-17',
    phone: '09420000012', customerSince: '2017-09-12',
    payroll: { employerCode: 'MOU-SMM', employerName: 'Shwe Myint Mo Manufacturing' },
    salary: 800_000, otherInflow: 40_000, spendRatio: 0.9, openingBalance: 350_000,
    facilities: [
      { facilityId: 'CC-661204', type: 'CARD', limit: 1_000_000, outstanding: 250_000, monthlyInstalment: 50_000, currentDpd: 0, maxDpd12m: 40, status: 'ACTIVE' },
    ],
    scenario: 'Payroll, card paid 40 days late earlier this year, now current (expect REFER)',
  },
  {
    // Kept out of the demo data, so a live pre-assessment on stage comes out eligible.
    customerId: 'CIF0001013', fullName: 'Ko Thiha Zaw', nrc: '12/BAHANA(N)100013', dateOfBirth: '1988-02-14',
    phone: '09420000013', customerSince: '2016-01-10',
    payroll: { employerCode: 'GOV-MOE', employerName: 'Ministry of Education' },
    salary: 700_000, otherInflow: 30_000, spendRatio: 0.85, openingBalance: 800_000, facilities: [],
    scenario: 'Payroll, government teacher, clean history, no loan with the bank (for a live pre-assessment)',
  },
  {
    customerId: 'CIF0001014', fullName: 'Ma Ei Mon Kyaw', nrc: '9/MAHTANA(N)100014', dateOfBirth: '1990-11-03',
    phone: '09420000014', customerSince: '2018-03-20',
    payroll: { employerCode: 'MOU-SMM', employerName: 'Shwe Myint Mo Manufacturing' },
    salary: 800_000, otherInflow: 40_000, spendRatio: 0.9, openingBalance: 350_000,
    facilities: [
      { facilityId: 'CC-661377', type: 'CARD', limit: 1_000_000, outstanding: 250_000, monthlyInstalment: 50_000, currentDpd: 0, maxDpd12m: 40, status: 'ACTIVE' },
    ],
    scenario: 'Payroll, card paid 40 days late earlier this year, no application yet (live pre-assessment: expect REFER)',
  },
];

/** Small deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(s: string): number {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const round1000 = (n: number) => Math.round(n / 1000) * 1000;

export const bankAccountNo = (p: Pick<Profile, 'customerId'>) => `00${p.customerId.slice(3)}01`;
export const walletAccountNo = (p: Pick<Profile, 'customerId'>) => `7${p.customerId.slice(3)}001`;
const inWallet = (p: Profile, back: number) => p.walletSalaryFrom !== undefined && back <= p.walletSalaryFrom;

/** The AYAPay wallet of a profile paid (partly) through AYAPay: salary credits and a matching transfer out. */
function buildWallet(p: Profile, now: Date): CbsAccount | null {
  if (p.walletSalaryFrom === undefined || !p.salary) return null;
  const months = p.historyMonths ?? 12;
  const transactions: CbsTransaction[] = [];
  const monthEndBalances: { month: string; balance: number }[] = [];
  for (let back = months - 1; back >= 0; back--) {
    const monthStart = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const day = (d: number) => {
      const dt = new Date(monthStart.getFullYear(), monthStart.getMonth(), d);
      return (dt > now ? now : dt).toISOString().slice(0, 10);
    };
    const paid = inWallet(p, back) && !(p.missingSalaryMonths ?? []).includes(back) && !(back === 0 && now.getDate() < 25);
    if (paid) {
      transactions.push({ date: day(25), amount: p.salary, direction: 'CR', category: 'SALARY', description: `AYAPAY SALARY ${p.payroll?.employerName ?? ''}`.trim() });
      transactions.push({ date: day(26), amount: p.salary, direction: 'DR', category: 'TRANSFER_OUT', description: 'WALLET TO BANK' });
    }
    monthEndBalances.push({ month: monthKey(monthStart), balance: 0 });
  }
  return { accountNo: walletAccountNo(p), type: 'WALLET', status: 'ACTIVE', openedAt: p.customerSince, currentBalance: 0, monthEndBalances, transactions };
}

export function buildAccount(p: Profile, now: Date): CbsAccount {
  const months = p.historyMonths ?? 12;
  const rand = rng(hash(p.nrc + monthKey(now)));
  const transactions: CbsTransaction[] = [];
  const monthEndBalances: { month: string; balance: number }[] = [];
  let balance = p.openingBalance;

  for (let back = months - 1; back >= 0; back--) {
    const monthStart = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const day = (d: number) => {
      const dt = new Date(monthStart.getFullYear(), monthStart.getMonth(), d);
      // Do not create transactions in the future.
      return (dt > now ? now : dt).toISOString().slice(0, 10);
    };
    let inflow = 0;

    if (p.salary && !(p.missingSalaryMonths ?? []).includes(back) && !(back === 0 && now.getDate() < 25)) {
      if (inWallet(p, back)) {
        // Paid into the AYAPay wallet and moved to the bank account: an inflow here, but not a salary credit.
        transactions.push({ date: day(26), amount: p.salary, direction: 'CR', category: 'TRANSFER_IN', description: 'FROM AYAPAY WALLET' });
      } else {
        transactions.push({ date: day(25), amount: p.salary, direction: 'CR', category: 'SALARY', description: `SALARY ${p.payroll?.employerName ?? ''}`.trim() });
      }
      inflow += p.salary;
    }
    if (p.otherInflow > 0) {
      const parts = 2 + Math.floor(rand() * 3);
      for (let i = 0; i < parts; i++) {
        const amt = round1000((p.otherInflow / parts) * (0.8 + rand() * 0.4));
        const cash = rand() < 0.4;
        transactions.push({
          date: day(1 + Math.floor(rand() * 27)), amount: amt, direction: 'CR',
          category: cash ? 'CASH_DEPOSIT' : 'TRANSFER_IN', description: cash ? 'CASH DEPOSIT' : 'MOBILE TRANSFER IN',
        });
        inflow += amt;
      }
    }
    balance += inflow;

    let toSpend = round1000(inflow * p.spendRatio * (0.9 + rand() * 0.2));
    for (const f of p.facilities.filter((f) => f.status === 'ACTIVE' && f.monthlyInstalment > 0)) {
      transactions.push({ date: day(5), amount: f.monthlyInstalment, direction: 'DR', category: 'LOAN_REPAYMENT', description: `REPAYMENT ${f.facilityId}` });
      balance -= f.monthlyInstalment;
      toSpend -= f.monthlyInstalment;
    }
    const cats: [TxnCat, string][] = [['CASH_WITHDRAWAL', 'ATM WITHDRAWAL'], ['TRANSFER_OUT', 'MOBILE TRANSFER OUT'], ['BILL', 'BILL PAYMENT']];
    while (toSpend > 20_000 && balance > 20_000) {
      const [category, description] = cats[Math.floor(rand() * cats.length)];
      const amt = Math.min(round1000(toSpend * (0.2 + rand() * 0.5)) || toSpend, balance);
      transactions.push({ date: day(1 + Math.floor(rand() * 27)), amount: amt, direction: 'DR', category, description });
      balance -= amt;
      toSpend -= amt;
    }
    monthEndBalances.push({ month: monthKey(monthStart), balance });
  }

  transactions.sort((a, b) => a.date.localeCompare(b.date));
  return {
    accountNo: bankAccountNo(p),
    type: 'SAVINGS',
    status: 'ACTIVE',
    openedAt: p.customerSince,
    currentBalance: balance,
    monthEndBalances,
    transactions,
  };
}
type TxnCat = CbsTransaction['category'];

export class MockCoreBankingAdapter implements CoreBankingAdapter {
  constructor(private readonly clock: () => Date = () => new Date()) {}

  async findCustomerByNrc(nrc: string): Promise<CbsCustomer | null> {
    return this.toCustomer(PROFILES.find((x) => x.nrc === nrc));
  }

  async findCustomerByPhone(phone: string): Promise<CbsCustomer | null> {
    return this.toCustomer(PROFILES.find((x) => x.phone === phone));
  }

  private toCustomer(p: (typeof PROFILES)[number] | undefined): CbsCustomer | null {
    if (!p) return null;
    const now = this.clock();
    return {
      customerId: p.customerId,
      fullName: p.fullName,
      nrc: p.nrc,
      dateOfBirth: p.dateOfBirth,
      phone: p.phone,
      customerSince: p.customerSince,
      payroll: p.payroll,
      accounts: [buildAccount(p, now), buildWallet(p, now)].filter((a): a is CbsAccount => a !== null),
      facilities: p.facilities.map((f) => ({ ...f })),
    };
  }

  async findAccount(accountNo: string): Promise<CbsAccountLookup | null> {
    const no = accountNo.trim();
    for (const p of PROFILES) {
      const type = no === bankAccountNo(p) ? 'SAVINGS' : no === walletAccountNo(p) && p.walletSalaryFrom !== undefined ? 'WALLET' : null;
      if (type) return { accountNo: no, type, status: 'ACTIVE', customerId: p.customerId, holderName: p.fullName, holderNrc: p.nrc };
    }
    return null;
  }

  /** For the demo screen: list of dummy customers and what each is meant to show. */
  listScenarios() {
    return PROFILES.map((p) => ({
      nrc: p.nrc,
      fullName: p.fullName,
      customerId: p.customerId,
      payrollAccountNo: p.walletSalaryFrom !== undefined && p.walletSalaryFrom >= 12 ? walletAccountNo(p) : bankAccountNo(p),
      scenario: p.scenario,
    }));
  }
}

export const coreBanking = new MockCoreBankingAdapter();
