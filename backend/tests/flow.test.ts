/**
 * End-to-end flow over HTTP against a real MongoDB (TEST_MONGO_URL, default local test database).
 * The database is dropped at the start of the run.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { seed, DEMO_PASSWORD } from '../src/scripts/seed.js';

const app = createApp();
const tokens: Record<string, string> = {};
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c80000000049454e44ae426082', 'hex');

const as = (user: string) => ({
  get: (url: string) => request(app).get(url).set('Authorization', `Bearer ${tokens[user]}`),
  post: (url: string, body?: object) => request(app).post(url).set('Authorization', `Bearer ${tokens[user]}`).send(body ?? {}),
  patch: (url: string, body: object) => request(app).patch(url).set('Authorization', `Bearer ${tokens[user]}`).send(body),
  upload: (url: string, fields: Record<string, string>) => {
    let r = request(app).post(url).set('Authorization', `Bearer ${tokens[user]}`);
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    return r.attach('file', PNG, { filename: 'doc.png', contentType: 'image/png' });
  },
});

async function employerId(code: string) {
  const res = await as('officer1').get('/api/employers');
  return res.body.find((e: { code: string }) => e.code === code)._id as string;
}

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

/** Mock core-banking customers have NRC numbers (N)1000xx and bank accounts 000001 0xx 01. */
const accountForNrc = (nrc: string) => `000001${nrc.slice(-3)}01`;

function applicantFor(nrc: string, name: string, dob: string, employer?: string) {
  return {
    applicant: {
      fullName: name, nrc, dateOfBirth: dob, gender: 'F', phone: '09420000001',
      residenceYears: 6, dependents: 1,
      employment: { employerId: employer, employmentType: 'GOVERNMENT', position: 'Teacher', employmentMonths: 84 },
      declaredMonthlyIncome: 700_000, declaredMonthlyObligations: 0,
      payrollAccountNo: accountForNrc(nrc), mobileRegisteredOwnName: true, hrLetterDate: daysAgo(10),
    },
    requestedLimit: 3_000_000,
    tenorMonths: 24,
    purpose: 'Home improvement',
  };
}

const guarantor = (nrc = '12/BAHANA(N)200001') => ({
  fullName: 'U Tin Maung', nrc, dateOfBirth: '1975-03-03', phone: '09430000001',
  relationship: 'Brother', occupation: 'Trader', monthlyIncome: 900_000,
});

async function uploadRequired(user: string, id: string) {
  const cl = await as(user).get(`/api/applications/${id}/checklist`);
  for (const item of cl.body.items.filter((i: { required: boolean; uploaded: boolean }) => i.required && !i.uploaded)) {
    const fields: Record<string, string> = { type: item.type, owner: item.owner };
    if (item.guarantorId) fields.guarantorId = item.guarantorId;
    const r = await as(user).upload(`/api/applications/${id}/documents`, fields);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  }
}

