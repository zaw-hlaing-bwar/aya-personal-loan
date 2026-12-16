import { afterAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { phoneSchema } from '../src/common/validate.js';
import { as, setupDb } from './helpers.js';

describe('core banking look-up by mobile number', () => {
  afterAll(() => mongoose.disconnect());

  it('normalises numbers to the 09… form AYAPay stores', () => {
    expect(phoneSchema.parse('09420000001')).toBe('09420000001');
    expect(phoneSchema.parse('+95 9 420 000 001')).toBe('09420000001');
    expect(phoneSchema.parse('959-420000001')).toBe('09420000001');
    expect(phoneSchema.safeParse('12/BAHANA(N)100001').success).toBe(false);
  });

  it('returns the customer, NRC included, for a known phone and 404 otherwise', async () => {
    await setupDb();
    const found = await as('officer1').get(`/api/core-banking/customers?phone=${encodeURIComponent('+959420000001')}`);
    expect(found.status, JSON.stringify(found.body)).toBe(200);
    expect(found.body).toMatchObject({ phone: '09420000001', nrc: '12/BAHANA(N)100001' });

    expect((await as('officer1').get('/api/core-banking/customers?phone=09499999999')).status).toBe(404);
    expect((await as('officer1').get(`/api/core-banking/customers?nrc=${encodeURIComponent('12/BAHANA(N)100001')}`)).status).toBe(400);
  });
});
