/**
 * Portfolio reporting: the live limit book, application flow by month, review outcomes,
 * daily snapshots for trends, and CSV extracts. Months and days are Myanmar time.
 * `branch` limits every figure to one branch (null = whole bank).
 */
import type { PipelineStage } from 'mongoose';
import { Application } from '../../models/Application.js';
import { CreditLimit, LIVE_LIMIT_STATUSES } from '../../models/CreditLimit.js';
import { LimitReview } from '../../models/LimitReview.js';
import { PortfolioSnapshot } from '../../models/PortfolioSnapshot.js';

export const TZ = 'Asia/Yangon';
const MMT_OFFSET_MS = 390 * 60_000; // UTC+06:30, no daylight saving

/** YYYY-MM-DD / YYYY-MM in Myanmar time. */
export const mmtDay = (d: Date) => new Date(d.getTime() + MMT_OFFSET_MS).toISOString().slice(0, 10);
export const mmtMonth = (d: Date) => mmtDay(d).slice(0, 7);

/** Start (as a UTC instant) of the Myanmar month `back` months before the one containing `now`. */
export function mmtMonthStart(now: Date, back: number): Date {
  const local = new Date(now.getTime() + MMT_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - back, 1) - MMT_OFFSET_MS);
}

export function monthKeys(now: Date, months: number): string[] {
  return Array.from({ length: months }, (_, i) => mmtMonth(mmtMonthStart(now, months - 1 - i)));
}

export interface Bucket { key: string; count: number; approved: number; drawn: number }
const bucketOut = (b: { _id: unknown; count: number; approved: number; drawn: number }): Bucket => ({
  key: b._id === null || b._id === undefined ? 'UNKNOWN' : String(b._id),
  count: b.count,
  approved: b.approved,
  drawn: b.drawn,
});

/** Live limits with branch, employer tier, drawn amount and utilisation added. */
function liveLimitStages(branch: string | null, statuses: readonly string[] = LIVE_LIMIT_STATUSES): PipelineStage[] {
  return [
    { $match: { status: { $in: [...statuses] } } },
    {
      $lookup: {
        from: 'applications', localField: 'applicationId', foreignField: '_id', as: 'app',
        pipeline: [{ $project: { 'maker.branchCode': 1, 'maker.name': 1 } }],
      },
    },
    { $lookup: { from: 'employers', localField: 'employerId', foreignField: '_id', as: 'emp', pipeline: [{ $project: { tier: 1, name: 1 } }] } },
    {
      $addFields: {
        branch: { $ifNull: [{ $first: '$app.maker.branchCode' }, 'UNKNOWN'] },
        employerTier: { $ifNull: [{ $first: '$emp.tier' }, 'NOT_IN_MASTER'] },
        employerName: { $first: '$emp.name' },
        drawn: { $max: [0, { $subtract: ['$approvedLimit', '$availableLimit'] }] },
      },
    },
    { $addFields: { utilisation: { $cond: [{ $gt: ['$approvedLimit', 0] }, { $divide: ['$drawn', '$approvedLimit'] }, 0] } } },
    ...(branch ? [{ $match: { branch } }] : []),
  ];
}

const sumGroup = (key: unknown) => ({
  $group: { _id: key, count: { $sum: 1 }, approved: { $sum: '$approvedLimit' }, drawn: { $sum: '$drawn' } },
});

export const UTILISATION_BANDS = ['Not drawn', 'Up to 25%', '25–50%', '50–75%', '75–100%'] as const;

