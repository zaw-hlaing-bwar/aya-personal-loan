/**
 * Impact preview for a proposed product configuration.
 *
 * Replays recent applications through the current and the proposed settings, using the
 * data stored with each assessment (core banking features, employer, screening, guarantor
 * checks) as it was at the time. Only the settings differ between the two runs, so every
 * difference shown is caused by the proposed change. Nothing is saved.
 */
import { ageOn } from '../../common/money.js';
import { Application } from '../../models/Application.js';
import type { Assessment, AssessmentInput, Recommendation } from '../assessment/engine.js';
import type { EligibilityInput } from '../assessment/eligibility.js';
import { runAssessment } from '../assessment/engine.js';
import { guarantorReasons } from '../assessment/assessment.service.js';
import type { ProductParams } from './productConfig.schema.js';
import { applicationFacts } from '../workflows/facts.js';
import { selectRoute } from '../workflows/engine.js';
import { getActiveWorkflow } from '../workflows/workflow.service.js';
import type { WorkflowDefinition } from '../workflows/workflow.schema.js';

export interface ImpactOutcome {
  recommendation: Recommendation;
  autoDecline: boolean;
  grade: string;
  score: number;
  limit: number;
  tier: string | null;
  failedRules: string[];
}

export interface ImpactRow {
  applicationId: string;
  applicationNumber: string;
  name: string;
  status: string;
  segment: string;
  assessedAt: string;
  before: ImpactOutcome;
  after: ImpactOutcome;
  changes: ('DECISION' | 'GRADE' | 'LIMIT' | 'TIER' | 'RULES')[];
}

export interface ImpactResult {
  days: number;
  population: number;
  /** Applications whose stored assessment could not be replayed (e.g. saved before a data change). */
  skipped: number;
  changed: number;
  decisions: { from: Recommendation; to: Recommendation; count: number }[];
  approvable: { before: number; after: number };
  gradeChanged: number;
  limitUp: number;
  limitDown: number;
  /** Sum of recommended limits of applications not declined, before and after. */
  totalLimit: { before: number; after: number };
  tierChanged: number;
  /** Changed applications, biggest effect first (at most 200). */
  rows: ImpactRow[];
}

type StoredApp = {
  _id: unknown;
  applicationNumber: string;
  status: string;
  requestedLimit: number;
  type?: string | null;
  applicant: {
    fullName: string;
    nrc: string;
    dateOfBirth: Date;
    residenceYears?: number | null;
    dependents?: number | null;
    declaredMonthlyIncome: number;
    declaredMonthlyObligations?: number | null;
    documentedMonthlyIncome?: number | null;
    employment?: { employmentMonths?: number | null; employmentType?: string | null } | null;
  };
  assessment: Assessment;
};

/** Rebuilds the engine input from a stored assessment, re-checking guarantors against `p`. */
export function inputFromStored(app: StoredApp, p: ProductParams): AssessmentInput {
  const a = app.assessment;
  const now = new Date(a.runAt);
  if (!a.eligibilityInput) throw new Error('Assessment saved before eligibility rules E01–E14');
  return {
    now,
    configVersion: a.configVersion,
    eligibility: reviveDates(a.eligibilityInput),
    applicant: {
      age: ageOn(app.applicant.dateOfBirth, now),
      employmentMonths: (a.facts['applicant.employmentMonths'] as number | undefined) ?? app.applicant.employment?.employmentMonths ?? 0,
      residenceYears: app.applicant.residenceYears ?? 0,
      dependents: app.applicant.dependents ?? 0,
      declaredMonthlyIncome: app.applicant.declaredMonthlyIncome,
      declaredMonthlyObligations: app.applicant.declaredMonthlyObligations ?? 0,
      documentedMonthlyIncome: app.applicant.documentedMonthlyIncome ?? null,
    },
    requestedLimit: (a.facts.requestedLimit as number | undefined) ?? app.requestedLimit,
    employer: a.employer,
    cbs: a.cbs,
    screening: a.screening,
    guarantors: a.guarantors.map((g) => {
      const reasons = guarantorReasons({ ...g, isApplicant: g.nrc === app.applicant.nrc }, p);
      return { ...g, reasons, eligible: reasons.length === 0 };
    }),
  };
}

const DATE_KEYS = ['applicationDate', 'dateOfBirth', 'currentJobJoinDate', 'previousJobStart', 'previousJobEnd', 'contractEndDate', 'hrLetterDate'] as const;
/** Stored snapshots may hold dates as strings (e.g. after JSON round trips). */
function reviveDates(e: EligibilityInput): EligibilityInput {
  const out = { ...e };
  for (const k of DATE_KEYS) {
    const v = out[k] as Date | string | null;
    (out as Record<string, unknown>)[k] = v === null || v === undefined ? null : new Date(v);
  }
  return out;
}