async function verifyAll(user: string, id: string) {
  const res = await as(user).get(`/api/applications/${id}`);
  for (const d of res.body.documents.filter((x: { status: string }) => x.status === 'PENDING')) {
    const r = await as(user).post(`/api/applications/${id}/documents/${d._id}/verify`, { status: 'VERIFIED' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }
}

beforeAll(async () => {
  await connectDb(process.env.MONGO_URL);
  await mongoose.connection.dropDatabase();
  await seed();
  for (const u of ['admin', 'officer1', 'officer2', 'bm1', 'analyst1', 'cm1', 'head1', 'committee1', 'risk1', 'risk2']) {
    const r = await request(app).post('/api/auth/login').send({ username: u, password: DEMO_PASSWORD });
    tokens[u] = r.body.token;
  }
});

afterAll(async () => {
  await disconnectDb();
});

describe('auth', () => {
  it('rejects bad credentials and unauthenticated calls', async () => {
    expect((await request(app).post('/api/auth/login').send({ username: 'admin', password: 'x' })).status).toBe(401);
    expect((await request(app).get('/api/applications')).status).toBe(401);
  });
});

describe('payroll application: full happy path with step-by-step approval', () => {
  let id: string;

  it('officer creates a draft', async () => {
    const r = await as('officer1').post('/api/applications', applicantFor('12/BAHANA(N)100001', 'Daw Aye Aye Mon', '1986-04-12', await employerId('GOV-MOE')));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.status).toBe('DRAFT');
    expect(r.body.applicant.cbsCustomerId).toBe('CIF0001001');
    id = r.body._id;
  });

  it('only branch officers can create applications', async () => {
    const r = await as('bm1').post('/api/applications', applicantFor('12/BAHANA(N)100099', 'X', '1990-01-01'));
    expect(r.status).toBe(403);
  });

  it('blocks a second open application for the same NRC', async () => {
    const r = await as('officer2').post('/api/applications', applicantFor('12/BAHANA(N)100001', 'Daw Aye Aye Mon', '1986-04-12'));
    expect(r.status).toBe(409);
  });

  it('requires a guarantor before submission', async () => {
    const r = await as('officer1').post(`/api/applications/${id}/submit`);
    expect(r.body.error.code).toBe('GUARANTOR_REQUIRED');
  });

  it('rejects the applicant as their own guarantor', async () => {
    const r = await as('officer1').post(`/api/applications/${id}/guarantors`, guarantor('12/BAHANA(N)100001'));
    expect(r.status).toBe(400);
  });

  it('requires documents before submission', async () => {
    expect((await as('officer1').post(`/api/applications/${id}/guarantors`, guarantor())).status).toBe(201);
    const r = await as('officer1').post(`/api/applications/${id}/submit`);
    expect(r.body.error.code).toBe('DOCUMENTS_MISSING');
  });

  it('other users cannot edit the maker’s draft', async () => {
    const r = await as('officer2').patch(`/api/applications/${id}`, { requestedLimit: 1_000_000 });
    expect(r.status).toBe(403);
  });

  it('submits and starts the approval chain', async () => {
    await uploadRequired('officer1', id);
    const r = await as('officer1').post(`/api/applications/${id}/submit`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.status).toBe('PENDING_APPROVAL');
    expect(r.body.assessment.segment).toBe('PAYROLL');
    expect(r.body.assessment.knockoutFailed).toBe(false);
    expect(r.body.approval.steps[0]).toMatchObject({ role: 'BRANCH_MANAGER', status: 'PENDING' });
    expect(r.body.approval.steps.length).toBeGreaterThanOrEqual(3);
  });

  it('maker cannot approve; wrong role cannot approve', async () => {
    expect((await as('officer1').post(`/api/applications/${id}/approval`, { action: 'APPROVE' })).status).toBe(403);
    expect((await as('analyst1').post(`/api/applications/${id}/approval`, { action: 'APPROVE' })).status).toBe(403);
  });

  it('documents must be verified before approval, and not by the maker', async () => {
    const r = await as('bm1').post(`/api/applications/${id}/approval`, { action: 'APPROVE' });
    expect(r.body.error.code).toBe('DOCUMENTS_NOT_VERIFIED');
    const app1 = await as('officer1').get(`/api/applications/${id}`);
    const docId = app1.body.documents[0]._id;
    expect((await as('officer1').post(`/api/applications/${id}/documents/${docId}/verify`, { status: 'VERIFIED' })).status).toBe(403);
    await verifyAll('bm1', id);
  });

  it('shows the application in the right approver queue', async () => {
    const q = await as('bm1').get('/api/applications?scope=queue');
    expect(q.body.items.map((x: { _id: string }) => x._id)).toContain(id);
    const q2 = await as('analyst1').get('/api/applications?scope=queue');
    expect(q2.body.items.map((x: { _id: string }) => x._id)).not.toContain(id);
  });

  it('runs every step in order; approvers may only reduce the limit, with a comment', async () => {
    let r = await as('bm1').post(`/api/applications/${id}/approval`, { action: 'APPROVE', comment: 'Known customer' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.approval.currentStep).toBe(1);

    const proposed = r.body.approval.proposedLimit as number;
    expect((await as('analyst1').post(`/api/applications/${id}/approval`, { action: 'APPROVE', approvedLimit: proposed + 100_000 })).status).toBe(400);
    expect((await as('analyst1').post(`/api/applications/${id}/approval`, { action: 'APPROVE', approvedLimit: proposed - 100_000 })).status).toBe(400);
    r = await as('analyst1').post(`/api/applications/${id}/approval`, { action: 'APPROVE', approvedLimit: proposed - 100_000, comment: 'Trim for buffer' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);

    const steps = r.body.approval.steps as { role: string }[];
    const userByRole: Record<string, string> = { CREDIT_MANAGER: 'cm1', CREDIT_HEAD: 'head1', CREDIT_COMMITTEE: 'committee1' };
    for (let i = 2; i < steps.length; i++) {
      r = await as(userByRole[steps[i].role]).post(`/api/applications/${id}/approval`, { action: 'APPROVE' });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    expect(r.body.status).toBe('OFFERED');
    expect(r.body.offer.limit).toBe(proposed - 100_000);
    expect(r.body.finalDecision.decision).toBe('APPROVED');
  });

  it('customer accepts and the credit limit is saved', async () => {
    const r = await as('officer1').post(`/api/applications/${id}/offer/accept`, { method: 'SIGNATURE' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.application.status).toBe('LIMIT_ACTIVE');
    expect(r.body.creditLimit.status).toBe('ACTIVE');
    expect(r.body.creditLimit.availableLimit).toBe(r.body.creditLimit.approvedLimit);

    const again = await as('officer1').post('/api/applications', applicantFor('12/BAHANA(N)100001', 'Daw Aye Aye Mon', '1986-04-12'));
    expect(again.status).toBe(409);
  });

  it('credit manager can freeze the limit with a reason', async () => {
    const limits = await as('cm1').get('/api/credit-limits');
    const lid = limits.body[0]._id;
    expect((await as('officer1').post(`/api/credit-limits/${lid}/freeze`, { reason: 'test' })).status).toBe(403);
    const r = await as('cm1').post(`/api/credit-limits/${lid}/freeze`, { reason: 'Salary stopped' });
    expect(r.body.status).toBe('FROZEN');
  });
});

describe('return to maker and resubmission', () => {
  it('starts a new approval round after resubmission', async () => {
    const c = await as('officer1').post('/api/applications', {
      ...applicantFor('12/MAYAKA(N)100009', 'Ko Aung Myo Min', '1993-03-08'),
      requestedLimit: 3_000_000,
    });
    const id = c.body._id;
    const patched = await as('officer1').patch(`/api/applications/${id}`, { applicant: { declaredMonthlyIncome: 1_200_000, employment: { employmentType: 'SALARIED', employmentMonths: 40 } } });
    // A partial update must not reset fields it did not mention.
    expect(patched.body.applicant).toMatchObject({ declaredMonthlyIncome: 1_200_000, dependents: 1, residenceYears: 6, payrollAccountNo: '00000100901' });
    // Salary is paid into the AYAPay wallet: use it as the payroll account.
    await as('officer1').patch(`/api/applications/${id}`, { applicant: { payrollAccountNo: '70001009001' } });
    await as('officer1').post(`/api/applications/${id}/guarantors`, guarantor('12/BAHANA(N)200002'));
    await uploadRequired('officer1', id);
    let r = await as('officer1').post(`/api/applications/${id}/submit`);
    expect(r.body.status, JSON.stringify(r.body)).toBe('PENDING_APPROVAL');
    expect(r.body.assessment.segment).toBe('PAYROLL');

    expect((await as('bm1').post(`/api/applications/${id}/approval`, { action: 'RETURN' })).status).toBe(400);
    r = await as('bm1').post(`/api/applications/${id}/approval`, { action: 'RETURN', comment: 'Please attach a clearer payslip' });
    expect(r.body.status).toBe('RETURNED');

    r = await as('officer1').post(`/api/applications/${id}/submit`, { comment: 'Payslip replaced' });
    expect(r.body.status).toBe('PENDING_APPROVAL');
    expect(r.body.approval.round).toBe(2);
    expect(r.body.approvalHistory).toHaveLength(1);
    expect(r.body.assessmentHistory).toHaveLength(1);
  });
});

describe('knock-outs', () => {
  it('current arrears at the bank auto-declines on submission', async () => {
    const c = await as('officer1').post('/api/applications', applicantFor('12/THAKATA(N)100005', 'U Hla Myint', '1978-11-11'));
    const id = c.body._id;
    await as('officer1').post(`/api/applications/${id}/guarantors`, guarantor('12/BAHANA(N)200003'));
    await uploadRequired('officer1', id);
    const r = await as('officer1').post(`/api/applications/${id}/submit`);
    expect(r.body.status).toBe('DECLINED');
    expect(r.body.finalDecision.auto).toBe(true);
    expect(r.body.finalDecision.reasons.join()).toContain('E10: [R10]');
  });
});

describe('maker-checker on configuration and master data', () => {
  it('negative list: maker cannot approve own request; checker applies it; screening uses it', async () => {
    const cr = await as('risk1').post('/api/change-requests', {
      entityType: 'NEGATIVE_LIST', action: 'CREATE',
      payload: { nrc: '12/LAMANA(N)300001', name: 'U Bad Debtor', category: 'DEFAULT', reason: 'Defaulted on staff loan 2025' },
    });
    expect(cr.status, JSON.stringify(cr.body)).toBe(201);
    expect((await as('officer1').post('/api/change-requests', { entityType: 'NEGATIVE_LIST', action: 'CREATE', payload: {} })).status).toBe(403);
    expect((await as('risk1').post(`/api/change-requests/${cr.body._id}/approve`)).status).toBe(403);
    const ok = await as('risk2').post(`/api/change-requests/${cr.body._id}/approve`, { comment: 'Checked' });
    expect(ok.body.status).toBe('APPROVED');

    const c = await as('officer1').post('/api/applications', applicantFor('12/LAMANA(N)300001', 'U Bad Debtor', '1985-01-01'));
    const id = c.body._id;
    await as('officer1').patch(`/api/applications/${id}`, { applicant: { documentedMonthlyIncome: 700_000 } });
    await as('officer1').post(`/api/applications/${id}/guarantors`, guarantor('12/BAHANA(N)200004'));
    await uploadRequired('officer1', id);
    const r = await as('officer1').post(`/api/applications/${id}/submit`);
    expect(r.body.status).toBe('DECLINED');
    expect(r.body.finalDecision.reasons.join()).toContain('E13: [R13]');
  });

  it('product config: invalid change is refused; valid change creates a new version after approval', async () => {
    const active = await as('risk1').get('/api/config/product/active');
    const bad = structuredClone(active.body.params);
    bad.guarantor.minCount = 0;
    expect((await as('risk1').post('/api/change-requests', { entityType: 'PRODUCT_CONFIG', action: 'UPDATE', payload: bad })).status).toBe(400);

    const next = structuredClone(active.body.params);
    next.limits.minLimit = 1_000_000;
    const cr = await as('risk1').post('/api/change-requests', { entityType: 'PRODUCT_CONFIG', action: 'UPDATE', payload: next, comment: 'Raise minimum' });
    expect(cr.status, JSON.stringify(cr.body)).toBe(201);
    const ok = await as('head1').post(`/api/change-requests/${cr.body._id}/approve`);
    expect(ok.body.status, JSON.stringify(ok.body)).toBe('APPROVED');
    const now = await as('risk1').get('/api/config/product/active');
    expect(now.body.version).toBe(active.body.version + 1);
    expect(now.body.params.limits.minLimit).toBe(1_000_000);
  });

  it('employer master changes need approval', async () => {
    const cr = await as('risk1').post('/api/change-requests', {
      entityType: 'EMPLOYER', action: 'CREATE',
      payload: { code: 'MOU-NEW', name: 'New Partner Co.', tier: 'MOU_PARTNER', isPayrollPartner: true, exposureCap: 100_000_000 },
    });
    expect(cr.status).toBe(201);
    expect((await as('officer1').get('/api/employers')).body.some((e: { code: string }) => e.code === 'MOU-NEW')).toBe(false);
    await as('risk2').post(`/api/change-requests/${cr.body._id}/approve`);
    expect((await as('officer1').get('/api/employers')).body.some((e: { code: string }) => e.code === 'MOU-NEW')).toBe(true);

    // Partial update keeps the other fields (payroll partner flag must survive a cap change).
    const emp = (await as('officer1').get('/api/employers')).body.find((e: { code: string }) => e.code === 'MOU-NEW');
    const upd = await as('risk1').post('/api/change-requests', { entityType: 'EMPLOYER', action: 'UPDATE', targetId: emp._id, payload: { exposureCap: 150_000_000 } });
    expect(upd.status, JSON.stringify(upd.body)).toBe(201);
    await as('risk2').post(`/api/change-requests/${upd.body._id}/approve`);
    const after = (await as('officer1').get('/api/employers')).body.find((e: { code: string }) => e.code === 'MOU-NEW');
    expect(after).toMatchObject({ exposureCap: 150_000_000, isPayrollPartner: true, active: true });
  });
});

describe('reports and audit', () => {
  it('summarises the pipeline', async () => {
    const r = await as('head1').get('/api/reports/summary');
    expect(r.status).toBe(200);
    expect(r.body.applicationsByStatus.DECLINED).toBeGreaterThanOrEqual(2);
    expect(r.body.limits.FROZEN.count).toBe(1);
  });

  it('records an audit trail', async () => {
    const r = await as('admin').get('/api/audit?action=APPROVAL_APPROVE');
    expect(r.body.length).toBeGreaterThanOrEqual(3);
  });
});
