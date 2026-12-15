/**
 * Loads DEMO data into a development database by driving the real services
 * (create → guarantors → documents → submit → verify → approve → accept → review),
 * so every record is what users would produce through the UI. Where a scenario needs
 * time to have passed (old limits, drawdowns), dates and amounts are adjusted directly.
 *
 * Run after `npm run seed`. Refuses to run if the database already has applications,
 * and refuses to run in production.
 */
import { pathToFileURL } from 'node:url';
import { connectDb, disconnectDb } from '../config/db.js';
import { env } from '../config/env.js';
import type { Actor } from '../common/actor.js';
import { SYSTEM_ACTOR } from '../common/actor.js';
import { parse } from '../common/validate.js';
import { Application } from '../models/Application.js';
import { CreditLimit } from '../models/CreditLimit.js';
import { Employer } from '../models/Employer.js';
import { User } from '../models/User.js';
import {
  addDocument,
  addGuarantor,
  checklistFor,
  createApplication,
  createApplicationSchema,
  guarantorSchema,
  submitApplication,
  verifyDocument,
} from '../modules/applications/applications.service.js';
import { actOnApproval } from '../modules/approvals/approvals.service.js';
import { acceptOffer } from '../modules/creditLimits/creditLimits.service.js';
import { createChangeRequest, decideChangeRequest } from '../modules/changeRequests/changeRequests.service.js';
import { getActiveConfig } from '../modules/config/config.service.js';
import { runReview } from '../modules/reviews/reviews.service.js';
import { createBatch } from '../modules/eligibility/eligibility.service.js';
import { generateProfiles } from '../modules/eligibility/generator.js';
import { getActiveWorkflow } from '../modules/workflows/workflow.service.js';

// A 1×1 PNG stands in for scanned documents.
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c80000000049454e44ae426082', 'hex');
const USER_BY_ROLE: Record<string, string> = {
  BRANCH_MANAGER: 'bm1', CREDIT_ANALYST: 'analyst1', CREDIT_MANAGER: 'cm1', CREDIT_HEAD: 'head1', CREDIT_COMMITTEE: 'committee1',
};

const actors: Record<string, Actor> = {};
async function loadActors() {
  for (const u of await User.find().lean()) {
    actors[u.username] = { userId: String(u._id), username: u.username, fullName: u.fullName, roles: u.roles, branchCode: u.branchCode ?? undefined };
  }
  for (const needed of ['officer1', 'bm1', 'analyst1', 'cm1', 'head1', 'committee1', 'risk1', 'risk2']) {
    if (!actors[needed]) throw new Error(`User ${needed} missing: run "npm run seed" first`);
  }
}

const monthsAgo = (n: number) => { const d = new Date(); d.setMonth(d.getMonth() - n); return d; };
const daysFromNow = (n: number) => new Date(Date.now() + n * 86_400_000);

interface Scenario {
  nrc: string;
  name: string;
  dob: string;
  gender: 'M' | 'F';
  phone: string;
  employerCode?: string;
  employerName?: string;
  employmentType: 'SALARIED' | 'GOVERNMENT' | 'SELF_EMPLOYED';
  position: string;
  employmentMonths: number;
  /** Mock core-banking customer number: the payroll account is that customer's bank account unless `payrollAccountNo` is given. */
  cif: string;
  payrollAccountNo?: string;
  tenorMonths?: number;
  income: number;
  documentedIncome?: number;
  obligations?: number;
  requested: number;
  purpose: string;
  township: string;
  guarantor: { name: string; nrc: string; dob: string; relationship: string; income: number; occupation: string };
}

async function draft(s: Scenario) {
  const officer = actors.officer1;
  const employer = s.employerCode ? await Employer.findOne({ code: s.employerCode }).lean() : null;
  const app = await createApplication(
    officer,
    parse(createApplicationSchema, {
      applicant: {
        fullName: s.name, nrc: s.nrc, dateOfBirth: s.dob, gender: s.gender, maritalStatus: 'MARRIED', phone: s.phone,
        address: { line: 'No. 12, Bogyoke Road', township: s.township, region: 'Yangon' }, residenceYears: 7, dependents: 2,
        employment: {
          employerId: employer ? String(employer._id) : undefined,
          employerName: employer?.name ?? s.employerName,
          employmentType: s.employmentType, position: s.position, employmentMonths: s.employmentMonths,
        },
        declaredMonthlyIncome: s.income, declaredMonthlyObligations: s.obligations ?? 0,
        documentedMonthlyIncome: s.documentedIncome,
        payrollAccountNo: s.payrollAccountNo ?? `00${s.cif.slice(3)}01`,
        mobileRegisteredOwnName: true,
        hrLetterDate: daysFromNow(-12).toISOString().slice(0, 10),
      },
      requestedLimit: s.requested,
      tenorMonths: s.tenorMonths ?? 24,
      purpose: s.purpose,
    }),
  );
  const id = String(app._id);
  const g = s.guarantor;
  await addGuarantor(
    officer,
    id,
    parse(guarantorSchema, {
      fullName: g.name, nrc: g.nrc, dateOfBirth: g.dob, phone: '09450000000', relationship: g.relationship,
      occupation: g.occupation, monthlyIncome: g.income, address: { township: s.township },
    }),
  );
  return id;
}

