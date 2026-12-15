import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { as, createActiveLimit, setupDb } from './helpers.js';
import { Application } from '../src/models/Application.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { CreditLimit } from '../src/models/CreditLimit.js';
import { PortfolioSnapshot } from '../src/models/PortfolioSnapshot.js';
import { csvCell, mmtDay, mmtMonth, mmtMonthStart, monthKeys, takeSnapshot } from '../src/modules/reports/portfolio.service.js';

describe('Myanmar-time helpers and CSV cells', () => {
  it('uses Myanmar dates (UTC+06:30)', () => {
    expect(mmtDay(new Date('2026-12-31T17:29:00Z'))).toBe('2026-12-31');
    expect(mmtDay(new Date('2026-12-31T17:30:00Z'))).toBe('2027-01-01');
    expect(mmtMonth(new Date('2026-11-30T18:00:00Z'))).toBe('2026-12');
    expect(mmtMonthStart(new Date('2026-12-15T10:00:00Z'), 0).toISOString()).toBe('2026-11-30T17:30:00.000Z');
    expect(monthKeys(new Date('2026-02-10T00:00:00Z'), 3)).toEqual(['2025-12', '2026-01', '2026-02']);
  });

  it('quotes and defuses spreadsheet formulas', () => {
    expect(csvCell('Golden Lotus, Ltd.')).toBe('"Golden Lotus, Ltd."');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('-5')).toBe("'-5");
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(null)).toBe('');
  });
});

describe('portfolio reports', () => {
  let limitA: { _id: string; approvedLimit: number };
  let limitB: { _id: string; approvedLimit: number };
  let appB: string;

  beforeAll(async () => {
    await setupDb();
    ({ limit: limitA } = await createActiveLimit({ name: 'Daw Report A', nrc: '12/BAHANA(N)100001', dob: '1986-04-12', employerCode: 'GOV-MOE', guarantorNrc: '12/BAHANA(N)400001' }));
    ({ limit: limitB, applicationId: appB } = await createActiveLimit({ name: 'U Report B', nrc: '12/KAMAYA(N)100002', dob: '1982-09-30', employerCode: 'MOU-GLT', guarantorNrc: '12/KAMAYA(N)400002', requestedLimit: 4_000_000, declaredIncome: 2_400_000 }));
    // Simulate drawdowns reported by servicing, and a second branch.
    await CreditLimit.updateOne({ _id: limitA._id }, { availableLimit: limitA.approvedLimit - 1_000_000 });
    await CreditLimit.updateOne({ _id: limitB._id }, { availableLimit: 0 });
    await Application.updateOne({ _id: appB }, { 'maker.branchCode': 'MDY01' });
  });
  afterAll(() => mongoose.disconnect());

  it('totals the live book, with utilisation and breakdowns', async () => {
    const r = await as('head1').get('/api/reports/portfolio');
    expect(r.status).toBe(200);
    const approved = limitA.approvedLimit + limitB.approvedLimit;
    expect(r.body.branch).toBeNull();
    expect(r.body.total).toMatchObject({ count: 2, approved, drawn: 1_000_000 + limitB.approvedLimit });
    expect(r.body.byBranch.map((b: { key: string }) => b.key).sort()).toEqual(['MDY01', 'YGN01']);
    expect(r.body.byEmployerTier.map((b: { key: string }) => b.key).sort()).toEqual(['GOVERNMENT', 'MOU_PARTNER']);
    const bands = Object.fromEntries(r.body.utilisation.map((u: { key: string; count: number }) => [u.key, u.count]));
    expect(bands['75–100%']).toBe(1);
    expect(Object.values(bands).reduce((a, b) => (a as number) + (b as number), 0)).toBe(2);
  });

  it('limits branch staff to their own branch', async () => {
    const r = await as('bm1').get('/api/reports/portfolio');
    expect(r.body.branch).toBe('YGN01');
    expect(r.body.total).toMatchObject({ count: 1, approved: limitA.approvedLimit });
    const flow = await as('officer1').get('/api/reports/flow?months=1');
    expect(flow.body.months[0].approved).toBe(1);
  });

  it('counts applications and decisions by month', async () => {
    const r = await as('head1').get('/api/reports/flow?months=2');
    expect(r.status).toBe(200);
    expect(r.body.months).toHaveLength(2);
    const now = r.body.months[1];
    expect(now).toMatchObject({ month: mmtMonth(new Date()), submitted: 2, approved: 2, declined: 0, approvalRatePct: 100, offersAccepted: 2 });
    expect(now.approvedAmount).toBe(limitA.approvedLimit + limitB.approvedLimit);
    expect(r.body.bySegment.length).toBeGreaterThan(0);
  });

  it('keeps one snapshot per day and reports the trend', async () => {
    await takeSnapshot();
    await takeSnapshot();
    expect(await PortfolioSnapshot.countDocuments()).toBe(1);
    const all = await as('head1').get('/api/reports/trend?days=30');
    expect(all.body).toEqual([{ date: mmtDay(new Date()), count: 2, approved: limitA.approvedLimit + limitB.approvedLimit, drawn: 1_000_000 + limitB.approvedLimit }]);
    const branch = await as('bm1').get('/api/reports/trend?days=30');
    expect(branch.body[0]).toMatchObject({ count: 1, approved: limitA.approvedLimit });
  });

  it('exports CSV to managers and head office only, scoped and audited', async () => {
    expect((await as('officer1').get('/api/reports/export/limits.csv')).status).toBe(403);
    const head = await as('head1').get('/api/reports/export/limits.csv');
    expect(head.status).toBe(200);
    expect(head.headers['content-type']).toContain('text/csv');
    const lines = head.text.trim().split('\r\n');
    expect(lines[0].replace(/^\uFEFF/, '').startsWith('Limit,Application,Customer,NRC,Branch')).toBe(true);
    expect(lines).toHaveLength(3);
    const bm = await as('bm1').get('/api/reports/export/limits.csv');
    expect(bm.text.trim().split('\r\n')).toHaveLength(2);
    expect(bm.text).not.toContain('U Report B');

    const today = mmtDay(new Date());
    const apps = await as('head1').get(`/api/reports/export/applications.csv?from=${today}&to=${today}`);
    expect(apps.text.trim().split('\r\n')).toHaveLength(3);
    expect((await as('head1').get('/api/reports/export/applications.csv?from=2026-12-10&to=2026-01-01')).status).toBe(400);
    expect(await AuditLog.countDocuments({ action: 'REPORT_EXPORTED' })).toBe(3);
  });

  it('reports review outcomes', async () => {
    await as('analyst1').post(`/api/credit-limits/${limitA._id}/review`);
    const r = await as('head1').get('/api/reports/reviews?months=1');
    expect(r.status).toBe(200);
    expect(r.body.reviews).toBe(1);
    expect(r.body.recommended[0].count).toBe(1);
  });
});
