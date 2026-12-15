import { afterAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { myanmarNrcToEnglish } from '../src/common/nrc.js';
import { nrcSchema } from '../src/common/validate.js';
import { as, setupDb } from './helpers.js';

const conv = (s: string) => myanmarNrcToEnglish(s);

describe('Myanmar-script NRC', () => {
  it.each([
    ['၁၂/ဗဟန(နိုင်)၁၀၀၀၀၁', '12/BAHANA(N)100001'],
    ['၁၂/ကမရ(နိုင်)၁၀၀၀၀၂', '12/KAMAYA(N)100002'],
    ['၉/မထန(နိုင်)၁၀၀၀၀၃', '9/MAHTANA(N)100003'],
    ['၁၂/ဒဂမ(နိုင်)၁၀၀၀၀၄', '12/DAGAMA(N)100004'],
    ['၁၂/သကတ(နိုင်)၁၀၀၀၀၅', '12/THAKATA(N)100005'],
    ['၇/ပခန(နိုင်)၅၅၅၅၅၅', '7/PAKHANA(N)555555'],
    ['၁၄/ပသန(ဧည့်)၁၂၃၄၅၆', '14/PATHANA(E)123456'],
    ['၁၂/အလန(ပြု)၀၀၀၀၁၂', '12/AHLANA(P)000012'],
    [' ၁၂ / ဗဟန ( နိုင် ) ၁၀၀၀၀၁ ', '12/BAHANA(N)100001'],
    ['12/ဗဟန(N)100001', '12/BAHANA(N)100001'],
    ['၁၂/BAHANA(နိုင်)၁၀၀၀၀၁', '12/BAHANA(N)100001'],
  ])('%s → %s', (my, en) => {
    expect(conv(my)).toEqual({ ok: true, value: en });
  });

  it('explains what is wrong', () => {
    expect(conv('၁၂/ဗဟန(နိုင်)၁၂၃')).toMatchObject({ ok: false, error: expect.stringContaining('6 digits') });
    expect(conv('၁၂/ဗဟန(ဗဗ)၁၂၃၄၅၆')).toMatchObject({ ok: false, error: expect.stringContaining('Unknown card type') });
    expect(conv('၁၂/ဗိုဟန(နိုင်)၁၂၃၄၅၆')).toMatchObject({ ok: false, error: expect.stringContaining('not a township letter') });
    expect(conv('ဗဟန၁၂၃၄၅၆')).toMatchObject({ ok: false, error: expect.stringContaining('state/township(type)number') });
  });

  it('is accepted wherever an NRC is validated', () => {
    expect(nrcSchema.parse('၁၂/ဗဟန(နိုင်)၁၀၀၀၀၁')).toBe('12/BAHANA(N)100001');
    expect(nrcSchema.parse(' 12/bahana(n)100001 ')).toBe('12/BAHANA(N)100001');
    const bad = nrcSchema.safeParse('၁၂/ဗဟန(နိုင်)၁၂၃');
    expect(bad.success).toBe(false);
    expect(bad.error!.issues[0].message).toContain('6 digits');
  });
});

describe('Myanmar-script NRC through the API', () => {
  afterAll(() => mongoose.disconnect());

  it('stores the English form, looks up core banking, and finds the application by either script', async () => {
    await setupDb();
    const cbs = await as('officer1').get(`/api/core-banking/customers?nrc=${encodeURIComponent('၁၂/ဗဟန(နိုင်)၁၀၀၀၀၁')}`);
    expect(cbs.status).toBe(200);
    const created = await as('officer1').post('/api/applications', {
      applicant: {
        fullName: 'ဒေါ်အေးအေးမွန်', nrc: '၁၂/ဗဟန(နိုင်)၁၀၀၀၀၁', dateOfBirth: '1986-04-12', phone: '09420000001',
        employment: { employmentType: 'GOVERNMENT', employmentMonths: 84 }, declaredMonthlyIncome: 700_000,
      },
      requestedLimit: 3_000_000,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.applicant.nrc).toBe('12/BAHANA(N)100001');
    const byMy = await as('officer1').get(`/api/applications?q=${encodeURIComponent('၁၂/ဗဟန(နိုင်)၁၀၀၀၀၁')}`);
    expect(byMy.body.items.map((a: { _id: string }) => a._id)).toEqual([created.body._id]);
    const byName = await as('officer1').get(`/api/applications?q=${encodeURIComponent('အေးအေး')}`);
    expect(byName.body.total).toBe(1);
  });
});
