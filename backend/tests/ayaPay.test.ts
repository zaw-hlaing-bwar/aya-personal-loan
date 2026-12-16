import { describe, expect, it } from 'vitest';
import { categorize, kycOf, monthEndBalances, nrcOf, splitNrc, toCbsTransaction, yangonDay } from '../src/modules/corebanking/ayaPayCoreBanking.js';
import { NRC_REGEX } from '../src/common/validate.js';

describe('AYAPay adapter mapping', () => {
  it('builds the NRC from the AYAPay parts', () => {
    expect(nrcOf({ nric: { code: '12', name: 'Ba Ha Na', type: 'N', number: '100001' } })).toBe('12/BAHANA(N)100001');
    expect(nrcOf({ nric: { code: 9, name: 'MA HTA NA', type: 'N', number: '100003' } })).toBe('9/MAHTANA(N)100003');
    // Both religious card types become T, the one code this system knows.
    expect(nrcOf({ nric: { code: '7', name: 'PA KHA NA', type: 'THI', number: '555555' } })).toMatch(NRC_REGEX);
    expect(nrcOf({ nric: '12/bahana(n)100001' })).toBe('12/BAHANA(N)100001');
    expect(nrcOf({ nric: null })).toBeNull();
    expect(nrcOf({ nric: '' })).toBeNull();
  });

  it('splits an NRC for the lookup', () => {
    expect(splitNrc('12/BAHANA(N)100001')).toEqual({ code: '12', name: 'BAHANA', type: 'N', number: '100001' });
    expect(splitNrc('passport AB123')).toBeNull();
  });

  it('counts only payroll and pension disbursements as salary', () => {
    expect(categorize('(Corporate Payroll) Transfer To Wallet', 'CR')).toBe('SALARY');
    expect(categorize('(Corporate) Pension Disbursement', 'CR')).toBe('SALARY');
    expect(categorize('Corporate Subscriber Transfer To Wallet', 'CR')).toBe('TRANSFER_IN');
    expect(categorize('Agent Cash-in To Subscriber', 'CR')).toBe('CASH_DEPOSIT');
    expect(categorize('System Loan Auto Repayment', 'DR')).toBe('LOAN_REPAYMENT');
    expect(categorize('Subscriber cash-out at ATM', 'DR')).toBe('CASH_WITHDRAWAL');
    expect(categorize('Subscriber Pay Merchant', 'DR')).toBe('BILL');
    expect(categorize('Subscriber Transfer To Wallet', 'DR')).toBe('TRANSFER_OUT');
  });

  it('takes the customer side of a transaction, in Myanmar time', () => {
    // 18:30 UTC on 31 May is 01:00 on 1 June in Yangon.
    const t = { name: '(Corporate Payroll) Transfer To Wallet', amount: 500000, amountDetail: { senderAmount: 500500, receiverAmount: 500000 }, createdAt: new Date('2026-05-31T18:30:00Z'), sender: { id: 'emp' }, receiver: { id: 'cust' } };
    expect(toCbsTransaction(t, 'cust')).toEqual({ date: '2026-06-01', amount: 500000, direction: 'CR', category: 'SALARY', description: t.name });
    expect(toCbsTransaction(t, 'emp')).toMatchObject({ direction: 'DR', amount: 500500 });
    expect(toCbsTransaction(t, 'someone-else')).toBeNull();
    expect(toCbsTransaction({ ...t, sender: { id: 'cust' } }, 'cust')).toBeNull();
    expect(toCbsTransaction({ ...t, createdAt: '2026-05-31' }, 'cust')).toBeNull();
    expect(toCbsTransaction({ ...t, amountDetail: { receiverAmount: null } }, 'cust')).toMatchObject({ amount: 500000 });
    expect(yangonDay(new Date('2026-05-31T17:29:00Z'))).toBe('2026-05-31');
  });

  it('works month-end balances back from the current balance', () => {
    const tx = (date: string, amount: number, direction: 'CR' | 'DR') => ({ date, amount, direction, category: 'TRANSFER_IN' as const, description: '' });
    const balances = monthEndBalances(
      1000,
      [tx('2026-10-05', 300, 'CR'), tx('2026-11-10', 200, 'DR'), tx('2026-12-02', 400, 'CR')],
      ['2026-09', '2026-10', '2026-11', '2026-12'],
    );
    // Today 1000; before December's +400 → 600; before November's −200 → 800; before October's +300 → 500.
    expect(balances).toEqual([
      { month: '2026-09', balance: 500 },
      { month: '2026-10', balance: 800 },
      { month: '2026-11', balance: 600 },
    ]);
  });
});

describe('AYAPay KYC details for the form', () => {
  it('maps gender, email and address, and leaves blanks out', () => {
    expect(kycOf({ gender: 'Female', email: ' a@b.mm ', address: 'No. 1, Main St', township: { code: 'MMR013D001', name: 'Kamayut' }, province: { code: 'MMR013', name: 'Yangon' } }))
      .toEqual({ gender: 'F', email: 'a@b.mm', address: { line: 'No. 1, Main St', township: 'Kamayut', region: 'Yangon' } });
    expect(kycOf({ gender: 'Male', email: '', address: '', township: null, province: 'Kachin' }))
      .toEqual({ gender: 'M', email: undefined, address: { line: '', township: '', region: 'Kachin' } });
    expect(kycOf({ gender: '', email: '', address: '' })).toEqual({ gender: undefined, email: undefined, address: undefined });
  });
});
