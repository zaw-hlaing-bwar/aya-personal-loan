export type TxnCategory = 'SALARY' | 'TRANSFER_IN' | 'CASH_DEPOSIT' | 'TRANSFER_OUT' | 'CASH_WITHDRAWAL' | 'BILL' | 'LOAN_REPAYMENT';

export interface CbsTransaction {
  date: string; // ISO date
  amount: number;
  direction: 'CR' | 'DR';
  category: TxnCategory;
  description: string;
}

export interface CbsAccount {
  accountNo: string;
  /** WALLET = AYAPay wallet; salary credited there counts as AYAPay payroll. */
  type: 'SAVINGS' | 'CURRENT' | 'WALLET';
  status: 'ACTIVE' | 'DORMANT' | 'CLOSED';
  openedAt: string;
  currentBalance: number;
  /** Month-end balance per calendar month, oldest first. Format YYYY-MM. */
  monthEndBalances: { month: string; balance: number }[];
  transactions: CbsTransaction[];
}

export interface CbsFacility {
  facilityId: string;
  type: 'LOAN' | 'CARD' | 'OVERDRAFT';
  limit: number;
  outstanding: number;
  monthlyInstalment: number;
  currentDpd: number;
  maxDpd12m: number;
  status: 'ACTIVE' | 'CLOSED' | 'WRITTEN_OFF';
}

export interface CbsCustomer {
  customerId: string;
  fullName: string;
  nrc: string;
  dateOfBirth: string;
  phone: string;
  /** KYC details the source holds (AYAPay does; the mock does not). Used to prefill the form. */
  gender?: 'M' | 'F';
  email?: string;
  address?: { line: string; township: string; region: string };
  customerSince: string;
  /** Set when salary is paid into this bank by an employer under a payroll agreement. */
  payroll?: { employerCode: string; employerName: string };
  accounts: CbsAccount[];
  facilities: CbsFacility[];
}

export interface CbsAccountLookup {
  accountNo: string;
  type: CbsAccount['type'];
  status: CbsAccount['status'];
  customerId: string;
  holderName: string;
  holderNrc: string;
}

export interface CoreBankingAdapter {
  /**
   * False when this source holds no loan book (AYAPay): loan checks then cannot be made from
   * data and are left for staff to confirm. Absent = loan data is available.
   */
  readonly hasLoanData?: boolean;
  findCustomerByNrc(nrc: string): Promise<CbsCustomer | null>;
  /** Looks up a customer by mobile number in 09… form (the officer's look-up on the application form). */
  findCustomerByPhone(phone: string): Promise<CbsCustomer | null>;
  /** Looks up an account by number (E05: payroll account exists and is active; E02: holder NRC). */
  findAccount(accountNo: string): Promise<CbsAccountLookup | null>;
}
