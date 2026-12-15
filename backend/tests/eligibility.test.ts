/**
 * AYAPay eligibility (E01–E14): the test cases of the "Day 2 preparation V0.1" sheet,
 * the generated 500-profile test data, the workbook reader and the batch API.
 * All data here is synthetic.
 */
import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultProductParams } from '../src/modules/config/defaultProductConfig.js';
import { productParamsSchema } from '../src/modules/config/productConfig.schema.js';
import { evaluateProfiles, summarise } from '../src/modules/eligibility/eligibility.service.js';
import { generateProfiles, PROFILE_MIX } from '../src/modules/eligibility/generator.js';
import type { EligibilityProfile } from '../src/modules/eligibility/profile.js';
import { qualityReport } from '../src/modules/eligibility/quality.js';
import { readProfiles, writeProfiles } from '../src/modules/eligibility/workbook.js';
import { app, as, bearer, setupDb } from './helpers.js';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const P = productParamsSchema.parse(defaultProductParams);
const profiles = generateProfiles(P);
const rows = evaluateProfiles(profiles, P);
const byCase = new Map(rows.filter((r) => r.profile.testCase).map((r) => [r.profile.testCase!, r]));

/** Expected outcome of each test case, as written in the sheet's "Test cases" tab. */
const SHEET: Record<string, { eligible: boolean; codes: string[]; reduced?: boolean }> = {
  TC01: { eligible: true, codes: [] },
  TC02: { eligible: true, codes: [] },
  TC03: { eligible: false, codes: ['R04'] },
  TC04: { eligible: false, codes: ['R04'] },
  TC05: { eligible: false, codes: ['R04'] },
  TC06: { eligible: true, codes: [] },
  TC07: { eligible: true, codes: [] },
  TC08: { eligible: false, codes: ['R01'] },
  TC09: { eligible: false, codes: ['R01'] },
  TC10: { eligible: false, codes: ['R02'] },
  TC11: { eligible: false, codes: ['R03'] },
  TC12: { eligible: false, codes: ['R05'] },
  TC13: { eligible: false, codes: ['R06'] },
  TC14: { eligible: false, codes: ['R07'] },
  TC15: { eligible: false, codes: ['R08'] },
  TC16: { eligible: false, codes: ['R09'] },
  TC17: { eligible: false, codes: ['R10'] },
  TC18: { eligible: false, codes: ['R11'] },
  TC19: { eligible: false, codes: ['R12'] },
  TC20: { eligible: false, codes: ['R13'] },
  TC21: { eligible: true, codes: [], reduced: true },
  TC22: { eligible: false, codes: ['R01', 'R04'] },
};

describe('sheet test cases TC01–TC22', () => {
  it('generates every test case once', () => {
    expect([...byCase.keys()].sort()).toEqual(Object.keys(SHEET));
  });

  for (const [tc, want] of Object.entries(SHEET)) {
    it(`${tc}: ${want.eligible ? 'eligible' : `not eligible ${want.codes.join(', ')}`}${want.reduced ? ', reduced offer' : ''}`, () => {
      const r = byCase.get(tc)!.result;
      expect(r.eligible, `${tc} ${byCase.get(tc)!.profile.note}: ${r.failedRules.join(', ')}`).toBe(want.eligible);
      expect(r.rejectCodes).toEqual(want.codes);
      expect(r.reducedOffer).toBe(want.reduced ?? false);
    });
  }

  it('TC01: E14 amount is 5 x salary, below affordability and the cap', () => {
    // 850,000 a month, 24 months: 5 x 850,000 = 4,250,000 → 4,200,000 (rounded down).
    // Affordability: 40% x 850,000 less existing instalments, at the 36% ceiling rate, is higher.
    const { profile, result, run } = byCase.get('TC01')!;
    expect(profile.declaredMonthlySalary).toBe(850_000);
    expect(profile.loanTenorMonths).toBe(24);
    expect(result.bindingConstraint).toBe('SALARY_MULTIPLE');
    expect(result.eligibleAmount).toBe(4_200_000);
    expect(result.offeredAmount).toBe(3_000_000);
    const afford = run.amount.constraints.find((c) => c.code === 'AFFORDABILITY')!;
    expect(afford.amount!).toBeGreaterThan(4_250_000);
  });

  it('TC21: the bank offers the eligible amount, with the amount in both messages', () => {
    const { profile, result } = byCase.get('TC21')!;
    expect(profile.requestedAmount).toBe(10_000_000);
    expect(result.eligibleAmount).toBe(4_200_000);
    expect(result.offeredAmount).toBe(4_200_000);
    expect(result.messageEn).toContain('4,200,000');
    expect(result.messageMy).toContain('၄,၂၀၀,၀၀၀');
  });

  it('TC20: the watchlist reason is not disclosed to the customer', () => {
    const { result } = byCase.get('TC20')!;
    expect(result.failedRules).toEqual(['E13']);
    expect(result.messages[0].en.toLowerCase()).not.toContain('watchlist');
  });

  it('TC22: returns every failure in rule order with messages in both languages', () => {
    const { result } = byCase.get('TC22')!;
    expect(result.failedRules).toEqual(['E01', 'E04']);
    expect(result.messages.map((m) => m.rejectCode)).toEqual(['R01', 'R04']);
    expect(result.messages.every((m) => m.en.length > 0 && m.my.length > 0)).toBe(true);
  });
});