export async function livePortfolio(branch: string | null, now = new Date()) {
  const in30 = new Date(now.getTime() + 30 * 86_400_000);
  const in60 = new Date(now.getTime() + 60 * 86_400_000);
  const in90 = new Date(now.getTime() + 90 * 86_400_000);
  const [f] = await CreditLimit.aggregate([
    ...liveLimitStages(branch),
    {
      $facet: {
        total: [sumGroup(null)],
        byStatus: [sumGroup('$status'), { $sort: { _id: 1 } }],
        bySegment: [sumGroup('$segment'), { $sort: { _id: 1 } }],
        byGrade: [sumGroup('$grade'), { $sort: { _id: 1 } }],
        byBranch: [sumGroup('$branch'), { $sort: { approved: -1 } }],
        byEmployerTier: [sumGroup('$employerTier'), { $sort: { approved: -1 } }],
        utilisation: [
          {
            $bucket: {
              groupBy: '$utilisation',
              boundaries: [0, 1e-9, 0.25, 0.5, 0.75, 1.000001],
              default: 'OVER',
              output: { count: { $sum: 1 }, approved: { $sum: '$approvedLimit' }, drawn: { $sum: '$drawn' } },
            },
          },
        ],
        expiring: [
          {
            $group: {
              _id: null,
              in30: { $sum: { $cond: [{ $lte: ['$expiryDate', in30] }, 1, 0] } },
              in60: { $sum: { $cond: [{ $lte: ['$expiryDate', in60] }, 1, 0] } },
              in90: { $sum: { $cond: [{ $lte: ['$expiryDate', in90] }, 1, 0] } },
              reviewOverdue: { $sum: { $cond: [{ $lt: ['$nextReviewDueAt', now] }, 1, 0] } },
            },
          },
        ],
        topEmployers: [
          { $match: { employerId: { $ne: null } } },
          { $group: { _id: { $ifNull: ['$employerName', 'Unknown'] }, count: { $sum: 1 }, approved: { $sum: '$approvedLimit' }, drawn: { $sum: '$drawn' } } },
          { $sort: { approved: -1 } },
          { $limit: 10 },
        ],
      },
    },
  ]);
  const t = f.total[0] ?? { count: 0, approved: 0, drawn: 0 };
  const bandIndex = (lower: unknown) => [0, 1e-9, 0.25, 0.5, 0.75].indexOf(lower as number);
  const utilisation = UTILISATION_BANDS.map((label, i) => {
    const b = f.utilisation.find((x: { _id: unknown }) => bandIndex(x._id) === i);
    return { key: label, count: b?.count ?? 0, approved: b?.approved ?? 0, drawn: b?.drawn ?? 0 };
  });
  const e = f.expiring[0] ?? { in30: 0, in60: 0, in90: 0, reviewOverdue: 0 };
  return {
    asOf: now.toISOString(),
    total: { count: t.count, approved: t.approved, drawn: t.drawn, utilisationPct: t.approved ? Math.round((t.drawn / t.approved) * 1000) / 10 : null },
    byStatus: f.byStatus.map(bucketOut) as Bucket[],
    bySegment: f.bySegment.map(bucketOut) as Bucket[],
    byGrade: f.byGrade.map(bucketOut) as Bucket[],
    byBranch: f.byBranch.map(bucketOut) as Bucket[],
    byEmployerTier: f.byEmployerTier.map(bucketOut) as Bucket[],
    topEmployers: f.topEmployers.map(bucketOut) as Bucket[],
    utilisation,
    expiring: { in30: e.in30, in60: e.in60, in90: e.in90 },
    reviewOverdue: e.reviewOverdue,
  };
}

const monthOf = (field: string) => ({ $dateToString: { format: '%Y-%m', date: field, timezone: TZ } });

export interface FlowMonth {
  month: string;
  submitted: number;
  approved: number;
  declined: number;
  autoDeclined: number;
  approvalRatePct: number | null;
  requestedAmount: number;
  approvedAmount: number;
  avgTurnaroundHours: number | null;
  offersAccepted: number;
  offersRejected: number;
  offersExpired: number;
}

