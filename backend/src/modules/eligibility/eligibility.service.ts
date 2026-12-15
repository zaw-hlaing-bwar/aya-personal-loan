import { Types } from 'mongoose';
import { Actor, actorRef } from '../../common/actor.js';
import { notFound } from '../../common/errors.js';
import { nextNumber } from '../../models/Counter.js';
import { EligibilityBatch, EligibilityResult } from '../../models/EligibilityBatch.js';
import { runEligibility, type EligibilityRun } from '../assessment/eligibility.js';
import { audit } from '../audit/audit.service.js';
import { getActiveConfig } from '../config/config.service.js';
import type { ProductParams } from '../config/productConfig.schema.js';
import { profileToInput, type EligibilityProfile } from './profile.js';
import { qualityReport, type QualityReport } from './quality.js';
import { writeProfiles, type StructureNote } from './workbook.js';

export interface ProfileResult {
  eligible: boolean;
  referred: boolean;
  segment: string;
  rejectCodes: string[];
  messages: { rejectCode: string; en: string; my: string }[];
  /** Rule codes that failed, in rule order. */
  failedRules: string[];
  eligibleAmount: number;
  offeredAmount: number;
  reducedOffer: boolean;
  messageEn: string | null;
  messageMy: string | null;
  payrollConsecutiveMonths: number;
  bindingConstraint: string;
}

export function toResult(run: EligibilityRun): ProfileResult {
  const o = run.outcome;
  return {
    eligible: o.eligible,
    referred: o.referred,
    segment: run.segment,
    rejectCodes: o.rejectCodes,
    messages: o.messages,
    failedRules: o.failures.map((f) => f.code),
    eligibleAmount: o.eligibleAmount,
    offeredAmount: o.offeredAmount,
    reducedOffer: o.reducedOffer,
    messageEn: o.messageEn,
    messageMy: o.messageMy,
    payrollConsecutiveMonths: run.facts['payroll.consecutiveMonths'] as number,
    bindingConstraint: run.amount.bindingConstraint,
  };
}

/** Compares a result with what the profile was built to show. */
export function compareExpected(p: EligibilityProfile, r: ProfileResult): { match: boolean | null; mismatch?: string } {
  if (!p.expectedResult) return { match: null };
  const problems: string[] = [];
  const got = r.eligible ? 'ELIGIBLE' : 'NOT_ELIGIBLE';
  if (got !== p.expectedResult) problems.push(`expected ${p.expectedResult}, got ${got}`);
  const want = (p.expectedRejectCodes ?? []).join(', ');
  const have = r.rejectCodes.join(', ');
  if (want !== have) problems.push(`expected codes [${want}], got [${have}]`);
  if (p.expectedReducedOffer !== undefined && p.expectedReducedOffer !== r.reducedOffer) {
    problems.push(`expected reduced offer ${p.expectedReducedOffer ? 'Yes' : 'No'}`);
  }
  return problems.length ? { match: false, mismatch: problems.join('; ') } : { match: true };
}

export function evaluateProfiles(profiles: EligibilityProfile[], p: ProductParams, now = new Date()) {
  return profiles.map((profile) => {
    const run = runEligibility(profileToInput(profile, p, now), p);
    const result = toResult(run);
    return { profile, run, result, ...compareExpected(profile, result) };
  });
}

export function summarise(rows: ReturnType<typeof evaluateProfiles>) {
  const rejectCounts: Record<string, number> = {};
  for (const r of rows) for (const c of r.result.rejectCodes) rejectCounts[c] = (rejectCounts[c] ?? 0) + 1;
  const checked = rows.filter((r) => r.match !== null);
  const groups: Record<string, { total: number; eligible: number; matched: number }> = {};
  for (const r of rows) {
    const g = r.profile.group ?? '(no group)';
    groups[g] ??= { total: 0, eligible: 0, matched: 0 };
    groups[g].total++;
    if (r.result.eligible) groups[g].eligible++;
    if (r.match) groups[g].matched++;
  }
  return {
    rows: rows.length,
    eligible: rows.filter((r) => r.result.eligible).length,
    notEligible: rows.filter((r) => !r.result.eligible).length,
    referred: rows.filter((r) => r.result.referred).length,
    reducedOffers: rows.filter((r) => r.result.reducedOffer).length,
    totalOffered: rows.reduce((s, r) => s + r.result.offeredAmount, 0),
    rejectCounts,
    groups,
    expectation: {
      checked: checked.length,
      matched: checked.filter((r) => r.match).length,
      mismatched: checked.filter((r) => r.match === false).length,
    },
    testCases: rows
      .filter((r) => r.profile.testCase)
      .map((r) => ({
        testCase: r.profile.testCase!,
        customerId: r.profile.customerId,
        note: r.profile.note ?? '',
        expected: `${r.profile.expectedResult ?? ''}${r.profile.expectedRejectCodes?.length ? ` ${r.profile.expectedRejectCodes.join(', ')}` : ''}`,
        actual: `${r.result.eligible ? 'ELIGIBLE' : 'NOT_ELIGIBLE'}${r.result.rejectCodes.length ? ` ${r.result.rejectCodes.join(', ')}` : ''}${r.result.reducedOffer ? ' (reduced)' : ''}`,
        match: r.match,
      })),
  };
}

export type BatchSummary = ReturnType<typeof summarise>;

