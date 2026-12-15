/**
 * Periodic review and renewal, end to end over HTTP (real MongoDB test database).
 * Some setups move dates or amounts directly in the database to simulate time passing
 * or drawdowns made in the servicing system.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { disconnectDb } from '../src/config/db.js';
import { CreditLimit } from '../src/models/CreditLimit.js';
import { as, createActiveLimit, approveAllSteps, setupDb } from './helpers.js';

const TEACHER = { nrc: '12/BAHANA(N)100001', name: 'Daw Aye Aye Mon', dob: '1986-04-12', employerCode: 'GOV-MOE', guarantorNrc: '12/BAHANA(N)200001' };
let limitId: string;
const monthsAgo = (n: number) => { const d = new Date(); d.setMonth(d.getMonth() - n); return d; };

async function setLimit(fields: Record<string, unknown>) {
  await CreditLimit.updateOne({ _id: limitId }, fields);
}
async function review(user = 'analyst1') {
  const r = await as(user).post(`/api/credit-limits/${limitId}/review`);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}
async function propose(reviewId: string, body: object, user = 'analyst1') {
  return as(user).post(`/api/limit-reviews/${reviewId}/propose`, body);
}
async function limitNow() {
  return (await as('cm1').get(`/api/credit-limits/${limitId}`)).body;
}

beforeAll(async () => {
  await setupDb();
  const { limit } = await createActiveLimit(TEACHER);
  limitId = limit._id;
});

afterAll(async () => {
  await disconnectDb();
});

describe('periodic review', () => {
  it('new limits get a first review date', async () => {
    const l = await limitNow();
    expect(new Date(l.nextReviewDueAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('only credit staff can run a review; a clean review closes itself', async () => {
    expect((await as('officer1').post(`/api/credit-limits/${limitId}/review`)).status).toBe(403);
    const r = await review();
    expect(r.status).toBe('CLOSED');
    expect(r.recommendation.action).toBe('NO_CHANGE');
    expect((await limitNow()).lastReviewId).toBe(r._id);
  });

  it('decrease: analyst proposes, checker rejects then approves; the drawn amount is kept', async () => {
    await setLimit({ approvedLimit: 9_000_000, availableLimit: 7_000_000 }); // 2M drawn
    const r = await review();
    expect(r.status).toBe('PENDING_DECISION');
    expect(r.recommendation.action).toBe('DECREASE');
    const target = r.recommendation.proposedLimit as number;
    expect(target).toBeLessThan(9_000_000);

    // One open review at a time.
    expect((await as('analyst1').post(`/api/credit-limits/${limitId}/review`)).status).toBe(409);

    // Only analysts propose; a comment is mandatory; the new limit must actually be lower.
    expect((await propose(r._id, { action: 'DECREASE', newLimit: target, comment: 'Capacity fell' }, 'cm1')).status).toBe(403);
    expect((await propose(r._id, { action: 'DECREASE', newLimit: target })).status).toBe(400);
    expect((await propose(r._id, { action: 'DECREASE', newLimit: 9_500_000, comment: 'Too high' })).status).toBe(400);
    let p = await propose(r._id, { action: 'DECREASE', newLimit: target, comment: 'Capacity fell' });
    expect(p.body.status, JSON.stringify(p.body)).toBe('PROPOSED');

    // The maker cannot approve; the checker can reject back to the analyst.
    expect((await as('analyst1').post(`/api/limit-reviews/${r._id}/approve`)).status).toBe(403);
    expect((await as('cm1').post(`/api/limit-reviews/${r._id}/reject`)).status).toBe(400);
    const rej = await as('cm1').post(`/api/limit-reviews/${r._id}/reject`, { comment: 'Round to a smaller figure' });
    expect(rej.body.status).toBe('PENDING_DECISION');
    expect(rej.body.rejectedProposals).toHaveLength(1);

    p = await propose(r._id, { action: 'DECREASE', newLimit: target - 100_000, comment: 'Rounded down' });
    expect(p.body.status).toBe('PROPOSED');
    const ok = await as('cm1').post(`/api/limit-reviews/${r._id}/approve`, { comment: 'Agreed' });
    expect(ok.body.status, JSON.stringify(ok.body)).toBe('APPLIED');

    const l = await limitNow();
    expect(l.approvedLimit).toBe(target - 100_000);
    expect(l.availableLimit).toBe(target - 100_000 - 2_000_000);
    expect(l.events.at(-1).type).toBe('DECREASED');
  });

  it('increase: capped by policy and approved through the LIMIT_ACTION workflow', async () => {
    // The teacher's eligible amount is 3,200,000 (5 x 650,000 salary, rounded down); +50% of 2,000,000 caps it at 3,000,000.
    await setLimit({ approvedLimit: 2_000_000, availableLimit: 2_000_000, validFrom: monthsAgo(8) });
    const r = await review();
    expect(r.recommendation.action, JSON.stringify(r.recommendation)).toBe('INCREASE');
    expect(r.recommendation.maxEligibleLimit).toBe(3_000_000);

    expect((await propose(r._id, { action: 'INCREASE', newLimit: 3_100_000, comment: 'More' })).status).toBe(400);
    const p = await propose(r._id, { action: 'INCREASE', newLimit: 3_000_000, comment: 'Good conduct' });
    expect(p.body.status).toBe('PROPOSED');
    // Increases up to 5,000,000 fall to the general review route (a credit manager may approve).
    expect(p.body.proposal.run.routeName).toBe('Review decision');

    expect((await as('officer1').post(`/api/limit-reviews/${r._id}/approve`)).status).toBe(403);
    const ok = await as('cm1').post(`/api/limit-reviews/${r._id}/approve`);
    expect(ok.body.status, JSON.stringify(ok.body)).toBe('APPLIED');
    expect((await limitNow()).approvedLimit).toBe(3_000_000);
  });

  it('negative list hit auto-freezes; clearing it leads to an unfreeze through maker-checker', async () => {
    const cr = await as('risk1').post('/api/change-requests', {
      entityType: 'NEGATIVE_LIST', action: 'CREATE',
      payload: { nrc: TEACHER.nrc, name: TEACHER.name, category: 'FRAUD', reason: 'Test: reported fraud' },
    });
    await as('risk2').post(`/api/change-requests/${cr.body._id}/approve`);

    const r = await review();
    expect(r.recommendation.action).toBe('FREEZE');
    expect(r.autoAction.action).toBe('FREEZE');
    let l = await limitNow();
    expect(l.status).toBe('FROZEN');
    expect(l.freezeSource).toBe('REVIEW');

    // Frozen limits cannot be renewed.
    expect((await as('officer1').post(`/api/credit-limits/${limitId}/renew`)).status).toBe(409);

    // Confirm the freeze for now.
    await propose(r._id, { action: 'FREEZE', comment: 'Keep frozen while fraud report is checked' });
    expect((await as('cm1').post(`/api/limit-reviews/${r._id}/approve`)).body.status).toBe('APPLIED');

    // Report cleared: remove from the negative list (maker-checker), then review again.
    const entry = (await as('risk1').get('/api/negative-list?status=ACTIVE')).body.find((e: { nrc: string }) => e.nrc === TEACHER.nrc);
    const rm = await as('risk1').post('/api/change-requests', { entityType: 'NEGATIVE_LIST', action: 'DELETE', targetId: entry._id, payload: { reason: 'Report was unfounded' } });
    await as('risk2').post(`/api/change-requests/${rm.body._id}/approve`);

    const r2 = await review();
    expect(r2.recommendation.action).toBe('UNFREEZE');
    await propose(r2._id, { action: 'UNFREEZE', comment: 'Cleared' });
    expect((await as('cm1').post(`/api/limit-reviews/${r2._id}/approve`)).body.status).toBe('APPLIED');
    l = await limitNow();
    expect(l.status).toBe('ACTIVE');
    expect(l.freezeSource).toBeUndefined();
  });

  it('scheduled batch reviews limits that are due', async () => {
    await setLimit({ nextReviewDueAt: monthsAgo(1) });
    expect((await as('cm1').post('/api/limit-reviews/run-due')).status).toBe(403);
    const r = await as('head1').post('/api/limit-reviews/run-due');
    expect(r.body.reviewed).toBeGreaterThanOrEqual(1);
    const l = await limitNow();
    expect(new Date(l.nextReviewDueAt).getTime()).toBeGreaterThan(Date.now());
    expect(l.reviews[0].trigger).toBe('SCHEDULED');
  });
});

describe('renewal', () => {
  let renewalId: string;

  it('is not open until the renewal window', async () => {
    const r = await as('officer1').post(`/api/credit-limits/${limitId}/renew`);
    expect(r.body.error.code).toBe('RENEWAL_NOT_OPEN');
  });

  it('starts from the limit, copying applicant, guarantors and documents (to verify again)', async () => {
    const inThirtyDays = new Date(Date.now() + 30 * 86_400_000);
    await setLimit({ expiryDate: inThirtyDays, availableLimit: 2_000_000 }); // 1M drawn of 3M

    const due = await as('officer1').get('/api/credit-limits?renewalDue=true');
    expect(due.body.map((l: { _id: string }) => l._id)).toContain(limitId);

    expect((await as('analyst1').post(`/api/credit-limits/${limitId}/renew`)).status).toBe(403);
    const r = await as('officer1').post(`/api/credit-limits/${limitId}/renew`);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    renewalId = r.body._id;
    expect(r.body).toMatchObject({ type: 'RENEWAL', status: 'DRAFT', renewalOfLimitId: limitId });
    expect(r.body.guarantors).toHaveLength(1);
    expect(r.body.documents.length).toBeGreaterThan(0);
    expect(r.body.documents.every((d: { status: string }) => d.status === 'PENDING')).toBe(true);

    // Copied files are real files owned by the renewal.
    const doc = r.body.documents[0];
    expect((await as('officer1').get(`/api/applications/${renewalId}/documents/${doc._id}/file`)).status).toBe(200);

    // Only one renewal at a time, and a brand-new application is refused.
    expect((await as('officer1').post(`/api/credit-limits/${limitId}/renew`)).status).toBe(409);
    const l = await limitNow();
    expect(l.renewal.openApplication.applicationNumber).toBe(r.body.applicationNumber);
  });

  it('goes through assessment and approval; acceptance replaces the old limit and carries the drawn amount', async () => {
    const s = await as('officer1').post(`/api/applications/${renewalId}/submit`);
    expect(s.body.status, JSON.stringify(s.body.error ?? s.body.assessment?.reasons)).toBe('PENDING_APPROVAL');
    // The guarantor's guarantee of the old application does not count against the renewal.
    expect(s.body.assessment.guarantors[0].activeGuarantees).toBe(0);

    const offered = await approveAllSteps(renewalId);
    const acc = await as('officer1').post(`/api/applications/${renewalId}/offer/accept`, { method: 'OTP' });
    expect(acc.status, JSON.stringify(acc.body)).toBe(200);
    const fresh = acc.body.creditLimit;
    expect(fresh.status).toBe('ACTIVE');
    expect(fresh.renewalOf).toBe(limitId);
    expect(fresh.approvedLimit).toBe(offered.offer.limit);
    expect(fresh.availableLimit).toBe(Math.max(0, offered.offer.limit - 1_000_000));

    const old = await limitNow();
    expect(old.status).toBe('RENEWED');
    expect(old.renewedBy).toBe(fresh._id);

    // The old limit is no longer reviewable; the new one is.
    expect((await as('analyst1').post(`/api/credit-limits/${limitId}/review`)).status).toBe(409);
    expect((await as('analyst1').post(`/api/credit-limits/${fresh._id}/review`)).status).toBe(201);
  });

  it('a new application for a customer with a live limit points to renewal', async () => {
    const r = await as('officer1').post('/api/applications', {
      applicant: {
        fullName: TEACHER.name, nrc: TEACHER.nrc, dateOfBirth: TEACHER.dob, phone: '09420000001',
        employment: { employmentType: 'GOVERNMENT', employmentMonths: 84 }, declaredMonthlyIncome: 700_000,
      },
      requestedLimit: 1_000_000,
    });
    expect(r.status).toBe(409);
    expect(r.body.error.message).toContain('Renew');
  });

  it('dashboard summary reports lifecycle figures', async () => {
    const r = await as('head1').get('/api/reports/summary');
    expect(r.body.lifecycle).toMatchObject({ reviewsPendingDecision: expect.any(Number), renewalsDue: expect.any(Number) });
    expect(r.body.lifecycle.autoFrozenLast30Days).toBeGreaterThanOrEqual(1);
  });
});