async function uploadRequired(id: string) {
  const app = await Application.findById(id);
  const { items } = await checklistFor(app!);
  for (const item of items.filter((i) => i.required && !i.uploaded)) {
    await addDocument(
      actors.officer1,
      id,
      { type: item.type, owner: item.owner, guarantorId: item.guarantorId },
      { buffer: PNG, originalname: `${item.type.toLowerCase()}.png`, mimetype: 'image/png', size: PNG.length },
    );
  }
}

async function verifyAll(id: string) {
  const app = await Application.findById(id);
  for (const d of app!.documents.filter((x) => x.status === 'PENDING')) {
    await verifyDocument(actors.bm1, id, String(d._id), { status: 'VERIFIED' });
  }
}

/** Approves the next `count` steps (all when omitted). */
async function approveSteps(id: string, count?: number) {
  await verifyAll(id);
  let app = await Application.findById(id);
  const steps = app!.approval!.steps;
  const upto = count === undefined ? steps.length : Math.min(count, steps.length);
  for (let i = app!.approval!.currentStep ?? 0; i < upto; i++) {
    // A step may need several people: sign with a different user of each allowed role.
    const signers = (steps[i].roles?.length ? steps[i].roles : [steps[i].role!]).map((r) => USER_BY_ROLE[r]).filter(Boolean);
    for (let n = 0; n < (steps[i].approvalsRequired ?? 1); n++) {
      app = await actOnApproval(actors[signers[n]], id, { action: 'APPROVE', comment: i === 0 ? 'Customer known to the branch' : undefined });
    }
  }
  return app!;
}

async function toActiveLimit(s: Scenario) {
  const id = await draft(s);
  await uploadRequired(id);
  const submitted = await submitApplication(actors.officer1, id);
  if (submitted.status !== 'PENDING_APPROVAL') throw new Error(`${s.name}: expected PENDING_APPROVAL, got ${submitted.status}`);
  await approveSteps(id);
  const { creditLimit } = await acceptOffer(actors.officer1, id, { method: 'SIGNATURE' });
  return creditLimit;
}

const G = (name: string, nrc: string, relationship = 'Sibling', income = 900_000) => ({
  name, nrc, dob: '1976-05-05', relationship, income, occupation: 'Trader',
});

