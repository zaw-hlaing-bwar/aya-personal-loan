/**
 * Seeds a development database: users for every role, the employer master,
 * and product configuration v1. Safe to re-run: existing records are kept.
 * The negative list starts empty (no existing data), as agreed.
 */
import bcrypt from 'bcryptjs';
import { connectDb, disconnectDb } from '../config/db.js';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { Employer } from '../models/Employer.js';
import { ProductConfig } from '../models/ProductConfig.js';
import { defaultProductParams } from '../modules/config/defaultProductConfig.js';
import { productParamsSchema } from '../modules/config/productConfig.schema.js';
import { seedWorkflows } from '../modules/workflows/workflow.service.js';

export const DEMO_PASSWORD = 'Password123';

export const DEMO_USERS = [
  { username: 'admin', fullName: 'System Administrator', roles: ['ADMIN'], branchCode: 'HO' },
  { username: 'officer1', fullName: 'Branch Officer One', roles: ['BRANCH_OFFICER'], branchCode: 'YGN01' },
  { username: 'officer2', fullName: 'Branch Officer Two', roles: ['BRANCH_OFFICER'], branchCode: 'YGN01' },
  { username: 'bm1', fullName: 'Branch Manager One', roles: ['BRANCH_MANAGER'], branchCode: 'YGN01' },
  { username: 'analyst1', fullName: 'Credit Analyst One', roles: ['CREDIT_ANALYST'], branchCode: 'HO' },
  { username: 'cm1', fullName: 'Credit Manager One', roles: ['CREDIT_MANAGER'], branchCode: 'HO' },
  { username: 'head1', fullName: 'Head of Credit', roles: ['CREDIT_HEAD'], branchCode: 'HO' },
  { username: 'committee1', fullName: 'Credit Committee Chair', roles: ['CREDIT_COMMITTEE'], branchCode: 'HO' },
  { username: 'risk1', fullName: 'Risk Admin One', roles: ['RISK_ADMIN'], branchCode: 'HO' },
  { username: 'risk2', fullName: 'Risk Admin Two', roles: ['RISK_ADMIN'], branchCode: 'HO' },
] as const;

const EMPLOYERS = [
  { code: 'GOV-MOE', name: 'Ministry of Education', tier: 'GOVERNMENT', isPayrollPartner: true, exposureCap: null },
  { code: 'GOV-MOH', name: 'Ministry of Health', tier: 'GOVERNMENT', isPayrollPartner: true, exposureCap: null },
  { code: 'MOU-GLT', name: 'Golden Lotus Trading Co., Ltd.', tier: 'MOU_PARTNER', isPayrollPartner: true, exposureCap: 500_000_000 },
  { code: 'MOU-SMM', name: 'Shwe Myint Mo Manufacturing', tier: 'MOU_PARTNER', isPayrollPartner: true, exposureCap: 200_000_000 },
  { code: 'LST-YEH', name: 'Yadanar Energy Holdings (listed)', tier: 'LISTED', isPayrollPartner: false, exposureCap: 300_000_000 },
  { code: 'SME-RBC', name: 'Royal Bagan Construction', tier: 'SME', isPayrollPartner: false, exposureCap: 50_000_000 },
] as const;

export async function seed() {
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  for (const u of DEMO_USERS) {
    await User.updateOne({ username: u.username }, { $setOnInsert: { ...u, passwordHash: hash, active: true } }, { upsert: true });
  }
  for (const e of EMPLOYERS) {
    await Employer.updateOne({ code: e.code }, { $setOnInsert: { ...e, active: true } }, { upsert: true });
  }
  if (!(await ProductConfig.exists({ productCode: 'PL' }))) {
    await ProductConfig.create({
      productCode: 'PL',
      version: 1,
      status: 'ACTIVE',
      params: productParamsSchema.parse(defaultProductParams),
      maker: { userId: 'SYSTEM', name: 'Initial seed' },
      checker: { userId: 'SYSTEM', name: 'Initial seed' },
    });
  }
  await seedWorkflows();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (env.isProd) {
    console.error('Refusing to seed demo users in production');
    process.exit(1);
  }
  await connectDb();
  await seed();
  console.log(`Seeded. Users: ${DEMO_USERS.map((u) => u.username).join(', ')} (password: ${DEMO_PASSWORD})`);
  await disconnectDb();
}
