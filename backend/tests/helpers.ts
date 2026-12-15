import { expect } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { connectDb } from '../src/config/db.js';
import { seed, DEMO_PASSWORD } from '../src/scripts/seed.js';

export const app = createApp();
const tokens: Record<string, string> = {};
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c80000000049454e44ae426082', 'hex');

export const USERS = ['admin', 'officer1', 'officer2', 'bm1', 'analyst1', 'cm1', 'head1', 'committee1', 'risk1', 'risk2'];
export const USER_BY_ROLE: Record<string, string> = {
  BRANCH_MANAGER: 'bm1', CREDIT_ANALYST: 'analyst1', CREDIT_MANAGER: 'cm1', CREDIT_HEAD: 'head1', CREDIT_COMMITTEE: 'committee1',
};

/** Fresh test database, seeded, with every demo user logged in. */
export async function setupDb() {
  await connectDb(process.env.MONGO_URL);
  await mongoose.connection.dropDatabase();
  await seed();
  for (const u of USERS) {
    const r = await request(app).post('/api/auth/login').send({ username: u, password: DEMO_PASSWORD });
    tokens[u] = r.body.token;
  }
}

/** The Authorization header value of a logged-in demo user. */
export const bearer = (user: string) => `Bearer ${tokens[user]}`;

export const as = (user: string) => ({
  get: (url: string) => request(app).get(url).set('Authorization', `Bearer ${tokens[user]}`),
  post: (url: string, body?: object) => request(app).post(url).set('Authorization', `Bearer ${tokens[user]}`).send(body ?? {}),
  patch: (url: string, body: object) => request(app).patch(url).set('Authorization', `Bearer ${tokens[user]}`).send(body),
  upload: (url: string, fields: Record<string, string>) => {
    let r = request(app).post(url).set('Authorization', `Bearer ${tokens[user]}`);
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    return r.attach('file', PNG, { filename: 'doc.png', contentType: 'image/png' });
  },
});

export async function employerId(code: string) {
  const res = await as('officer1').get('/api/employers');
  return res.body.find((e: { code: string }) => e.code === code)._id as string;
}

export async function uploadRequired(user: string, id: string) {
  const cl = await as(user).get(`/api/applications/${id}/checklist`);
  for (const item of cl.body.items.filter((i: { required: boolean; uploaded: boolean }) => i.required && !i.uploaded)) {
    const fields: Record<string, string> = { type: item.type, owner: item.owner };
    if (item.guarantorId) fields.guarantorId = item.guarantorId;
    const r = await as(user).upload(`/api/applications/${id}/documents`, fields);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  }
}

export async function verifyAll(user: string, id: string) {
  const res = await as(user).get(`/api/applications/${id}`);
  for (const d of res.body.documents.filter((x: { status: string }) => x.status === 'PENDING')) {
    const r = await as(user).post(`/api/applications/${id}/documents/${d._id}/verify`, { status: 'VERIFIED' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }
}

/** Verifies documents, approves every step with the right user, and returns the offered application. */
export async function approveAllSteps(id: string) {
  await verifyAll('bm1', id);
  let r = await as('officer1').get(`/api/applications/${id}`);
  const steps = r.body.approval.steps as { role: string }[];
  for (const step of steps) {
    r = await as(USER_BY_ROLE[step.role]).post(`/api/applications/${id}/approval`, { action: 'APPROVE' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }
  expect(r.body.status).toBe('OFFERED');
  return r.body;
}

export interface LimitSpec {
  nrc: string;
  name: string;
  dob: string;
  employerCode?: string;
  guarantorNrc: string;
  requestedLimit?: number;
  payrollAccountNo?: string;
  /** Declared salary; must be within ±10% of the payroll credits (E06). Default 700,000 (the teacher's 650,000). */
  declaredIncome?: number;
}

/** A date `days` ago as YYYY-MM-DD. */
export const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

/** Bank account number of a mock core-banking customer (CIF0001001 → 00000100101). */
export const accountOf = (cif: string) => `00${cif.slice(3)}01`;

/** Bank account of the mock customer with NRC number (N)1000xx (CIF00010xx). */
export const accountForNrc = (nrc: string) => accountOf(`CIF0001${nrc.slice(-3)}`);

/** The AYAPay eligibility fields (E03, E05, E11) for an applicant paid into `accountNo`. */
export const eligibilityFields = (accountNo: string) => ({
  payrollAccountNo: accountNo,
  mobileRegisteredOwnName: true,
  hrLetterDate: daysAgo(10),
});

/** Runs the full origination flow and returns the active credit limit. */
export async function createActiveLimit(spec: LimitSpec) {
  const c = await as('officer1').post('/api/applications', {
    applicant: {
      fullName: spec.name, nrc: spec.nrc, dateOfBirth: spec.dob, phone: '09420000001', residenceYears: 6, dependents: 1,
      employment: {
        employerId: spec.employerCode ? await employerId(spec.employerCode) : undefined,
        employmentType: 'GOVERNMENT', position: 'Teacher', employmentMonths: 84,
      },
      declaredMonthlyIncome: spec.declaredIncome ?? 700_000, declaredMonthlyObligations: 0,
      ...eligibilityFields(spec.payrollAccountNo ?? accountForNrc(spec.nrc)),
    },
    requestedLimit: spec.requestedLimit ?? 3_000_000,
    tenorMonths: 24,
  });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  const id = c.body._id;
  const g = await as('officer1').post(`/api/applications/${id}/guarantors`, {
    fullName: 'U Tin Maung', nrc: spec.guarantorNrc, dateOfBirth: '1975-03-03', phone: '09430000001',
    relationship: 'Brother', occupation: 'Trader', monthlyIncome: 900_000,
  });
  expect(g.status, JSON.stringify(g.body)).toBe(201);
  await uploadRequired('officer1', id);
  const s = await as('officer1').post(`/api/applications/${id}/submit`);
  expect(s.body.status, JSON.stringify(s.body)).toBe('PENDING_APPROVAL');
  await approveAllSteps(id);
  const a = await as('officer1').post(`/api/applications/${id}/offer/accept`, { method: 'SIGNATURE' });
  expect(a.status, JSON.stringify(a.body)).toBe(200);
  return { applicationId: id as string, limit: a.body.creditLimit };
}
