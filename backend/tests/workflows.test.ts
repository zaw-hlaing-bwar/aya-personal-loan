/**
 * Editable maker-checker workflows, end to end over HTTP (real MongoDB test database):
 * changing a workflow through a change request, routes chosen by amount, segment and rule
 * results, steps that need several checkers, two-step document verification and limit actions.
 */
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accountOf, as, createActiveLimit, eligibilityFields, employerId, setupDb, uploadRequired, verifyAll } from './helpers.js';

beforeAll(setupDb);
afterAll(() => mongoose.disconnect());

type Def = { key: string; name: string; routes: { name: string; when: unknown[]; makerRoles?: string[]; steps: unknown[] }[] };

async function active(key: string): Promise<Def & { version: number }> {
  const all = (await as('risk1').get('/api/workflows')).body as { key: string; version: number; definition: Def }[];
  const w = all.find((x) => x.key === key)!;
  return { ...w.definition, version: w.version };
}

/** Proposes a workflow as risk1 and has risk2 approve it. */
async function changeWorkflow(definition: Def) {
  const { version: _v, ...def } = definition as Def & { version?: number };
  const cr = await as('risk1').post('/api/change-requests', { entityType: 'WORKFLOW', action: 'UPDATE', payload: def, comment: 'test' });
  expect(cr.status, JSON.stringify(cr.body)).toBe(201);
  const ok = await as('risk2').post(`/api/change-requests/${cr.body._id}/approve`, { comment: 'ok' });
  expect(ok.body.status, JSON.stringify(ok.body)).toBe('APPROVED');
}

async function newApplication(o: { nrc: string; name: string; dob: string; employer: string; cif: string; income: number; requested: number; guarantorNrc: string }) {
  const c = await as('officer1').post('/api/applications', {
    applicant: {
      fullName: o.name, nrc: o.nrc, dateOfBirth: o.dob, phone: '09420000001', residenceYears: 6, dependents: 1,
      employment: { employerId: await employerId(o.employer), employmentType: 'SALARIED', position: 'Staff', employmentMonths: 60 },
      declaredMonthlyIncome: o.income, declaredMonthlyObligations: 0,
      ...eligibilityFields(accountOf(o.cif)),
    },
    requestedLimit: o.requested,
    tenorMonths: 24,
  });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  const id = c.body._id as string;
  await as('officer1').post(`/api/applications/${id}/guarantors`, {
    fullName: 'U Tin Maung', nrc: o.guarantorNrc, dateOfBirth: '1975-03-03', phone: '09430000001',
    relationship: 'Brother', occupation: 'Trader', monthlyIncome: 900_000,
  });
  await uploadRequired('officer1', id);
  return id;
}

describe('workflow catalogue and checks', () => {
  it('lists the three workflows, seeded as version 1', async () => {
    const r = await as('officer1').get('/api/workflows');
    expect(r.status).toBe(200);
    expect(r.body.map((w: { key: string; version: number }) => [w.key, w.version])).toEqual([
      ['APPLICATION_APPROVAL', 1], ['DOCUMENT_VERIFICATION', 1], ['LIMIT_ACTION', 1],
    ]);
    const cat = await as('risk1').get('/api/workflows/catalogue');
    expect(cat.body.ruleCodes.map((r: { code: string }) => r.code)).toContain('E04');
    expect(cat.body.facts.LIMIT_ACTION.map((f: { key: string }) => f.key)).toContain('changePct');
  });

  it('refuses unsafe or unclear workflows, for editors only', async () => {
    const def = await active('APPLICATION_APPROVAL');
    const { version: _v, ...bad } = structuredClone(def);
    bad.routes.at(-1)!.when = [{ fact: 'amount', operator: 'gt', value: 1 }];
    bad.routes[0].when = [{ fact: 'rule.NOPE', operator: 'eq', value: 'FAILED' }];
    (bad.routes[1].steps[0] as { approvals: number }).approvals = 6;
    const r = await as('risk1').post('/api/workflows/check', bad);
    expect(r.body.ok).toBe(false);
    expect(r.body.errors.map((e: { path: string }) => e.path)).toEqual(
      expect.arrayContaining([`routes.${bad.routes.length - 1}.when`, 'routes.1.steps.0.approvals']),
    );
    expect((await as('officer1').post('/api/workflows/check', bad)).status).toBe(403);

    const unknownRule = structuredClone(def) as Def;
    unknownRule.routes[0].when = [{ fact: 'rule.NOPE', operator: 'eq', value: 'FAILED' }];
    const r2 = await as('risk1').post('/api/workflows/check', unknownRule);
    // A rule that does not exist (yet) is a warning: the rule may be added in a later settings change.
    expect(r2.body.ok).toBe(true);
    expect(r2.body.warnings.map((e: { path: string }) => e.path)).toContain('routes.0.when.0.fact');
  });
});

