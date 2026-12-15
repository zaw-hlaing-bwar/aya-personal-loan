/** Pre-assessment: an indicative check before a formal application, over HTTP against a real MongoDB. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { Application } from '../src/models/Application.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { accountForNrc, as, daysAgo, setupDb } from './helpers.js';

beforeAll(setupDb);
afterAll(() => mongoose.disconnect());

/** A government employee five years in the job, paid 700,000 into `accountNo`, asking for 24 months. */
const customer = (nrc: string, accountNo: string, extra: object = {}) => ({
  fullName: 'Daw Aye Aye Mon', nrc, dateOfBirth: '1986-04-12', phone: '09420000001', residenceYears: 6,
  employment: { employmentType: 'GOVERNMENT', joinDate: daysAgo(5 * 365) },
  payrollAccountNo: accountNo, mobileRegisteredOwnName: true,
  declaredMonthlyIncome: 700_000, declaredMonthlyObligations: 0,
  ...extra,
});
const mock = (nrc: string, extra: object = {}) => customer(nrc, accountForNrc(nrc), extra);
const run = (user: string, applicant: object, consent: unknown = true) =>
  as(user).post('/api/pre-assessments', { consent, applicant, tenorMonths: 24 });
const codes = (r: { body: { reasons: { code: string }[] } }) => r.body.reasons.map((x) => x.code);

describe('pre-assessment', () => {
  let payrollId: string;

  it('gives a clean payroll customer an indicative range without creating an application', async () => {
    const r = await run('officer1', mock('12/BAHANA(N)100001'));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.number).toMatch(/^PA-\d{4}-\d{6}$/);
    expect(r.body.outcome, JSON.stringify(r.body.reasons)).toBe('ELIGIBLE');
    expect(r.body.assessment.segment).toBe('PAYROLL');
    expect(r.body.indicativeRange.min).toBe(500_000);
    expect(r.body.indicativeRange.max).toBeGreaterThanOrEqual(500_000);
    expect(r.body.indicativeRange.max).toBe(r.body.assessment.limit.eligibleAmount);
    expect(r.body.limitedBy).toBeTruthy();
    expect(r.body.consent.given).toBe(true);
    payrollId = r.body._id;

    // Documents and guarantors come with the formal application: their rules are listed, not run.
    expect(r.body.deferredChecks).toHaveLength(3);
    expect(r.body.deferredChecks.join(' ')).toMatch(/HR confirmation letter.*required documents.*guarantor/);
    const ran = r.body.assessment.ruleResults.map((x: { code: string }) => x.code);
    expect(ran).toContain('E10');
    expect(ran).not.toContain('E11');
    expect(ran).not.toContain('E12');
    expect(ran).not.toContain('GUARANTOR_ELIGIBLE');

    expect(await Application.countDocuments()).toBe(0);
    expect(await AuditLog.countDocuments({ action: 'PRE_ASSESSMENT_RUN', entityId: payrollId })).toBe(1);
  });

  it('says not eligible, with the customer message, for a customer who is overdue at the bank', async () => {
    const r = await run('officer1', mock('12/THAKATA(N)100005'));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.outcome).toBe('NOT_ELIGIBLE');
    expect(r.body.indicativeRange).toBeUndefined();
    expect(codes(r)).toContain('R10');
    const r10 = r.body.reasons.find((x: { code: string }) => x.code === 'R10');
    expect(r10.message).toMatch(/overdue/);
    expect(r10.messageMy).toBeTruthy();
  });

  it('says not eligible for someone whose salary is not paid through AYA', async () => {
    const r = await run('officer1', customer('12/BAHANA(N)555001', '00000999901'));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.outcome).toBe('NOT_ELIGIBLE');
    expect(codes(r)).toEqual(expect.arrayContaining(['R02', 'R04', 'R05']));
  });

  it('refers a payroll customer with a late payment in the last year', async () => {
    const r = await run('officer1', mock('9/MAHTANA(N)100012', { declaredMonthlyIncome: 800_000 }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.outcome, JSON.stringify(r.body.reasons)).toBe('REFER');
    expect(codes(r)).toContain('PAST_DPD_30');
    expect(r.body.indicativeRange.max).toBeGreaterThan(0);
  });

  it('needs the customer consent and a branch officer', async () => {
    const noConsent = await run('officer1', mock('12/KAMAYA(N)100002'), false);
    expect(noConsent.status).toBe(400);
    expect(JSON.stringify(noConsent.body)).toMatch(/consent/);
    expect((await run('bm1', mock('12/KAMAYA(N)100002'))).status).toBe(403);
  });

  it('lists results without the engine detail, and shows one in full', async () => {
    const list = await as('bm1').get('/api/pre-assessments');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(4);
    expect(list.body[0].assessment).toBeUndefined();
    const one = await as('officer2').get(`/api/pre-assessments/${payrollId}`);
    expect(one.body.assessment.score.grade).toBeTruthy();
  });

  it('links the formal application that follows, once, and only for the same customer', async () => {
    const application = (nrc: string) => ({
      applicant: mock(nrc), requestedLimit: 3_000_000, tenorMonths: 24, preAssessmentId: payrollId,
    });
    expect((await as('officer1').post('/api/applications', application('12/BAHANA(N)555003'))).status).toBe(400);

    const created = await as('officer1').post('/api/applications', application('12/BAHANA(N)100001'));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.timeline[0].comment).toMatch(/^From pre-assessment PA-/);
    const pre = await as('officer1').get(`/api/pre-assessments/${payrollId}`);
    expect(pre.body.applicationId).toBe(created.body._id);

    // The customer now has an open application: a new pre-assessment says so instead of giving a range.
    const again = await run('officer1', mock('12/BAHANA(N)100001'));
    expect(again.body.outcome).toBe('NOT_ELIGIBLE');
    expect(again.body.reasons[0].code).toBe('EXISTING_BUSINESS');
    expect(again.body.assessment).toBeUndefined();
  });
});
