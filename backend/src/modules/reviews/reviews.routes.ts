import { Router } from 'express';
import { z } from 'zod';
import { LimitReview, REVIEW_STATUSES } from '../../models/LimitReview.js';
import { notFound } from '../../common/errors.js';
import { objectIdSchema, parse } from '../../common/validate.js';
import { requireRoles } from '../../middleware/auth.js';
import { REVIEW_CHECKER_ROLES, REVIEW_MAKER_ROLES } from '../../common/roles.js';
import { decideReviewAction, proposeReviewAction, proposeSchema, runDueReviews } from './reviews.service.js';

export const reviewsRouter = Router();
const viewers = requireRoles('CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE', 'RISK_ADMIN', 'ADMIN');

reviewsRouter.get('/', viewers, async (req, res) => {
  const q = parse(
    z.object({
      status: z.enum(REVIEW_STATUSES).optional(),
      open: z.enum(['true', 'false']).optional(),
      creditLimitId: objectIdSchema.optional(),
    }),
    req.query,
  );
  const filter: Record<string, unknown> = {};
  if (q.status) filter.status = q.status;
  if (q.open === 'true') filter.status = { $in: ['PENDING_DECISION', 'PROPOSED'] };
  if (q.creditLimitId) filter.creditLimitId = q.creditLimitId;
  res.json(await LimitReview.find(filter).select('-snapshot').sort({ runAt: -1 }).limit(300).lean());
});

reviewsRouter.get('/:id', viewers, async (req, res) => {
  const r = await LimitReview.findById(parse(objectIdSchema, req.params.id)).lean();
  if (!r) throw notFound('Review');
  res.json(r);
});

reviewsRouter.post('/:id/propose', requireRoles(...REVIEW_MAKER_ROLES), async (req, res) => {
  res.json(await proposeReviewAction(req.actor, parse(objectIdSchema, req.params.id), parse(proposeSchema, req.body)));
});

const commentBody = z.object({ comment: z.string().max(2000).optional() });
reviewsRouter.post('/:id/approve', requireRoles(...REVIEW_CHECKER_ROLES), async (req, res) => {
  const { comment } = parse(commentBody, req.body ?? {});
  res.json(await decideReviewAction(req.actor, parse(objectIdSchema, req.params.id), 'APPROVE', comment));
});
reviewsRouter.post('/:id/reject', requireRoles(...REVIEW_CHECKER_ROLES), async (req, res) => {
  const { comment } = parse(commentBody, req.body ?? {});
  res.json(await decideReviewAction(req.actor, parse(objectIdSchema, req.params.id), 'REJECT', comment));
});

/** Runs the scheduled batch now (it also runs hourly). */
reviewsRouter.post('/run-due', requireRoles('CREDIT_HEAD', 'ADMIN'), async (_req, res) => {
  res.json(await runDueReviews());
});