describe('limit actions (default workflow)', () => {
  let limitId: string;
  beforeAll(async () => {
    ({ limit: { _id: limitId } } = await createActiveLimit({
      nrc: '12/BAHANA(N)100001', name: 'Daw Aye Aye Mon', dob: '1986-04-12', employerCode: 'GOV-MOE', guarantorNrc: '12/BAHANA(N)500001',
    }));
  });
  const limitNow = async () => (await as('cm1').get(`/api/credit-limits/${limitId}`)).body;

  it('a manual freeze applies at once; only the maker roles may request it', async () => {
    expect((await as('officer1').post(`/api/credit-limits/${limitId}/freeze`, { reason: 'test' })).status).toBe(403);
    const r = await as('cm1').post(`/api/credit-limits/${limitId}/freeze`, { reason: 'Salary stopped' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await limitNow()).status).toBe('FROZEN');
  });

  it('an unfreeze waits for a second person; the requester can withdraw it', async () => {
    let r = await as('cm1').post(`/api/credit-limits/${limitId}/unfreeze`, { reason: 'Salary resumed' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    let l = await limitNow();
    expect(l.status).toBe('FROZEN');
    expect(l.pendingAction).toMatchObject({ action: 'UNFREEZE', requestedBy: { name: 'Credit Manager One' } });
    expect((await as('cm1').get('/api/credit-limits?pendingAction=true')).body.map((x: { _id: string }) => x._id)).toContain(limitId);

    // The detail says what each person may do, so the screen shows only buttons that will work.
    const perms = async (user: string) => (await as(user).get(`/api/credit-limits/${limitId}`)).body.pendingActionPermissions;
    expect(await perms('cm1')).toEqual({ canDecide: false, cannotDecideReason: expect.stringMatching(/own request/), canWithdraw: true });
    expect(await perms('head1')).toEqual({ canDecide: true, cannotDecideReason: null, canWithdraw: false });
    expect(await perms('analyst1')).toMatchObject({ canDecide: false, canWithdraw: false });

    // One request at a time; the maker cannot approve; other roles cannot either.
    expect((await as('head1').post(`/api/credit-limits/${limitId}/unfreeze`, { reason: 'again' })).status).toBe(409);
    expect((await as('cm1').post(`/api/credit-limits/${limitId}/pending-action/approve`)).status).toBe(403);
    expect((await as('analyst1').post(`/api/credit-limits/${limitId}/pending-action/approve`)).status).toBe(403);

    expect((await as('head1').post(`/api/credit-limits/${limitId}/pending-action/withdraw`)).status).toBe(403);
    r = await as('cm1').post(`/api/credit-limits/${limitId}/pending-action/withdraw`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await limitNow()).pendingAction?.action).toBeUndefined();

    await as('cm1').post(`/api/credit-limits/${limitId}/unfreeze`, { reason: 'Salary resumed' });
    r = await as('head1').post(`/api/credit-limits/${limitId}/pending-action/reject`, { comment: 'Wait for next month' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    l = await limitNow();
    expect(l.status).toBe('FROZEN');
    expect(l.pendingAction?.action).toBeUndefined();

    await as('cm1').post(`/api/credit-limits/${limitId}/unfreeze`, { reason: 'Salary resumed twice' });
    r = await as('head1').post(`/api/credit-limits/${limitId}/pending-action/approve`, { comment: 'Checked' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await limitNow()).status).toBe('ACTIVE');
  });

  it('after an approved workflow change, a freeze needs two checkers', async () => {
    const def = await active('LIMIT_ACTION');
    const freeze = def.routes.find((r) => r.name.startsWith('Manual freeze'))!;
    freeze.name = 'Manual freeze (two checkers)';
    freeze.steps = [{ name: 'Two senior signatures', roles: ['CREDIT_HEAD', 'CREDIT_COMMITTEE'], approvals: 2 }];
    await changeWorkflow(def);
    expect((await active('LIMIT_ACTION')).version).toBe(2);

    await as('cm1').post(`/api/credit-limits/${limitId}/freeze`, { reason: 'Fraud report' });
    expect((await limitNow()).status).toBe('ACTIVE');
    let r = await as('head1').post(`/api/credit-limits/${limitId}/pending-action/approve`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await limitNow()).status).toBe('ACTIVE');
    // One person signs once.
    expect((await as('head1').post(`/api/credit-limits/${limitId}/pending-action/approve`)).status).toBe(403);
    r = await as('committee1').post(`/api/credit-limits/${limitId}/pending-action/approve`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const l = await limitNow();
    expect(l.status).toBe('FROZEN');
    expect(l.pendingAction?.action).toBeUndefined();
  });
});

describe('changing a workflow', () => {
  it('needs a second person; the old version is kept', async () => {
    const def = await active('APPLICATION_APPROVAL');
    const { version: _v, ...payload } = def;
    payload.name = 'Application approval (edited)';
    const cr = await as('risk1').post('/api/change-requests', { entityType: 'WORKFLOW', action: 'UPDATE', payload });
    expect(cr.status, JSON.stringify(cr.body)).toBe(201);
    expect((await as('officer1').post('/api/change-requests', { entityType: 'WORKFLOW', action: 'UPDATE', payload })).status).toBe(403);
    expect((await as('risk1').post(`/api/change-requests/${cr.body._id}/approve`)).status).toBe(403);
    expect((await as('risk1').get('/api/workflows')).body[0].pendingChange.requestNumber).toBe(cr.body.requestNumber);

    // One pending change per workflow at a time.
    const second = await as('risk1').post('/api/change-requests', { entityType: 'WORKFLOW', action: 'UPDATE', payload: { ...payload, name: 'Other edit' } });
    expect(second.status).toBe(409);
    expect((await as('risk2').post(`/api/change-requests/${cr.body._id}/approve`)).body.status).toBe('APPROVED');

    const versions = (await as('risk1').get('/api/workflows/APPLICATION_APPROVAL/versions')).body;
    expect(versions.map((v: { version: number; status: string }) => [v.version, v.status])).toEqual([[2, 'ACTIVE'], [1, 'SUPERSEDED']]);
    expect(versions[0].checker.name).toBe('Risk Admin Two');
  });
});

describe('application approval routes', () => {
  beforeAll(async () => {
    await changeWorkflow({
      key: 'APPLICATION_APPROVAL',
      name: 'Application approval',
      routes: [
        {
          name: 'Small payroll, clean history',
          when: [
            { fact: 'segment', operator: 'eq', value: 'PAYROLL' },
            { fact: 'amount', operator: 'lte', value: 3_000_000 },
            { fact: 'rule.PAST_DPD_30', operator: 'eq', value: 'PASSED' },
          ],
          steps: [{ name: 'Branch manager approval', roles: ['BRANCH_MANAGER'], approvals: 1, canReduceLimit: true }],
        },
        {
          name: 'Reduced offer',
          when: [{ fact: 'reducedOffer', operator: 'eq', value: true }],
          steps: [{ name: 'Two credit signatures', roles: ['CREDIT_MANAGER', 'CREDIT_HEAD'], approvals: 2 }],
        },
        {
          name: 'Everything else',
          when: [],
          steps: [
            { name: 'Analyst review', roles: ['CREDIT_ANALYST'], approvals: 1, canReduceLimit: true },
            { name: 'Committee approval', roles: ['CREDIT_COMMITTEE'], approvals: 1 },
          ],
        },
      ],
    });
  });

  it('a small payroll application with a clean history needs only the branch manager', async () => {
    const id = await newApplication({
      nrc: '12/MAYAKA(N)100009', name: 'Ko Aung Myo Min', dob: '1993-03-08', employer: 'MOU-GLT', cif: 'CIF0001009',
      income: 1_100_000, requested: 2_000_000, guarantorNrc: '12/MAYAKA(N)500009',
    });
    // Salary is paid into the AYAPay wallet.
    await as('officer1').patch(`/api/applications/${id}`, { applicant: { payrollAccountNo: '70001009001' } });
    const s = await as('officer1').post(`/api/applications/${id}/submit`);
    expect(s.body.status, JSON.stringify(s.body.error ?? s.body.assessment?.reasons)).toBe('PENDING_APPROVAL');
    expect(s.body.approval).toMatchObject({ tierName: 'Small payroll, clean history', workflowVersion: 3 });
    expect(s.body.approval.steps).toHaveLength(1);
    await verifyAll('bm1', id);
    const r = await as('bm1').post(`/api/applications/${id}/approval`, { action: 'APPROVE' });
    expect(r.body.status, JSON.stringify(r.body)).toBe('OFFERED');
  });

  it('a reduced offer needs two different credit signatures and cannot be lowered', async () => {
    // 2,400,000 salary: eligible 5 x 2.4M = 12M, capped at 10M; 12M requested.
    const id = await newApplication({
      nrc: '12/KAMAYA(N)100002', name: 'U Kyaw Zin Htet', dob: '1982-09-30', employer: 'MOU-GLT', cif: 'CIF0001002',
      income: 2_400_000, requested: 12_000_000, guarantorNrc: '12/KAMAYA(N)500002',
    });
    const s = await as('officer1').post(`/api/applications/${id}/submit`);
    expect(s.body.status, JSON.stringify(s.body.error ?? s.body.assessment?.reasons)).toBe('PENDING_APPROVAL');
    expect(s.body.assessment.limit.reducedOffer).toBe(true);
    expect(s.body.approval.tierName).toBe('Reduced offer');
    expect(s.body.approval.steps[0]).toMatchObject({ approvalsRequired: 2, roles: ['CREDIT_MANAGER', 'CREDIT_HEAD'] });
    await verifyAll('bm1', id);

    const proposed = s.body.approval.proposedLimit as number;
    expect((await as('cm1').post(`/api/applications/${id}/approval`, { action: 'APPROVE', approvedLimit: proposed - 1_000_000, comment: 'Lower' })).status).toBe(400);
    let r = await as('cm1').post(`/api/applications/${id}/approval`, { action: 'APPROVE', comment: 'First signature' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.status).toBe('PENDING_APPROVAL');
    expect(r.body.approval.steps[0].approvals).toHaveLength(1);
    expect((await as('cm1').post(`/api/applications/${id}/approval`, { action: 'APPROVE' })).status).toBe(403);
    expect((await as('bm1').post(`/api/applications/${id}/approval`, { action: 'APPROVE' })).status).toBe(403);
    r = await as('head1').post(`/api/applications/${id}/approval`, { action: 'APPROVE' });
    expect(r.body.status, JSON.stringify(r.body)).toBe('OFFERED');
    expect(r.body.offer.limit).toBe(proposed);
  });

  it('previews which route recent applications would take under a proposed change', async () => {
    const def = await active('APPLICATION_APPROVAL');
    const { version: _v, ...proposed } = structuredClone(def);
    proposed.routes[0].when = [{ fact: 'amount', operator: 'lte', value: 1_000_000 }];
    const r = await as('risk1').post('/api/workflows/APPLICATION_APPROVAL/preview', { definition: proposed, days: 30 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // The 3,000,000 and 2,000,000 payroll applications move to the catch-all route; the reduced offer stays.
    expect(r.body).toMatchObject({ cases: 3, moved: 2 });
    expect(r.body.routes).toEqual(expect.arrayContaining([
      { name: 'Small payroll, clean history', before: 2, after: 0 },
      { name: 'Reduced offer', before: 1, after: 1 },
      { name: 'Everything else', before: 0, after: 2 },
    ]));
    expect((await active('APPLICATION_APPROVAL')).routes[0].when).toHaveLength(3); // nothing saved
  });
});

describe('document verification routes', () => {
  beforeAll(async () => {
    await changeWorkflow({
      key: 'DOCUMENT_VERIFICATION',
      name: 'Document verification',
      routes: [
        {
          name: 'HR letter: two checks',
          when: [{ fact: 'documentType', operator: 'eq', value: 'HR_LETTER' }],
          steps: [
            { name: 'Branch check', roles: ['BRANCH_MANAGER'], approvals: 1 },
            { name: 'Credit check', roles: ['CREDIT_ANALYST'], approvals: 1 },
          ],
        },
        { name: 'Other documents', when: [], steps: [{ name: 'Verify', roles: ['BRANCH_MANAGER', 'CREDIT_ANALYST'], approvals: 1 }] },
      ],
    });
  });

  it('an HR letter is verified in two steps by two different people; the uploader never verifies', async () => {
    const id = await newApplication({
      nrc: '12/SAKHANA(N)100010', name: 'Ma Hnin Wai Phyo', dob: '1997-08-21', employer: 'GOV-MOE', cif: 'CIF0001010',
      income: 520_000, requested: 1_000_000, guarantorNrc: '12/SAKHANA(N)500010',
    });
    const app = (await as('officer1').get(`/api/applications/${id}`)).body;
    const hr = app.documents.find((d: { type: string }) => d.type === 'HR_LETTER');
    const nrc = app.documents.find((d: { type: string }) => d.type === 'NRC_FRONT');
    expect(hr.verification).toMatchObject({ routeName: 'HR letter: two checks', currentStep: 0 });
    expect(hr.verification.steps).toHaveLength(2);
    expect(nrc.verification.routeName).toBe('Other documents');

    const verify = (user: string, docId: string) =>
      as(user).post(`/api/applications/${id}/documents/${docId}/verify`, { status: 'VERIFIED' });
    expect((await verify('officer1', hr._id)).status).toBe(403);
    expect((await verify('analyst1', hr._id)).status).toBe(403); // not the branch step
    let r = await verify('bm1', hr._id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    let doc = r.body.documents.find((d: { _id: string }) => d._id === hr._id);
    expect(doc).toMatchObject({ status: 'PENDING', verification: { currentStep: 1 } });
    expect((await verify('bm1', hr._id)).status).toBe(403);
    r = await verify('analyst1', hr._id);
    doc = r.body.documents.find((d: { _id: string }) => d._id === hr._id);
    expect(doc.status).toBe('VERIFIED');
  });
});