export async function createBatch(
  actor: Actor,
  input: {
    name: string;
    source: 'IMPORT' | 'GENERATED' | 'RERUN';
    fileName?: string;
    rerunOf?: Types.ObjectId;
    profiles: EligibilityProfile[];
    rowNumbers?: number[];
    structure?: StructureNote[];
    cellProblems?: Map<number, { field: string; message: string }[]>;
  },
) {
  const cfg = await getActiveConfig();
  const rows = evaluateProfiles(input.profiles, cfg.params);
  const quality: QualityReport = qualityReport(
    input.profiles,
    rows.map((r) => r.run),
    cfg.params,
    { structure: input.structure, cellProblems: input.cellProblems },
  );
  const batch = await EligibilityBatch.create({
    batchNumber: await nextNumber('EB'),
    name: input.name,
    source: input.source,
    fileName: input.fileName,
    rerunOf: input.rerunOf,
    configVersion: cfg.version,
    createdBy: actorRef(actor),
    summary: summarise(rows),
    quality,
  });
  await EligibilityResult.insertMany(
    rows.map((r, i) => ({
      batchId: batch._id,
      seq: i + 1,
      rowNumber: input.rowNumbers?.[i],
      customerId: r.profile.customerId,
      group: r.profile.group,
      testCase: r.profile.testCase,
      profile: r.profile,
      result: r.result,
      expected: r.profile.expectedResult
        ? { result: r.profile.expectedResult, rejectCodes: r.profile.expectedRejectCodes ?? [], reducedOffer: r.profile.expectedReducedOffer ?? null }
        : undefined,
      match: r.match,
      mismatch: r.mismatch,
    })),
  );
  await audit(actor, 'ELIGIBILITY_BATCH_RUN', 'EligibilityBatch', String(batch._id), {
    source: input.source,
    rows: rows.length,
    configVersion: cfg.version,
    fileName: input.fileName,
  });
  return batch;
}

export async function loadBatch(id: string) {
  if (!Types.ObjectId.isValid(id)) throw notFound('Eligibility batch');
  const b = await EligibilityBatch.findById(id).lean();
  if (!b) throw notFound('Eligibility batch');
  return b;
}

export async function rerunBatch(actor: Actor, id: string) {
  const b = await loadBatch(id);
  const results = await EligibilityResult.find({ batchId: b._id }).sort({ seq: 1 }).lean();
  return createBatch(actor, {
    name: `${b.name} (rerun)`,
    source: 'RERUN',
    fileName: b.fileName ?? undefined,
    rerunOf: b._id,
    profiles: results.map((r) => r.profile as EligibilityProfile),
    rowNumbers: results.map((r) => r.rowNumber ?? 0),
    structure: (b.quality as QualityReport | undefined)?.structure,
  });
}

/** The batch as Excel: the profiles, the results and the quality report. */
export async function exportBatch(id: string): Promise<{ fileName: string; buffer: Buffer }> {
  const b = await loadBatch(id);
  const results = await EligibilityResult.find({ batchId: b._id }).sort({ seq: 1 }).lean();
  const profiles = results.map((r) => r.profile as EligibilityProfile);
  const q = b.quality as QualityReport | undefined;
  const res = (r: (typeof results)[number]) => r.result as ProfileResult;
  const buffer = await writeProfiles(profiles, [
    {
      name: 'Results',
      columns: [
        { header: 'customer_id', width: 13 },
        { header: 'test_case' },
        { header: 'group', width: 30 },
        { header: 'result', width: 14 },
        { header: 'reject_codes', width: 16 },
        { header: 'failed_rules', width: 22 },
        { header: 'eligible_amount', numFmt: '#,##0' },
        { header: 'offered_amount', numFmt: '#,##0' },
        { header: 'reduced_offer' },
        { header: 'message_en', width: 60 },
        { header: 'message_my', width: 60 },
        { header: 'expected', width: 22 },
        { header: 'match' },
        { header: 'mismatch', width: 40 },
      ],
      rows: results.map((r) => [
        r.customerId ?? '',
        r.testCase ?? null,
        r.group ?? null,
        res(r).eligible ? 'ELIGIBLE' : 'NOT_ELIGIBLE',
        res(r).rejectCodes.join(', '),
        res(r).failedRules.join(', '),
        res(r).eligibleAmount,
        res(r).offeredAmount,
        res(r).reducedOffer ? 'Yes' : 'No',
        res(r).eligible ? res(r).messageEn : res(r).messages.map((m) => m.en).join(' '),
        res(r).eligible ? res(r).messageMy : res(r).messages.map((m) => m.my).join(' '),
        r.expected ? `${(r.expected as { result: string }).result} ${((r.expected as { rejectCodes: string[] }).rejectCodes ?? []).join(', ')}`.trim() : null,
        r.match === null || r.match === undefined ? null : r.match ? 'PASS' : 'FAIL',
        r.mismatch ?? null,
      ]),
    },
    ...(q
      ? [
          {
            name: 'Data quality',
            columns: [{ header: 'severity' }, { header: 'field', width: 28 }, { header: 'issue', width: 90 }, { header: 'rows' }, { header: 'examples', width: 50 }],
            rows: [
              ...q.structure.map((s) => ['STRUCTURE', '', s.message, null, ''] as (string | number | null)[]),
              ...q.issues.map((i) => [i.severity, i.field, i.message, i.count, i.examples.join(', ')]),
            ],
          },
          {
            name: 'Rule coverage',
            columns: [{ header: 'rule' }, { header: 'reject_code' }, { header: 'description', width: 70 }, { header: 'failing' }, { header: 'failing_alone' }],
            rows: q.coverage.map((c) => [c.rule, c.rejectCode, c.description, c.failing, c.failingAlone]),
          },
        ]
      : []),
  ]);
  return { fileName: `${b.batchNumber} eligibility results.xlsx`, buffer };
}