export async function applicationFlow(branch: string | null, months: number, now = new Date()) {
  const start = mmtMonthStart(now, months - 1);
  const scope = branch ? { 'maker.branchCode': branch } : {};
  const [f] = await Application.aggregate([
    { $match: scope },
    {
      $facet: {
        submitted: [
          { $match: { submittedAt: { $gte: start } } },
          { $group: { _id: monthOf('$submittedAt'), count: { $sum: 1 }, requested: { $sum: '$requestedLimit' } } },
        ],
        decided: [
          { $match: { 'finalDecision.decidedAt': { $gte: start } } },
          {
            $group: {
              _id: monthOf('$finalDecision.decidedAt'),
              approved: { $sum: { $cond: [{ $eq: ['$finalDecision.decision', 'APPROVED'] }, 1, 0] } },
              declined: { $sum: { $cond: [{ $eq: ['$finalDecision.decision', 'DECLINED'] }, 1, 0] } },
              autoDeclined: { $sum: { $cond: [{ $and: ['$finalDecision.auto', { $eq: ['$finalDecision.decision', 'DECLINED'] }] }, 1, 0] } },
              approvedAmount: { $sum: { $cond: [{ $eq: ['$finalDecision.decision', 'APPROVED'] }, { $ifNull: ['$finalDecision.approvedLimit', 0] }, 0] } },
              tat: { $avg: { $divide: [{ $subtract: ['$finalDecision.decidedAt', '$submittedAt'] }, 3_600_000] } },
            },
          },
        ],
        offers: [
          { $match: { 'offer.respondedAt': { $gte: start } } },
          { $group: { _id: { m: monthOf('$offer.respondedAt'), s: '$offer.status' }, count: { $sum: 1 } } },
        ],
        bySegment: [
          { $match: { 'finalDecision.decidedAt': { $gte: start } } },
          {
            $group: {
              _id: { $ifNull: ['$assessment.segment', 'UNKNOWN'] },
              approved: { $sum: { $cond: [{ $eq: ['$finalDecision.decision', 'APPROVED'] }, 1, 0] } },
              declined: { $sum: { $cond: [{ $eq: ['$finalDecision.decision', 'DECLINED'] }, 1, 0] } },
              approvedAmount: { $sum: { $cond: [{ $eq: ['$finalDecision.decision', 'APPROVED'] }, { $ifNull: ['$finalDecision.approvedLimit', 0] }, 0] } },
            },
          },
          { $sort: { _id: 1 } },
        ],
        declineReasons: [
          { $match: { 'finalDecision.decision': 'DECLINED', 'finalDecision.decidedAt': { $gte: start } } },
          { $unwind: '$finalDecision.reasons' },
          { $group: { _id: { $arrayElemAt: [{ $split: ['$finalDecision.reasons', ':'] }, 0] }, count: { $sum: 1 } } },
          { $sort: { count: -1, _id: 1 } },
          { $limit: 10 },
        ],
      },
    },
  ]);

  const rate = (a: number, d: number) => (a + d ? Math.round((a / (a + d)) * 1000) / 10 : null);
  const flow: FlowMonth[] = monthKeys(now, months).map((m) => {
    const s = f.submitted.find((x: { _id: string }) => x._id === m);
    const d = f.decided.find((x: { _id: string }) => x._id === m);
    const offer = (st: string) => f.offers.find((x: { _id: { m: string; s: string } }) => x._id.m === m && x._id.s === st)?.count ?? 0;
    return {
      month: m,
      submitted: s?.count ?? 0,
      approved: d?.approved ?? 0,
      declined: d?.declined ?? 0,
      autoDeclined: d?.autoDeclined ?? 0,
      approvalRatePct: rate(d?.approved ?? 0, d?.declined ?? 0),
      requestedAmount: s?.requested ?? 0,
      approvedAmount: d?.approvedAmount ?? 0,
      avgTurnaroundHours: d?.tat == null ? null : Math.round(d.tat * 10) / 10,
      offersAccepted: offer('ACCEPTED'),
      offersRejected: offer('REJECTED'),
      offersExpired: offer('EXPIRED'),
    };
  });
  return {
    from: start.toISOString(),
    months: flow,
    bySegment: f.bySegment.map((x: { _id: string; approved: number; declined: number; approvedAmount: number }) => ({
      segment: x._id, approved: x.approved, declined: x.declined, approvedAmount: x.approvedAmount, approvalRatePct: rate(x.approved, x.declined),
    })),
    declineReasons: f.declineReasons.map((x: { _id: string; count: number }) => ({ code: x._id.trim(), count: x.count })),
  };
}