/** Loads the demo scenarios into the connected, seeded database. Returns false if it already has applications. */
export async function loadDemoData(log: (s: string) => void = (s) => console.log(`  ✓ ${s}`)): Promise<boolean> {
  if (env.isProd) throw new Error('Refusing to load demo data in production');
  if (await Application.exists({})) return false;
  await getActiveConfig(); // fails clearly if not seeded
  await loadActors();

  // 1. Active limit, due for renewal (expires in 30 days, 1,000,000 drawn).
  const teacher = await toActiveLimit({
    nrc: '12/BAHANA(N)100001', name: 'Daw Aye Aye Mon', dob: '1986-04-12', gender: 'F', phone: '09420000001',
    employerCode: 'GOV-MOE', employmentType: 'GOVERNMENT', position: 'Senior teacher', employmentMonths: 120, cif: 'CIF0001001',
    income: 650_000, requested: 3_000_000, purpose: 'Home repair', township: 'Bahan',
    guarantor: G('U Tin Maung', '12/BAHANA(N)200001', 'Brother'),
  });
  await CreditLimit.updateOne(
    { _id: teacher._id },
    { validFrom: monthsAgo(11), expiryDate: daysFromNow(30), availableLimit: teacher.approvedLimit - 1_000_000 },
  );
  log(`${teacher.limitNumber} Daw Aye Aye Mon: active, due for renewal (expires in 30 days)`);

  // 2. Active limit 8 months on book with spare capacity: review recommends an INCREASE.
  const highEarner = await toActiveLimit({
    nrc: '12/KAMAYA(N)100002', name: 'U Kyaw Zin Htet', dob: '1982-09-30', gender: 'M', phone: '09420000002',
    employerCode: 'MOU-GLT', employmentType: 'SALARIED', position: 'Finance manager', employmentMonths: 96, cif: 'CIF0001002',
    income: 2_400_000, requested: 6_000_000, purpose: 'Education', township: 'Kamayut',
    guarantor: G('Daw Khin Myo', '12/KAMAYA(N)200002', 'Spouse', 1_200_000),
  });
  await CreditLimit.updateOne({ _id: highEarner._id }, { validFrom: monthsAgo(8), expiryDate: daysFromNow(120), availableLimit: highEarner.approvedLimit - 2_500_000 });
  const incReview = await runReview((await CreditLimit.findById(highEarner._id))!, 'SCHEDULED', SYSTEM_ACTOR);
  log(`${highEarner.limitNumber} U Kyaw Zin Htet: review ${incReview.reviewNumber} recommends ${incReview.recommendation?.action} (waiting for analyst)`);

  // 3. Active limit (AYAPay payroll), customer then added to the negative list: review auto-freezes it.
  const wallet = await toActiveLimit({
    nrc: '12/MAYAKA(N)100009', name: 'Ko Aung Myo Min', dob: '1993-03-08', gender: 'M', phone: '09420000009',
    employerCode: 'MOU-GLT', employmentType: 'SALARIED', position: 'Sales lead', employmentMonths: 40, cif: 'CIF0001009',
    payrollAccountNo: '70001009001', income: 1_100_000, requested: 4_000_000, purpose: 'Working capital', township: 'Mayangone',
    guarantor: G('U Myo Win', '12/MAYAKA(N)200009', 'Father'),
  });
  await CreditLimit.updateOne({ _id: wallet._id }, { validFrom: monthsAgo(4) });
  const neg = await createChangeRequest(actors.risk1, {
    entityType: 'NEGATIVE_LIST', action: 'CREATE',
    payload: { nrc: '12/MAYAKA(N)100009', name: 'Ko Aung Myo Min', category: 'FRAUD', reason: 'DEMO: suspected document fraud reported by another branch' },
    comment: 'Reported by Mandalay branch',
  });
  await decideChangeRequest(actors.risk2, String(neg._id), 'APPROVE', 'Confirmed with branch');
  const frzReview = await runReview((await CreditLimit.findById(wallet._id))!, 'SCHEDULED', SYSTEM_ACTOR);
  log(`${wallet.limitNumber} Ko Aung Myo Min: on negative list, review ${frzReview.reviewNumber} froze the limit automatically`);

  // 4. Reduced offer issued, waiting for the customer (payroll moved from AYA Bank to AYAPay last month).
  const reduced = await draft({
    nrc: '12/SAKHANA(N)100010', name: 'Ma Hnin Wai Phyo', dob: '1997-08-21', gender: 'F', phone: '09420000010',
    employerCode: 'GOV-MOE', employmentType: 'GOVERNMENT', position: 'Teacher', employmentMonths: 36, cif: 'CIF0001010',
    payrollAccountNo: '70001010001', income: 520_000, requested: 4_000_000, purpose: 'Wedding', township: 'Sanchaung',
    guarantor: G('U Than Htike', '12/SAKHANA(N)200010', 'Uncle', 1_000_000),
  });
  await uploadRequired(reduced);
  await submitApplication(actors.officer1, reduced);
  await approveSteps(reduced);
  log('Ma Hnin Wai Phyo: reduced offer (eligible amount below the request), waiting for customer acceptance');

  // 5. Referred case part-way through approval (branch manager approved; credit analyst next).
  const refer = await draft({
    nrc: '9/MAHTANA(N)100012', name: 'U Ye Lin Aung', dob: '1989-05-17', gender: 'M', phone: '09420000012',
    employerCode: 'MOU-SMM', employmentType: 'SALARIED', position: 'Line supervisor', employmentMonths: 30, cif: 'CIF0001012',
    income: 800_000, requested: 3_000_000, purpose: 'Medical', township: 'Mahar Aung Myay',
    guarantor: G('Daw Mya Mya', '9/MAHTANA(N)200012', 'Mother', 600_000),
  });
  await uploadRequired(refer);
  await submitApplication(actors.officer1, refer);
  await approveSteps(refer, 1);
  log('U Ye Lin Aung: referred (card 40 days late this year), waiting at step 2 (credit analyst)');

  // 6. Submitted, waiting for the branch manager (documents not yet verified).
  const fresh = await draft({
    nrc: '12/LAMANA(N)100011', name: 'Daw Hnin Wai', dob: '1991-08-08', gender: 'F', phone: '09420000011',
    employerCode: 'GOV-MOH', employmentType: 'GOVERNMENT', position: 'Nurse', employmentMonths: 54, cif: 'CIF0001011',
    income: 550_000, requested: 2_000_000, purpose: 'Motorbike', township: 'Lanmadaw',
    guarantor: G('U Soe Naing', '12/LAMANA(N)200011', 'Husband', 700_000),
  });
  await uploadRequired(fresh);
  await submitApplication(actors.officer1, fresh);
  log('Daw Hnin Wai: submitted, waiting for branch manager (documents to verify)');

  // 7. Automatically declined (currently 45 days overdue at the bank).
  const ko = await draft({
    nrc: '12/THAKATA(N)100005', name: 'U Hla Myint', dob: '1978-11-11', gender: 'M', phone: '09420000005',
    employerName: 'Self-employed', employmentType: 'SELF_EMPLOYED', position: 'Shop owner', employmentMonths: 100, cif: 'CIF0001005',
    income: 1_000_000, requested: 5_000_000, purpose: 'Stock', township: 'Thaketa',
    guarantor: G('U Kyaw Kyaw', '12/THAKATA(N)200005', 'Friend'),
  });
  await uploadRequired(ko);
  await submitApplication(actors.officer1, ko);
  log('U Hla Myint: auto-declined (R04 no AYA payroll, R10 45 days overdue)');

  // 8. Draft with documents missing (new to bank, account only 3 months old).
  await draft({
    nrc: '14/PATHANA(N)100008', name: 'Ma Su Su Hlaing', dob: '1996-06-15', gender: 'F', phone: '09420000008',
    employerName: 'Garment factory', employmentType: 'SALARIED', position: 'Quality checker', employmentMonths: 18, cif: 'CIF0001008',
    income: 700_000, requested: 1_500_000, purpose: 'Family', township: 'Pathein',
    guarantor: G('U Aung Than', '14/PATHANA(N)200008', 'Father', 500_000),
  });
  log('Ma Su Su Hlaing: draft, documents still to upload');

  // 9. Configuration change waiting for a checker.
  const { params } = await getActiveConfig();
  const proposed = structuredClone(params);
  proposed.eligibility.maxInstalmentPctOfSalary = 35;
  await createChangeRequest(actors.risk1, {
    entityType: 'PRODUCT_CONFIG', action: 'UPDATE', payload: proposed,
    comment: 'DEMO: lower the E14 instalment ceiling from 40% to 35% of salary',
  });
  log('Change request: E14 instalment ceiling 40% → 35% (waiting for risk2 or head1)');

  // 10. Workflow change waiting for a checker: reduced offers need two credit signatures.
  const wf = (await getActiveWorkflow('APPLICATION_APPROVAL')).definition;
  const wfProposed = structuredClone(wf);
  wfProposed.routes.unshift({
    name: 'Reduced offer',
    when: [{ fact: 'reducedOffer', operator: 'eq', value: true }],
    steps: [
      { name: 'Branch manager review', roles: ['BRANCH_MANAGER'], approvals: 1, canReduceLimit: true },
      { name: 'Two credit signatures', roles: ['CREDIT_MANAGER', 'CREDIT_HEAD'], approvals: 2, canReduceLimit: true },
    ],
  });
  await createChangeRequest(actors.risk1, {
    entityType: 'WORKFLOW', action: 'UPDATE', payload: wfProposed,
    comment: 'DEMO: reduced offers need two credit signatures',
  });
  log('Change request: application approval workflow, new "Reduced offer" route (waiting for risk2 or head1)');

  // 11. Eligibility batch: the generated 500-profile test data (TC01–TC22 included).
  const batch = await createBatch(actors.risk1, { name: 'Generated test data (500 profiles)', source: 'GENERATED', profiles: generateProfiles(params) });
  log(`Eligibility batch ${batch.batchNumber}: ${batch.summary?.eligible} eligible, ${batch.summary?.notEligible} not eligible`);
  return true;
}

async function main() {
  await connectDb();
  try {
    console.log('Loading demo data…');
    if (!(await loadDemoData())) {
      console.log('The database already has applications, so demo data was not loaded (it only loads into an empty database).');
      return;
    }
    console.log('Done. Sign in at http://localhost:5173 (password Password123).');
  } finally {
    await disconnectDb();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