function outcome(a: Assessment, app: StoredApp, approval?: WorkflowDefinition): ImpactOutcome {
  return {
    tier: approval && !a.autoDecline ? selectRoute(approval, applicationFacts(a, app)).name : null,
    recommendation: a.recommendation,
    autoDecline: a.autoDecline,
    grade: a.score.grade,
    score: a.score.total,
    limit: a.recommendation === 'DECLINE' ? 0 : a.limit.finalLimit,
    failedRules: a.ruleResults.filter((r) => r.applicable && !r.passed).map((r) => r.code).sort(),
  };
}

/** Compares two configurations on the same stored applications. Pure: no database access. */
export function compareOn(
  apps: StoredApp[],
  current: ProductParams,
  proposed: ProductParams,
  days: number,
  /** The active application-approval workflow, to show which route each case would take. */
  approval?: WorkflowDefinition,
): ImpactResult {
  const rows: ImpactRow[] = [];
  const decisionCounts = new Map<string, number>();
  let skipped = 0;
  let approvable = { before: 0, after: 0 };
  const totalLimit = { before: 0, after: 0 };
  let gradeChanged = 0, limitUp = 0, limitDown = 0, tierChanged = 0;
  let population = 0;

  for (const app of apps) {
    let before: ImpactOutcome, after: ImpactOutcome, segment: string;
    try {
      const b = runAssessment(inputFromStored(app, current), current);
      const a = runAssessment(inputFromStored(app, proposed), proposed);
      before = outcome(b, app, approval);
      after = outcome(a, app, approval);
      segment = a.segment;
    } catch {
      skipped++;
      continue;
    }
    population++;
    const key = `${before.recommendation}>${after.recommendation}`;
    decisionCounts.set(key, (decisionCounts.get(key) ?? 0) + 1);
    approvable = {
      before: approvable.before + (before.recommendation !== 'DECLINE' ? 1 : 0),
      after: approvable.after + (after.recommendation !== 'DECLINE' ? 1 : 0),
    };
    totalLimit.before += before.limit;
    totalLimit.after += after.limit;

    const changes: ImpactRow['changes'] = [];
    if (before.recommendation !== after.recommendation || before.autoDecline !== after.autoDecline) changes.push('DECISION');
    if (before.grade !== after.grade) { changes.push('GRADE'); gradeChanged++; }
    if (before.limit !== after.limit) {
      changes.push('LIMIT');
      if (after.limit > before.limit) limitUp++; else limitDown++;
    }
    if (before.tier !== after.tier) { changes.push('TIER'); tierChanged++; }
    if (before.failedRules.join() !== after.failedRules.join()) changes.push('RULES');
    if (changes.length) {
      rows.push({
        applicationId: String(app._id),
        applicationNumber: app.applicationNumber,
        name: app.applicant.fullName,
        status: app.status,
        segment,
        assessedAt: app.assessment.runAt,
        before,
        after,
        changes,
      });
    }
  }

  const weight = (r: ImpactRow) => (r.changes.includes('DECISION') ? 1e12 : 0) + Math.abs(r.after.limit - r.before.limit);
  rows.sort((x, y) => weight(y) - weight(x));
  return {
    days,
    population,
    skipped,
    changed: rows.length,
    decisions: [...decisionCounts.entries()]
      .map(([k, count]) => {
        const [from, to] = k.split('>') as [Recommendation, Recommendation];
        return { from, to, count };
      })
      .sort((a, b) => b.count - a.count),
    approvable,
    gradeChanged,
    limitUp,
    limitDown,
    totalLimit,
    tierChanged,
    rows: rows.slice(0, 200),
  };
}

export const IMPACT_MAX_APPLICATIONS = 2000;

/** Applications assessed in the last `days` days (latest assessment each). */
export async function previewImpact(current: ProductParams, proposed: ProductParams, days: number, now = new Date()): Promise<ImpactResult> {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const apps = (await Application.find({ 'assessment.runAt': { $gte: since } })
    .select('applicationNumber status requestedLimit applicant assessment')
    .sort({ 'assessment.runAt': -1 })
    .limit(IMPACT_MAX_APPLICATIONS)
    .lean()) as unknown as StoredApp[];
  const wf = await getActiveWorkflow('APPLICATION_APPROVAL');
  return compareOn(apps, current, proposed, days, wf.definition);
}
