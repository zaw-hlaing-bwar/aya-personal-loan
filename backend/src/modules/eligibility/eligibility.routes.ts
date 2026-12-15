import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { badRequest } from '../../common/errors.js';
import type { Role } from '../../common/roles.js';
import { parse } from '../../common/validate.js';
import { requireRoles } from '../../middleware/auth.js';
import { EligibilityBatch, EligibilityResult } from '../../models/EligibilityBatch.js';
import { runEligibility } from '../assessment/eligibility.js';
import { getActiveConfig } from '../config/config.service.js';
import { createBatch, exportBatch, loadBatch, rerunBatch, toResult } from './eligibility.service.js';
import { generateProfiles, PROFILE_MIX } from './generator.js';
import { profileToInput, type EligibilityProfile } from './profile.js';
import { readProfiles, writeProfiles } from './workbook.js';

export const eligibilityRouter = Router();

/** Who may run eligibility batches and see their results (all test data, no real customers). */
export const ELIGIBILITY_ROLES: Role[] = ['RISK_ADMIN', 'ADMIN', 'CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD'];

const XLSX_MIME = ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'];
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (XLSX_MIME.includes(file.mimetype) && /\.xlsx$/i.test(file.originalname)) cb(null, true);
    else cb(badRequest('Upload an Excel .xlsx file'));
  },
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD').nullable().default(null);
const source = z.enum(['AYA_BANK', 'AYAPAY']).nullable();

/** One profile, field names as in the test data sheet (camelCase). Missing values take neutral defaults. */
const profileSchema = z.object({
  customerId: z.string().max(50).default('API-CHECK'),
  applicationDate: day,
  payrollAccountNo: z.string().max(30).default(''),
  accountHolderName: z.string().max(200).default(''),
  nrcNo: z.string().max(60).default(''),
  accountHolderNrc: z.string().max(60).default(''),
  mobileNo: z.string().max(30).default(''),
  mobileRegisteredOwnName: z.boolean().nullable().default(null),
  dateOfBirth: day,
  maritalStatus: z.string().max(30).default(''),
  dependents: z.number().int().min(0).max(30).nullable().default(null),
  relationshipWithAya: z.string().max(60).default(''),
  payrollSource: z.string().max(40).default(''),
  payrollCredits6m: z.array(z.number().min(0)).max(6).default([]),
  payrollSources6m: z.array(source).length(6).nullable().default(null),
  payrollConsecutiveMonths: z.number().nullable().default(null),
  ayaPayrollFlag: z.string().nullable().default(null),
  declaredMonthlySalary: z.number().min(0).nullable().default(null),
  employmentType: z.string().max(40).default(''),
  currentJobJoinDate: day,
  previousJobStart: day,
  previousJobEnd: day,
  contractEndDate: day,
  companyName: z.string().max(200).default(''),
  occupationType: z.string().max(100).default(''),
  loanTenorMonths: z.number().int().min(0).max(600).nullable().default(null),
  requestedAmount: z.number().min(0).nullable().default(null),
  existingAyaLoan: z.boolean().nullable().default(null),
  overdueDays: z.number().int().min(0).nullable().default(null),
  activePersonalLoans: z.number().int().min(0).nullable().default(null),
  existingMonthlyInstalments: z.number().min(0).nullable().default(null),
  hrLetterDate: day,
  documentsSubmitted: z.array(z.string().max(40)).max(30).default([]),
  watchlistFlag: z.boolean().nullable().default(null),
});

/**
 * Checks one profile and returns the channel's answer: eligible with the amount, or the
 * reject codes and messages (English and Myanmar) in rule order. Nothing is saved.
 */
eligibilityRouter.post('/check', async (req, res) => {
  const profile = parse(profileSchema, req.body) as EligibilityProfile;
  const cfg = await getActiveConfig();
  const run = runEligibility(profileToInput(profile, cfg.params), cfg.params);
  res.json({
    configVersion: cfg.version,
    ...toResult(run),
    ruleResults: run.ruleResults,
    amount: run.amount,
    income: run.income,
  });
});

eligibilityRouter.get('/batches', requireRoles(...ELIGIBILITY_ROLES), async (_req, res) => {
  const batches = await EligibilityBatch.find().sort({ createdAt: -1 }).limit(100).select('-quality').lean();
  res.json(batches);
});

