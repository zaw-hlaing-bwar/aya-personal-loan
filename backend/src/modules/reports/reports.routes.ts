import { Router } from 'express';
import { Application } from '../../models/Application.js';
import { CreditLimit } from '../../models/CreditLimit.js';
import { z } from 'zod';
import { branchScope, visibilityFilter } from '../applications/applications.service.js';
import { parse } from '../../common/validate.js';
import { badRequest } from '../../common/errors.js';
import { requireRoles } from '../../middleware/auth.js';
import { audit } from '../audit/audit.service.js';
import { applicationFlow, applicationsCsv, limitsCsv, livePortfolio, mmtDay, portfolioTrend, reviewOutcomes } from './portfolio.service.js';
import { LimitReview } from '../../models/LimitReview.js';
import { getActiveConfig } from '../config/config.service.js';

export const reportsRouter = Router();

reportsRouter.get('/summary', async (req, res) => {
  const vis = visibilityFilter(req.actor);
  const since = new Date(Date.now() - 30 * 86_400_000);

  const [byStatus, pendingByRole, decided, declineReasons, limits, limitsByGrade, limitsBySegment] = await Promise.all([
    Application.aggregate([{ $match: vis }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    Application.aggregate([
      { $match: { ...vis, status: 'PENDING_APPROVAL' } },
      { $unwind: '$approval.steps' },
      { $match: { 'approval.steps.status': 'PENDING' } },
      { $group: { _id: '$approval.steps.role', count: { $sum: 1 } } },
    ]),
    Application.aggregate([
      { $match: { ...vis, 'finalDecision.decidedAt': { $gte: since } } },
      {
        $group: {
          _id: null,
          approved: { $sum: { $cond: [{ $eq: ['$finalDecision.decision', 'APPROVED'] }, 1, 0] } },
          declined: { $sum: { $cond: [{ $eq: ['$finalDecision.decision', 'DECLINED'] }, 1, 0] } },
          autoDeclined: { $sum: { $cond: ['$finalDecision.auto', 1, 0] } },
          avgTatHours: { $avg: { $divide: [{ $subtract: ['$finalDecision.decidedAt', '$submittedAt'] }, 3_600_000] } },
        },
      },
    ]),
    Application.aggregate([
      { $match: { ...vis, status: 'DECLINED', 'finalDecision.decidedAt': { $gte: since } } },
      { $unwind: '$finalDecision.reasons' },
      { $project: { code: { $arrayElemAt: [{ $split: ['$finalDecision.reasons', ':'] }, 0] } } },
      { $group: { _id: '$code', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 },
    ]),
    CreditLimit.aggregate([
      { $match: { status: { $in: ['ACTIVE', 'FROZEN'] } } },
      { $group: { _id: '$status', count: { $sum: 1 }, total: { $sum: '$approvedLimit' } } },
    ]),
    CreditLimit.aggregate([
      { $match: { status: 'ACTIVE' } },
      { $group: { _id: '$grade', count: { $sum: 1 }, total: { $sum: '$approvedLimit' } } },
      { $sort: { _id: 1 } },
    ]),
    CreditLimit.aggregate([
      { $match: { status: 'ACTIVE' } },
      { $group: { _id: '$segment', count: { $sum: 1 }, total: { $sum: '$approvedLimit' } } },
      { $sort: { _id: 1 } },
    ]),
  ]);

  const { params } = await getActiveConfig();
  const [reviewsByStatus, renewalsDue, autoFrozen30d, reviewActions30d] = await Promise.all([
    LimitReview.aggregate([{ $match: { status: { $in: ['PENDING_DECISION', 'PROPOSED'] } } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    CreditLimit.countDocuments({ status: 'ACTIVE', expiryDate: { $lte: new Date(Date.now() + params.renewal.windowDays * 86_400_000) } }),
    LimitReview.countDocuments({ 'autoAction.action': 'FREEZE', runAt: { $gte: since } }),
    LimitReview.aggregate([
      { $match: { status: 'APPLIED', 'decision.at': { $gte: since } } },
      { $group: { _id: '$proposal.action', count: { $sum: 1 } } },
    ]),
  ]);
  const d = decided[0] ?? { approved: 0, declined: 0, autoDeclined: 0, avgTatHours: null };
  res.json({
    applicationsByStatus: Object.fromEntries(byStatus.map((s) => [s._id, s.count])),
    pendingApprovalsByRole: Object.fromEntries(pendingByRole.map((s) => [s._id, s.count])),
    last30Days: {
      approved: d.approved,
      declined: d.declined,
      autoDeclined: d.autoDeclined,
      approvalRatePct: d.approved + d.declined ? Math.round((d.approved / (d.approved + d.declined)) * 1000) / 10 : null,
      avgTurnaroundHours: d.avgTatHours === null ? null : Math.round(d.avgTatHours * 10) / 10,
      topDeclineReasons: declineReasons.map((r) => ({
        code: r._id,
        description: params.rules.find((rule) => rule.code === r._id)?.description,
        count: r.count,
      })),
    },
    limits: Object.fromEntries(limits.map((l) => [l._id, { count: l.count, total: l.total }])),
    activeLimitsByGrade: limitsByGrade.map((g) => ({ grade: g._id, count: g.count, total: g.total })),
    activeLimitsBySegment: limitsBySegment.map((g) => ({ segment: g._id, count: g.count, total: g.total })),
    lifecycle: {
      reviewsPendingDecision: reviewsByStatus.find((r) => r._id === 'PENDING_DECISION')?.count ?? 0,
      reviewsAwaitingApproval: reviewsByStatus.find((r) => r._id === 'PROPOSED')?.count ?? 0,
      renewalsDue,
      autoFrozenLast30Days: autoFrozen30d,
      reviewActionsLast30Days: Object.fromEntries(reviewActions30d.map((r) => [r._id, r.count])),
    },
  });
});

// ---------------------------------------------------------------- portfolio reports
// Head-office roles see the whole bank; branch staff see their own branch.

const monthsQuery = z.object({ months: z.coerce.number().int().min(1).max(36).default(12) });

reportsRouter.get('/portfolio', async (req, res) => {
  res.json({ branch: branchScope(req.actor), ...(await livePortfolio(branchScope(req.actor))) });
});

reportsRouter.get('/flow', async (req, res) => {
  const { months } = parse(monthsQuery, req.query);
  res.json(await applicationFlow(branchScope(req.actor), months));
});

reportsRouter.get('/reviews', async (req, res) => {
  const { months } = parse(monthsQuery, req.query);
  res.json(await reviewOutcomes(branchScope(req.actor), months));
});

reportsRouter.get('/trend', async (req, res) => {
  const { days } = parse(z.object({ days: z.coerce.number().int().min(7).max(1100).default(365) }), req.query);
  res.json(await portfolioTrend(branchScope(req.actor), days));
});

/** Extracts hold customer names and NRCs: managers and head office only, and every download is audited. */
const exporters = requireRoles('BRANCH_MANAGER', 'CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE', 'RISK_ADMIN', 'ADMIN');

function sendCsv(res: import('express').Response, name: string, body: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(body);
}

reportsRouter.get('/export/limits.csv', exporters, async (req, res) => {
  const branch = branchScope(req.actor);
  const csv = await limitsCsv(branch);
  await audit(req.actor, 'REPORT_EXPORTED', 'Report', 'limits', { branch });
  sendCsv(res, `credit-limits-${mmtDay(new Date())}.csv`, csv);
});

reportsRouter.get('/export/applications.csv', exporters, async (req, res) => {
  const q = parse(z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }), req.query);
  // Whole Myanmar days, `to` included.
  const from = new Date(`${q.from}T00:00:00+06:30`);
  const to = new Date(new Date(`${q.to}T00:00:00+06:30`).getTime() + 86_400_000);
  if (!(from < to) || to.getTime() - from.getTime() > 366 * 86_400_000) throw badRequest('Choose a period of up to one year, with "from" before "to"');
  const branch = branchScope(req.actor);
  const csv = await applicationsCsv(branch, from, to);
  await audit(req.actor, 'REPORT_EXPORTED', 'Report', 'applications', { branch, from: q.from, to: q.to });
  sendCsv(res, `applications-${q.from}-to-${q.to}.csv`, csv);
});
