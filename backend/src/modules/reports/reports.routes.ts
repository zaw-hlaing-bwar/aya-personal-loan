import { Router } from 'express';
import { Application } from '../../models/Application.js';
import { CreditLimit } from '../../models/CreditLimit.js';
import { visibilityFilter } from '../applications/applications.service.js';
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
      topDeclineReasons: declineReasons.map((r) => ({ code: r._id, count: r.count })),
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