eligibilityRouter.post('/batches/import', requireRoles(...ELIGIBILITY_ROLES), upload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('No file uploaded');
  let read;
  try {
    read = await readProfiles(req.file.buffer);
  } catch (e) {
    throw badRequest(`Cannot read the workbook: ${(e as Error).message}`);
  }
  if (read.profiles.length === 0) throw badRequest('The file has no customer rows');
  if (read.profiles.length > 5000) throw badRequest('At most 5,000 profiles per file');
  const batch = await createBatch(req.actor, {
    name: (typeof req.body?.name === 'string' && req.body.name.trim()) || req.file.originalname.replace(/\.xlsx$/i, ''),
    source: 'IMPORT',
    fileName: req.file.originalname,
    profiles: read.profiles,
    rowNumbers: read.rowNumbers,
    structure: read.structure,
    cellProblems: read.cellProblems,
  });
  res.status(201).json(batch);
});

eligibilityRouter.post('/batches/generate', requireRoles(...ELIGIBILITY_ROLES), async (req, res) => {
  const { seed } = parse(z.object({ seed: z.number().int().min(1).max(2 ** 31).optional() }), req.body ?? {});
  const { params } = await getActiveConfig();
  const profiles = generateProfiles(params, seed);
  const batch = await createBatch(req.actor, {
    name: `Generated test data (${profiles.length} profiles${seed ? `, seed ${seed}` : ''})`,
    source: 'GENERATED',
    profiles,
  });
  res.status(201).json(batch);
});

/** The corrected synthetic test data as a workbook, ready to hand to the data team. */
eligibilityRouter.get('/generated.xlsx', requireRoles(...ELIGIBILITY_ROLES), async (req, res) => {
  const { seed } = parse(z.object({ seed: z.coerce.number().int().min(1).optional() }), req.query);
  const { params } = await getActiveConfig();
  const profiles = generateProfiles(params, seed);
  const mix = PROFILE_MIX.map((m) => [m.group, m.planned, profiles.filter((p) => p.group === m.group).length, m.purpose]);
  const buffer = await writeProfiles(profiles, [
    {
      name: 'Profile mix',
      columns: [{ header: 'group', width: 34 }, { header: 'planned' }, { header: 'generated' }, { header: 'purpose', width: 60 }],
      rows: [...mix, ['Total', 500, profiles.length, '']],
    },
  ]);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="AYAPay eligibility test data (generated).xlsx"');
  res.send(buffer);
});

eligibilityRouter.get('/batches/:id', requireRoles(...ELIGIBILITY_ROLES), async (req, res) => {
  res.json(await loadBatch(String(req.params.id)));
});

eligibilityRouter.get('/batches/:id/results', requireRoles(...ELIGIBILITY_ROLES), async (req, res) => {
  const b = await loadBatch(String(req.params.id));
  const q = parse(
    z.object({
      outcome: z.enum(['all', 'eligible', 'not_eligible', 'mismatch', 'reduced', 'test_cases']).default('all'),
      code: z.string().regex(/^[A-Z0-9_]+$/).optional(),
      q: z.string().max(60).optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(200).default(50),
    }),
    req.query,
  );
  const filter: Record<string, unknown> = { batchId: b._id };
  if (q.outcome === 'eligible') filter['result.eligible'] = true;
  if (q.outcome === 'not_eligible') filter['result.eligible'] = false;
  if (q.outcome === 'mismatch') filter.match = false;
  if (q.outcome === 'reduced') filter['result.reducedOffer'] = true;
  if (q.outcome === 'test_cases') filter.testCase = { $exists: true, $ne: null };
  if (q.code) filter['result.rejectCodes'] = q.code;
  if (q.q) filter.customerId = new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const [items, total] = await Promise.all([
    EligibilityResult.find(filter).sort({ seq: 1 }).skip((q.page - 1) * q.pageSize).limit(q.pageSize).lean(),
    EligibilityResult.countDocuments(filter),
  ]);
  res.json({ items, total, page: q.page, pageSize: q.pageSize });
});

eligibilityRouter.post('/batches/:id/rerun', requireRoles(...ELIGIBILITY_ROLES), async (req, res) => {
  res.status(201).json(await rerunBatch(req.actor, String(req.params.id)));
});

eligibilityRouter.get('/batches/:id/export', requireRoles(...ELIGIBILITY_ROLES), async (req, res) => {
  const { fileName, buffer } = await exportBatch(String(req.params.id));
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/"/g, '')}"`);
  res.send(buffer);
});