describe('generated test data (500 profiles)', () => {
  const s = summarise(rows);

  it('follows the planned mix and every profile shows what it was built to show', () => {
    expect(s.rows).toBe(500);
    for (const m of PROFILE_MIX) expect(profiles.filter((p) => p.group === m.group)).toHaveLength(m.planned);
    expect(s.expectation).toEqual({ checked: 500, matched: 500, mismatched: 0 });
  });

  it('is deterministic for a seed and different for another', () => {
    expect(generateProfiles(P).map((p) => p.nrcNo)).toEqual(profiles.map((p) => p.nrcNo));
    expect(generateProfiles(P, 7).map((p) => p.nrcNo)).not.toEqual(profiles.map((p) => p.nrcNo));
  });

  it('uses synthetic NRC numbers only (9xxxxx; 5 digits only where E02 tests the format)', () => {
    expect(profiles.every((p) => /\(N\)9\d{5}$/.test(p.nrcNo) || (/\(N\)9\d{4}$/.test(p.nrcNo) && p.expectedRejectCodes?.includes('R02')))).toBe(true);
  });

  it('has a clean data-quality report and covers every rule', () => {
    const q = qualityReport(profiles, rows.map((r) => r.run), P);
    expect(q.issues.filter((i) => i.severity === 'ERROR')).toEqual([]);
    for (const c of q.coverage) expect(c.failingAlone, c.rule).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- workbook reader

/** A workbook laid out like the shared "Test data" tab: title row, merged headers, packed cells, template rows. */
async function templateWorkbook(rowsData: EligibilityProfile[], extra: (string | number)[][] = []) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Test data');
  ws.addRow(['AYAPay personal loan: synthetic test data']);
  ws.addRow([
    'customer_id', 'application_date', 'payroll_account_no', 'account_holder_name', 'nrc_no', 'account_holder_nrc',
    'mobile_no', 'mobile_registered_own_name', 'date_of_birth', 'payroll_source', 'payroll_credits_6m',
    'payroll_consecutive_months', 'aya_payroll_flag', 'declared_monthly_salary', 'employment_type',
    'current_job_join_date', 'previous_job_start', 'previous_job_end', 'contract_end_date',
    'company_name, occupation_type', '', 'loan_tenor_months', 'requested_amount',
    'existing_aya_loan, overdue_days, active_personal_loans', 'existing_monthly_instalments', 'hr_letter_date',
    'documents_submitted', 'watchlist_flag',
  ]);
  ws.addRow(['Text', 'Date', 'Text', 'Text', 'Text']);
  ws.addRow(['Unique synthetic ID', 'YYYY-MM-DD', '11 digits', 'Synthetic name', 'Synthetic NRC']);
  for (const p of rowsData) {
    ws.addRow([
      p.customerId, p.applicationDate, p.payrollAccountNo, p.accountHolderName, p.nrcNo, p.accountHolderNrc,
      p.mobileNo, p.mobileRegisteredOwnName ? 'TRUE' : 'FALSE', p.dateOfBirth, p.payrollSource, p.payrollCredits6m.join(', '),
      p.payrollConsecutiveMonths ?? '', p.ayaPayrollFlag ?? '', p.declaredMonthlySalary ?? '', p.employmentType,
      p.currentJobJoinDate ?? '', p.previousJobStart ?? '', p.previousJobEnd ?? '', p.contractEndDate ?? '',
      p.companyName, p.occupationType, p.loanTenorMonths ?? '', p.requestedAmount ?? '',
      `${p.existingAyaLoan ? 'Yes' : 'No'}, ${p.overdueDays ?? 0}, ${p.activePersonalLoans ?? 0}`,
      p.existingMonthlyInstalments ?? 0, p.hrLetterDate ?? '', p.documentsSubmitted.join(', '), p.watchlistFlag ? 'TRUE' : 'FALSE',
    ]);
  }
  for (const r of extra) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('workbook reader', () => {
  it('reads the shared template layout: skips template rows, splits packed cells, reports the structure', async () => {
    const tc01 = byCase.get('TC01')!.profile;
    const tc17 = byCase.get('TC17')!.profile;
    const read = await readProfiles(await templateWorkbook([tc01, tc17]));
    expect(read.profiles.map((p) => p.customerId)).toEqual([tc01.customerId, tc17.customerId]);
    expect(read.rowNumbers).toEqual([5, 6]);
    expect(read.profiles[0]).toMatchObject({ companyName: tc01.companyName, occupationType: tc01.occupationType });
    expect(read.profiles[1]).toMatchObject({ existingAyaLoan: true, overdueDays: tc17.overdueDays });
    expect(read.structure.map((s) => s.code)).toEqual(expect.arrayContaining(['MERGED_HEADER', 'MERGED_COLUMN', 'NO_SOURCE_PER_MONTH']));

    const [a, b] = evaluateProfiles(read.profiles, P);
    expect(a.result).toMatchObject({ eligible: true, eligibleAmount: 4_200_000 });
    expect(b.result.rejectCodes).toEqual(['R10']);
  });

  it('records cells it cannot read instead of guessing', async () => {
    const tc01 = byCase.get('TC01')!.profile;
    const bad = { ...tc01, customerId: 'BAD-1', dateOfBirth: 'someday' };
    const read = await readProfiles(await templateWorkbook([bad]));
    // Keyed by profile index; the sheet row is in rowNumbers.
    expect(read.rowNumbers[0]).toBe(5);
    expect(read.cellProblems.get(0)).toContainEqual({ field: 'date_of_birth', message: '"someday" is not a date' });
    expect(read.profiles[0].dateOfBirth).toBeNull();
  });

  it('round-trips the generated file', async () => {
    const read = await readProfiles(await writeProfiles(profiles));
    expect(read.profiles).toHaveLength(500);
    const again = summarise(evaluateProfiles(read.profiles, P));
    expect(again.expectation).toEqual({ checked: 500, matched: 500, mismatched: 0 });
  });

  it('refuses a workbook without a customer_id column', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('x').addRow(['name', 'amount']);
    await expect(readProfiles(Buffer.from(await wb.xlsx.writeBuffer()))).rejects.toThrow('customer_id');
  });
});

// ---------------------------------------------------------------- API

describe('eligibility API', () => {
  beforeAll(setupDb);
  afterAll(() => mongoose.disconnect());

  it('checks one profile for any signed-in user and returns codes and messages', async () => {
    const { group: _g, testCase: _t, expectedResult: _e, expectedRejectCodes: _c, expectedReducedOffer: _r, note: _n, ...tc22 } =
      byCase.get('TC22')!.profile;
    const r = await as('officer1').post('/api/eligibility/check', tc22);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ eligible: false, rejectCodes: ['R01', 'R04'], failedRules: ['E01', 'E04'] });
    expect(r.body.messages[0].my.length).toBeGreaterThan(0);
    expect((await request(app).post('/api/eligibility/check').send(tc22)).status).toBe(401);
  });

  let batchId: string;
  it('generates a batch; officers cannot see batches', async () => {
    expect((await as('officer1').post('/api/eligibility/batches/generate')).status).toBe(403);
    const r = await as('risk1').post('/api/eligibility/batches/generate');
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    batchId = r.body._id;
    expect(r.body.summary).toMatchObject({ rows: 500, expectation: { mismatched: 0 } });
    expect((await as('officer1').get('/api/eligibility/batches')).status).toBe(403);
  });

  it('filters results', async () => {
    const tc = await as('analyst1').get(`/api/eligibility/batches/${batchId}/results?outcome=test_cases&pageSize=50`);
    expect(tc.body.total).toBe(22);
    const r04 = await as('analyst1').get(`/api/eligibility/batches/${batchId}/results?code=R04`);
    expect(r04.body.total).toBeGreaterThanOrEqual(60);
    expect(r04.body.items.every((i: { result: { rejectCodes: string[] } }) => i.result.rejectCodes.includes('R04'))).toBe(true);
    expect((await as('analyst1').get(`/api/eligibility/batches/${batchId}/results?code=bad;code`)).status).toBe(400);
  });

  it('imports the generated workbook and exports the results', async () => {
    const file = await as('risk1').get('/api/eligibility/generated.xlsx').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(file.status).toBe(200);
    const res = await request(app)
      .post('/api/eligibility/batches/import')
      .set('Authorization', bearer('risk1'))
      .attach('file', file.body as Buffer, { filename: 'generated.xlsx', contentType: XLSX });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ source: 'IMPORT', summary: { rows: 500, expectation: { matched: 500 } } });

    const exp = await as('risk1').get(`/api/eligibility/batches/${res.body._id}/export`);
    expect(exp.status).toBe(200);
    expect(exp.headers['content-type']).toContain('spreadsheetml');
  });

  it('refuses files that are not xlsx', async () => {
    const r = await as('risk1').upload('/api/eligibility/batches/import', {});
    expect(r.status).toBe(400);
  });
});
