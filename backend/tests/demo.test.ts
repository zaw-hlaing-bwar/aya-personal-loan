/**
 * The demo loader runs on the (seeded, empty) test database and leaves each scenario
 * in the state its log line describes.
 */
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Application } from '../src/models/Application.js';
import { ChangeRequest } from '../src/models/ChangeRequest.js';
import { CreditLimit } from '../src/models/CreditLimit.js';
import { EligibilityBatch } from '../src/models/EligibilityBatch.js';
import { loadDemoData } from '../src/scripts/demo.js';
import { setupDb } from './helpers.js';

const lines: string[] = [];
beforeAll(async () => {
  await setupDb();
  expect(await loadDemoData((s) => lines.push(s))).toBe(true);
}, 60_000);
afterAll(() => mongoose.disconnect());

const appOf = async (nrc: string) => (await Application.findOne({ 'applicant.nrc': nrc }).sort({ createdAt: -1 }).lean())!;

describe('demo data', () => {
  it('loads every scenario once, and refuses a second load', async () => {
    expect(lines).toHaveLength(11);
    expect(await loadDemoData(() => undefined)).toBe(false);
  });

  it('leaves applications and limits in the described states', async () => {
    expect((await appOf('12/SAKHANA(N)100010')).status).toBe('OFFERED');
    expect((await appOf('12/SAKHANA(N)100010')).assessment?.limit.reducedOffer).toBe(true);
    const refer = await appOf('9/MAHTANA(N)100012');
    expect(refer).toMatchObject({ status: 'PENDING_APPROVAL', approval: { currentStep: 1 } });
    expect(refer.assessment?.recommendation).toBe('REFER');
    expect((await appOf('12/LAMANA(N)100011')).status).toBe('PENDING_APPROVAL');
    const ko = await appOf('12/THAKATA(N)100005');
    expect(ko.status).toBe('DECLINED');
    expect(ko.assessment?.eligibility.rejectCodes).toEqual(expect.arrayContaining(['R04', 'R10']));
    expect((await appOf('14/PATHANA(N)100008')).status).toBe('DRAFT');

    const limits = await CreditLimit.find().lean();
    expect(limits.map((l) => l.status).sort()).toEqual(['ACTIVE', 'ACTIVE', 'FROZEN']);
  });

  it('leaves two change requests and an eligibility batch for checkers to look at', async () => {
    const pending = await ChangeRequest.find({ status: 'PENDING' }).lean();
    expect(pending.map((c) => c.entityType).sort()).toEqual(['PRODUCT_CONFIG', 'WORKFLOW']);
    const batch = (await EligibilityBatch.findOne().lean())!;
    expect(batch.summary).toMatchObject({ rows: 500, expectation: { mismatched: 0 } });
  });
});
