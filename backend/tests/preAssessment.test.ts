/** Pre-assessment: an indicative check before a formal application, over HTTP against a real MongoDB. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { Application } from '../src/models/Application.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { as, employerId, setupDb } from './helpers.js';

beforeAll(setupDb);
afterAll(() => mongoose.disconnect());

const customer = (nrc: string, extra: object = {}) => ({
  fullName: 'Daw Aye Aye Mon', nrc, dateOfBirth: '1986-04-12', phone: '09420000001', residenceYears: 6, dependents: 1,
  employment: { employmentType: 'GOVERNMENT', employmentMonths: 84 },
  declaredMonthlyIncome: 700_000, declaredMonthlyObligations: 0,
  ...extra,
});
const run = (user: string, applicant: object, consent: unknown = true) => as(user).post('/api/pre-assessments', { consent, applicant });

describe('pre-assessment', () => {
  let payrollId: string;

  it('gives a clean payroll customer an indicative range without creating an application', async () => {
    const employment = { employerId: await employerId('GOV-MOE'), employmentType: 'GOVERNMENT', employmentMonths: 84 };
    const r = await run('officer1', customer('12/BAHANA(N)100001', { employment }));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.number).toMatch(/^PA-\d{4}-\d{6}$/);
    expect(r.body.outcome).toBe('ELIGIBLE');
    expect(r.body.assessment.segment).toBe('PAYROLL');
    expect(r.body.indicativeRange.min).toBe(500_000);
    expect(r.body.indicativeRange.max).toBeGreaterThanOrEqual(500_000);
    expect(r.body.indicativeRange.max).toBe(r.body.assessment.limit.finalLimit);
    expect(r.body.limitedBy).toBeTruthy();
    expect(r.body.consent.given).toBe(true);
    expect(r.body.assumptions.join(' ')).toMatch(/guarantor/);
    payrollId = r.body._id;

    expect(await Application.countDocuments()).toBe(0);
    expect(await AuditLog.countDocuments({ action: 'PRE_ASSESSMENT_RUN', entityId: payrollId })).toBe(1);
  });

  it('says not eligible, with the reason, for a customer who is overdue at the bank', async () => {
    const r = await run('officer1', customer('12/THAKATA(N)100005'));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.outcome).toBe('NOT_ELIGIBLE');
    expect(r.body.indicativeRange).toBeUndefined();
    expect(r.body.reasons.map((x: { code: string }) => x.code)).toContain('NO_CURRENT_DPD');
  });

  it('refers a new-to-bank customer, whose income cannot be confirmed yet', async () => {
    const r = await run('officer1', customer('12/BAHANA(N)555001'));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.assessment.segment).toBe('NTB');
    expect(r.body.outcome).toBe('REFER');
    expect(r.body.reasons.map((x: { code: string }) => x.code)).toContain('NTB_INCOME_DOCUMENTED');
    expect(r.body.indicativeRange.max).toBeGreaterThan(0);
  });

  it('needs the customer consent and a branch officer', async () => {
    const noConsent = await run('officer1', customer('12/BAHANA(N)555002'), false);
    expect(noConsent.status).toBe(400);
    expect(JSON.stringify(noConsent.body)).toMatch(/consent/);
    expect((await run('bm1', customer('12/BAHANA(N)555002'))).status).toBe(403);
  });

  it('lists results without the engine detail, and shows one in full', async () => {
    const list = await as('bm1').get('/api/pre-assessments');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(3);
    expect(list.body[0].assessment).toBeUndefined();
    const one = await as('officer2').get(`/api/pre-assessments/${payrollId}`);
    expect(one.body.assessment.score.grade).toBeTruthy();
  });

  it('links the formal application that follows, once, and only for the same customer', async () => {
    const application = (nrc: string) => ({
      applicant: customer(nrc), requestedLimit: 5_000_000, preAssessmentId: payrollId,
    });
    expect((await as('officer1').post('/api/applications', application('12/BAHANA(N)555003'))).status).toBe(400);

    const created = await as('officer1').post('/api/applications', application('12/BAHANA(N)100001'));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.timeline[0].comment).toMatch(/^From pre-assessment PA-/);
    const pre = await as('officer1').get(`/api/pre-assessments/${payrollId}`);
    expect(pre.body.applicationId).toBe(created.body._id);

    // The customer now has an open application: a new pre-assessment says so instead of giving a range.
    const again = await run('officer1', customer('12/BAHANA(N)100001'));
    expect(again.body.outcome).toBe('NOT_ELIGIBLE');
    expect(again.body.reasons[0].code).toBe('EXISTING_BUSINESS');
    expect(again.body.assessment).toBeUndefined();
  });
});
