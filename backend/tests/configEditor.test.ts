import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { as, createActiveLimit, setupDb } from './helpers.js';
import { Application } from '../src/models/Application.js';

beforeAll(setupDb);
afterAll(() => mongoose.disconnect());

describe('settings form support', () => {
  it('lists the data fields rules can use', async () => {
    const r = await as('risk1').get('/api/config/facts');
    expect(r.status).toBe(200);
    expect(r.body.find((f: { key: string }) => f.key === 'cbs.currentDpd')).toMatchObject({ kind: 'number', unit: 'days', scope: 'application' });
  });

  it('checks a draft without saving it, for risk administrators only', async () => {
    const { params } = (await as('risk1').get('/api/config/product/active')).body;
    params.rules[0].fact = 'nope';
    params.limits.segmentCaps.NTB = 99_000_000;
    const r = await as('risk1').post('/api/config/product/check', params);
    expect(r.status).toBe(200);
    expect(r.body.valid).toBe(false);
    expect(r.body.errors).toEqual([{ path: 'rules.0.fact', message: 'Unknown data field "nope"' }]);
    expect(r.body.warnings.map((w: { path: string }) => w.path)).toContain('limits.segmentCaps.NTB');
    expect((await as('officer1').post('/api/config/product/check', params)).status).toBe(403);
    expect((await as('risk1').get('/api/change-requests?status=PENDING')).body).toHaveLength(0);
  });

  it('refuses a change request that fails the checks, and keeps warnings on one that passes', async () => {
    const { params } = (await as('risk1').get('/api/config/product/active')).body;
    Object.assign(params.review.rules[0], { fact: 'review.gradeDrop', operator: 'lte', value: 1 });
    params.rules[0].fact = 'review.gradeDrop'; // review-only field in a policy rule
    const bad = await as('risk1').post('/api/change-requests', { entityType: 'PRODUCT_CONFIG', action: 'UPDATE', payload: params });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details).toEqual([{ path: 'rules.0.fact', message: expect.stringContaining('only available in periodic reviews') }]);

    params.rules[0].fact = 'applicant.age';
    params.pricing.annualRatePctByGrade.E = 18;
    const ok = await as('risk1').post('/api/change-requests', { entityType: 'PRODUCT_CONFIG', action: 'UPDATE', payload: params, comment: 'test' });
    expect(ok.status).toBe(201);
    const cr = (await as('risk2').get(`/api/change-requests/${ok.body._id}`)).body;
    // The default rule set keeps E01_MATURITY switched off until the policy is confirmed.
    expect(cr.warnings).toEqual([
      { path: 'pricing.annualRatePctByGrade.E', message: expect.stringContaining('above the ceiling') },
      { path: 'rules', message: '1 policy rule(s) are switched off' },
    ]);
  });
});

describe('impact preview', () => {
  let applicationId: string;
  beforeAll(async () => {
    ({ applicationId } = await createActiveLimit({ name: 'Daw Impact', nrc: '12/BAHANA(N)100001', dob: '1986-04-12', employerCode: 'GOV-MOE', guarantorNrc: '12/BAHANA(N)300001' }));
  });

  const active = async () => (await as('risk1').get('/api/config/product/active')).body.params;

  it('replays stored assessments exactly when nothing changes', async () => {
    const r = await as('risk1').post('/api/config/product/impact', { params: await active() });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ population: 1, skipped: 0, changed: 0, limitUp: 0, limitDown: 0 });
    const stored = (await Application.findById(applicationId).lean())!.assessment as { limit: { finalLimit: number } };
    expect(r.body.totalLimit).toEqual({ before: stored.limit.finalLimit, after: stored.limit.finalLimit });
  });

  it('shows lower limits and changed decisions under stricter settings, without saving anything', async () => {
    const p = await active();
    p.eligibility.salaryMultiple = 2; // E14: 2 x salary instead of 5 x
    let r = await as('risk1').post('/api/config/product/impact', { params: p });
    expect(r.body.changed).toBe(1);
    expect(r.body.limitDown).toBe(1);
    expect(r.body.rows[0]).toMatchObject({ applicationId, changes: expect.arrayContaining(['LIMIT']) });
    expect(r.body.rows[0].after.limit).toBeLessThan(r.body.rows[0].before.limit);

    p.guarantor.minMonthlyIncome = 5_000_000; // the guarantor (900,000) is no longer eligible
    r = await as('head1').post('/api/config/product/impact', { params: p, days: 30 });
    expect(r.status).toBe(200);
    expect(r.body.rows[0].after.recommendation).toBe('DECLINE');
    expect(r.body.rows[0].after.failedRules).toContain('GUARANTOR_ELIGIBLE');
    expect(r.body.decisions).toContainEqual({ from: 'APPROVE', to: 'DECLINE', count: 1 });

    expect((await Application.findById(applicationId).lean())!.status).toBe('LIMIT_ACTIVE');
    expect((await as('risk1').get('/api/config/product/active')).body.version).toBe(1);
  });

  it('refuses invalid settings and other roles', async () => {
    const p = await active();
    p.guarantor.minCount = 0;
    expect((await as('risk1').post('/api/config/product/impact', { params: p })).status).toBe(400);
    expect((await as('officer1').post('/api/config/product/impact', { params: await active() })).status).toBe(403);
    expect((await as('analyst1').post('/api/config/product/impact', { params: await active() })).status).toBe(403);
  });
});
