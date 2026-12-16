import { Router } from 'express';
import { nrcMatch } from '../../common/nrc.js';
import { Types } from 'mongoose';
import { z } from 'zod';
import { CreditLimit, LIMIT_STATUSES } from '../../models/CreditLimit.js';
import { notFound } from '../../common/errors.js';
import { objectIdSchema, parse } from '../../common/validate.js';
import { changeLimitStatus, decideLimitAction, pendingActionPermissions, withdrawLimitAction } from './creditLimits.service.js';
import { hasRole } from '../../middleware/auth.js';
import { Application, OPEN_STATUSES } from '../../models/Application.js';
import { LimitReview, OPEN_REVIEW_STATUSES } from '../../models/LimitReview.js';
import { getActiveConfig } from '../config/config.service.js';
import { renewalWindowOpensAt, startRenewal } from './renewal.service.js';
import { runReviewOnDemand } from '../reviews/reviews.service.js';

export const creditLimitsRouter = Router();

/** Branch-only users see limits created from their branch's applications. */
async function branchFilter(actor: Express.Request['actor']) {
  if (hasRole(actor, 'ADMIN', 'CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE', 'RISK_ADMIN')) return {};
  const ids = await Application.find({ 'maker.branchCode': actor.branchCode ?? '__none__', creditLimitId: { $ne: null } })
    .distinct('creditLimitId');
  return { _id: { $in: ids } };
}

/** Adds renewal and review status the UI needs. */
async function decorate<T extends { _id: Types.ObjectId; status: string; expiryDate: Date }>(limits: T[]) {
  const { params } = await getActiveConfig();
  const ids = limits.map((l) => l._id);
  const [renewals, reviews] = await Promise.all([
    Application.find({ renewalOfLimitId: { $in: ids }, status: { $in: OPEN_STATUSES } }).select('renewalOfLimitId applicationNumber status').lean(),
    LimitReview.find({ creditLimitId: { $in: ids }, status: { $in: OPEN_REVIEW_STATUSES } }).select('creditLimitId reviewNumber status').lean(),
  ]);
  const renewalBy = new Map(renewals.map((r) => [String(r.renewalOfLimitId), r]));
  const reviewBy = new Map(reviews.map((r) => [String(r.creditLimitId), r]));
  const now = new Date();
  return limits.map((l) => {
    const opensAt = renewalWindowOpensAt(l.expiryDate, params.renewal.windowDays);
    const r = renewalBy.get(String(l._id));
    const rv = reviewBy.get(String(l._id));
    return {
      ...l,
      renewal: {
        windowOpensAt: opensAt,
        due: l.status === 'ACTIVE' && now >= opensAt,
        openApplication: r ? { _id: r._id, applicationNumber: r.applicationNumber, status: r.status } : null,
      },
      openReview: rv ? { _id: rv._id, reviewNumber: rv.reviewNumber, status: rv.status } : null,
    };
  });
}

creditLimitsRouter.get('/', async (req, res) => {
  const q = parse(
    z.object({
      status: z.enum(LIMIT_STATUSES).optional(),
      q: z.string().max(100).optional(),
      renewalDue: z.enum(['true', 'false']).optional(),
      /** Limits with a manual action waiting for approval. */
      pendingAction: z.enum(['true', 'false']).optional(),
    }),
    req.query,
  );
  const filter: Record<string, unknown> = { ...(await branchFilter(req.actor)) };
  if (q.status) filter.status = q.status;
  if (q.pendingAction === 'true') filter['pendingAction.action'] = { $exists: true };
  if (q.renewalDue === 'true') {
    const { params } = await getActiveConfig();
    filter.status = 'ACTIVE';
    filter.expiryDate = { $lte: new Date(Date.now() + params.renewal.windowDays * 86_400_000) };
  }
  if (q.q) {
    const rx = new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ limitNumber: rx }, { 'customer.fullName': rx }, { 'customer.nrc': rx }, { applicationNumber: rx }, ...nrcMatch(q.q, 'customer.nrc')];
  }
  const limits = await CreditLimit.find(filter).sort({ createdAt: -1 }).limit(500).lean();
  res.json(await decorate(limits));
});

creditLimitsRouter.get('/:id', async (req, res) => {
  const id = parse(objectIdSchema, req.params.id);
  const limit = await CreditLimit.findOne({ _id: id, ...(await branchFilter(req.actor)) }).lean();
  if (!limit) throw notFound('Credit limit');
  const [decorated] = await decorate([limit]);
  const reviews = await LimitReview.find({ creditLimitId: id }).select('-snapshot').sort({ runAt: -1 }).limit(50).lean();
  const linked = await CreditLimit.find({ _id: { $in: [limit.renewalOf, limit.renewedBy].filter(Boolean) } })
    .select('limitNumber')
    .lean();
  const numberOf = (x: unknown) => linked.find((k) => String(k._id) === String(x))?.limitNumber ?? null;
  res.json({
    ...decorated, reviews, renewalOfNumber: numberOf(limit.renewalOf), renewedByNumber: numberOf(limit.renewedBy),
    pendingActionPermissions: pendingActionPermissions(limit.pendingAction, req.actor),
  });
});

creditLimitsRouter.post('/:id/review', async (req, res) => {
  res.status(201).json(await runReviewOnDemand(req.actor, parse(objectIdSchema, req.params.id)));
});

creditLimitsRouter.post('/:id/renew', async (req, res) => {
  res.status(201).json(await startRenewal(req.actor, parse(objectIdSchema, req.params.id)));
});

const reasonBody = z.object({ reason: z.string().min(3).max(1000) });
// Who may request and who must approve is set by the LIMIT_ACTION workflow.
for (const op of ['freeze', 'unfreeze', 'cancel'] as const) {
  creditLimitsRouter.post(`/:id/${op}`, async (req, res) => {
    const { reason } = parse(reasonBody, req.body ?? {});
    res.json(await changeLimitStatus(req.actor, parse(objectIdSchema, req.params.id), op, reason));
  });
}
const decisionBody = z.object({ comment: z.string().max(1000).optional() });
creditLimitsRouter.post('/:id/pending-action/approve', async (req, res) => {
  const { comment } = parse(decisionBody, req.body ?? {});
  res.json(await decideLimitAction(req.actor, parse(objectIdSchema, req.params.id), 'APPROVE', comment));
});
creditLimitsRouter.post('/:id/pending-action/reject', async (req, res) => {
  const { comment } = parse(decisionBody, req.body ?? {});
  res.json(await decideLimitAction(req.actor, parse(objectIdSchema, req.params.id), 'REJECT', comment));
});
creditLimitsRouter.post('/:id/pending-action/withdraw', async (req, res) => {
  res.json(await withdrawLimitAction(req.actor, parse(objectIdSchema, req.params.id)));
});