/** Review outcomes since the start of the period. Reviews are bank-wide; branch users see their branch's limits only. */
export async function reviewOutcomes(branch: string | null, months: number, now = new Date()) {
  const start = mmtMonthStart(now, months - 1);
  const limitIds = branch
    ? (await CreditLimit.aggregate([...liveLimitStages(branch, ['ACTIVE', 'FROZEN', 'CANCELLED', 'EXPIRED', 'RENEWED']), { $project: { _id: 1 } }])).map((x) => x._id)
    : null;
  const [f] = await LimitReview.aggregate([
    { $match: { runAt: { $gte: start }, ...(limitIds ? { creditLimitId: { $in: limitIds } } : {}) } },
    {
      $facet: {
        total: [{ $group: { _id: null, count: { $sum: 1 }, needingDecision: { $sum: { $cond: [{ $ne: ['$status', 'CLOSED'] }, 1, 0] } }, autoFrozen: { $sum: { $cond: [{ $eq: ['$autoAction.action', 'FREEZE'] }, 1, 0] } } } }],
        recommended: [{ $group: { _id: '$recommendation.action', count: { $sum: 1 } } }, { $sort: { count: -1 } }],
        applied: [{ $match: { status: 'APPLIED' } }, { $group: { _id: '$proposal.action', count: { $sum: 1 }, change: { $sum: { $subtract: [{ $ifNull: ['$proposal.newLimit', '$before.approvedLimit'] }, '$before.approvedLimit'] } } } }, { $sort: { count: -1 } }],
        byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
        triggered: [{ $unwind: '$snapshot.ruleResults' }, { $match: { 'snapshot.ruleResults.applicable': true, 'snapshot.ruleResults.passed': false } }, { $group: { _id: '$snapshot.ruleResults.code', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 10 }],
      },
    },
  ]);
  const t = f.total[0] ?? { count: 0, needingDecision: 0, autoFrozen: 0 };
  return {
    from: start.toISOString(),
    reviews: t.count,
    needingDecision: t.needingDecision,
    autoFrozen: t.autoFrozen,
    recommended: f.recommended.map((x: { _id: string; count: number }) => ({ action: x._id ?? 'NONE', count: x.count })),
    applied: f.applied.map((x: { _id: string; count: number; change: number }) => ({ action: x._id, count: x.count, limitChange: x.change })),
    byStatus: Object.fromEntries(f.byStatus.map((x: { _id: string; count: number }) => [x._id, x.count])),
    rulesTriggered: f.triggered.map((x: { _id: string; count: number }) => ({ code: x._id, count: x.count })),
  };
}

/** Saves today's snapshot (Myanmar date), replacing an earlier one from the same day. */
export async function takeSnapshot(now = new Date()) {
  const p = await livePortfolio(null, now);
  const date = mmtDay(now);
  await PortfolioSnapshot.updateOne(
    { date },
    {
      $set: {
        takenAt: now,
        total: { count: p.total.count, approved: p.total.approved, drawn: p.total.drawn },
        byStatus: p.byStatus,
        bySegment: p.bySegment,
        byGrade: p.byGrade,
        byBranch: p.byBranch,
      },
    },
    { upsert: true },
  );
  return date;
}

export async function portfolioTrend(branch: string | null, days: number, now = new Date()) {
  const from = mmtDay(new Date(now.getTime() - (days - 1) * 86_400_000));
  const snaps = await PortfolioSnapshot.find({ date: { $gte: from } }).sort({ date: 1 }).lean();
  return snaps.map((s) => {
    const b = branch ? s.byBranch.find((x) => x.key === branch) : s.total;
    return { date: s.date, count: b?.count ?? 0, approved: b?.approved ?? 0, drawn: b?.drawn ?? 0 };
  });
}

// ---------------------------------------------------------------- CSV

/** One CSV cell. Text that a spreadsheet could run as a formula is prefixed with '. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (header: string[], rows: unknown[][]) =>
  // BOM so Excel opens UTF-8 (Myanmar names) correctly.
  `﻿${[header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;

export async function limitsCsv(branch: string | null) {
  const rows = await CreditLimit.aggregate([
    ...liveLimitStages(branch, ['ACTIVE', 'FROZEN', 'CANCELLED', 'EXPIRED', 'RENEWED']),
    { $sort: { limitNumber: 1 } },
  ]);
  return toCsv(
    ['Limit', 'Application', 'Customer', 'NRC', 'Branch', 'Segment', 'Grade', 'Employer', 'Employer tier', 'Status', 'Freeze source',
      'Approved limit', 'Available', 'Drawn', 'Utilisation %', 'Rate %', 'Valid from', 'Expiry', 'Next review due', 'Last reviewed'],
    rows.map((l) => [
      l.limitNumber, l.applicationNumber, l.customer?.fullName, l.customer?.nrc, l.branch, l.segment, l.grade, l.employerName, l.employerTier,
      l.status, l.freezeSource, l.approvedLimit, l.availableLimit, l.drawn, Math.round(l.utilisation * 1000) / 10, l.interestRatePct,
      mmtDay(l.validFrom), mmtDay(l.expiryDate), l.nextReviewDueAt ? mmtDay(l.nextReviewDueAt) : null, l.lastReviewedAt ? mmtDay(l.lastReviewedAt) : null,
    ]),
  );
}

export async function applicationsCsv(branch: string | null, from: Date, to: Date) {
  const apps = await Application.find({
    ...(branch ? { 'maker.branchCode': branch } : {}),
    createdAt: { $gte: from, $lt: to },
  })
    .select('applicationNumber type status maker applicant.fullName applicant.nrc requestedLimit assessment.segment assessment.score.grade assessment.recommendation assessment.limit.finalLimit finalDecision offer.status submittedAt createdAt')
    .sort({ createdAt: 1 })
    .lean();
  type A = (typeof apps)[number] & { assessment?: { segment?: string; score?: { grade?: string }; recommendation?: string; limit?: { finalLimit?: number } } };
  return toCsv(
    ['Application', 'Type', 'Status', 'Branch', 'Created by', 'Applicant', 'NRC', 'Requested', 'Segment', 'Grade', 'Engine recommendation',
      'Engine limit', 'Decision', 'Auto decision', 'Approved limit', 'Offer', 'Created', 'Submitted', 'Decided'],
    (apps as A[]).map((a) => [
      a.applicationNumber, a.type, a.status, a.maker?.branchCode, a.maker?.name, a.applicant?.fullName, a.applicant?.nrc, a.requestedLimit,
      a.assessment?.segment, a.assessment?.score?.grade, a.assessment?.recommendation, a.assessment?.limit?.finalLimit,
      a.finalDecision?.decision, a.finalDecision?.decision ? (a.finalDecision.auto ? 'Yes' : 'No') : null, a.finalDecision?.approvedLimit,
      a.offer?.status, a.createdAt, a.submittedAt, a.finalDecision?.decidedAt,
    ]),
  );
}
