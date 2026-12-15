/**
 * Periodic review of live credit limits.
 *  - The system runs the review (scheduled or on demand) and may auto-freeze.
 *  - A credit analyst proposes the action (maker); a different checker approves it.
 *  - Increases must be approved by the final-step role of the approval tier for the new amount.
 */
import { z } from 'zod';
import { Actor, SYSTEM_ACTOR, actorRef } from '../../common/actor.js';
import { addDays } from '../../common/money.js';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors.js';
import { REVIEW_CHECKER_ROLES, REVIEW_MAKER_ROLES, REVIEW_RUNNER_ROLES } from '../../common/roles.js';
import { Application } from '../../models/Application.js';
import { Types } from 'mongoose';
import { CreditLimit, CreditLimitDocument, LIVE_LIMIT_STATUSES } from '../../models/CreditLimit.js';
import { nextNumber } from '../../models/Counter.js';
import { LimitReview, LimitReviewDocument, OPEN_REVIEW_STATUSES, REVIEW_ACTIONS, ReviewAction } from '../../models/LimitReview.js';
import { hasRole } from '../../middleware/auth.js';
import { audit } from '../audit/audit.service.js';
import { buildAssessmentInput } from '../assessment/assessment.service.js';
import { runAssessment, selectApprovalTier } from '../assessment/engine.js';
import { getActiveConfig } from '../config/config.service.js';
import type { Grade, Segment } from '../config/productConfig.schema.js';
import { evaluateReview } from './review.engine.js';

type LimitDoc = CreditLimitDocument;

const monthsSince = (from: Date, now: Date) =>
  Math.max(0, (now.getFullYear() - from.getFullYear()) * 12 + (now.getMonth() - from.getMonth()));

export async function hasOpenReview(limitId: Types.ObjectId | string) {
  return LimitReview.exists({ creditLimitId: limitId, status: { $in: OPEN_REVIEW_STATUSES } });
}

/** Runs one review. Returns the saved review. */
export async function runReview(limit: LimitDoc, trigger: 'SCHEDULED' | 'MANUAL', actor: Actor, now = new Date()) {
  if (!(LIVE_LIMIT_STATUSES as readonly string[]).includes(limit.status)) {
    throw conflict(`Only active or frozen limits are reviewed (this one is ${limit.status})`);
  }
  if (await hasOpenReview(limit._id)) throw conflict('This limit already has a review waiting for a decision');

  const app = await Application.findById(limit.applicationId);
  if (!app?.assessment) throw conflict('The originating application or its assessment is missing');
  const cfg = await getActiveConfig();
  const p = cfg.params;

  const input = await buildAssessmentInput(app, cfg, now, {
    requestedLimit: p.limits.maxLimit,
    extraEmploymentMonths: monthsSince(app.submittedAt ?? app.createdAt, now),
  });
  const assessment = runAssessment(input, p);
  const outcome = evaluateReview(
    {
      now,
      limit: {
        status: limit.status as 'ACTIVE' | 'FROZEN',
        approvedLimit: limit.approvedLimit,
        validFrom: limit.validFrom,
        freezeSource: (limit.freezeSource as 'REVIEW' | 'MANUAL' | undefined) ?? null,
      },
      origin: {
        segment: app.assessment.segment as Segment,
        grade: app.assessment.score.grade as Grade,
        assessedIncome: app.assessment.income.assessed as number,
      },
      assessment,
    },
    p,
  );

  const review = await LimitReview.create({
    reviewNumber: await nextNumber('RV'),
    creditLimitId: limit._id,
    limitNumber: limit.limitNumber,
    applicationId: app._id,
    customer: { nrc: limit.customer?.nrc, fullName: limit.customer?.fullName },
    trigger,
    requestedBy: actorRef(actor),
    runAt: now,
    configVersion: cfg.version,
    before: {
      status: limit.status,
      approvedLimit: limit.approvedLimit,
      availableLimit: limit.availableLimit,
      grade: limit.grade,
      segment: limit.segment,
    },
    snapshot: {
      facts: outcome.facts,
      ruleResults: outcome.ruleResults,
      score: assessment.score,
      income: assessment.income,
      limit: assessment.limit,
      screening: assessment.screening,
      guarantors: assessment.guarantors,
      cbs: assessment.cbs,
      origin: { segment: app.assessment.segment, grade: app.assessment.score.grade, assessedIncome: app.assessment.income.assessed },
    },
    recommendation: outcome.recommendation,
    status: outcome.needsDecision ? 'PENDING_DECISION' : 'CLOSED',
    closedNote: outcome.needsDecision ? undefined : 'No change needed',
  });

  const update: Record<string, unknown> = {
    lastReviewedAt: now,
    nextReviewDueAt: addDays(now, p.review.frequencyDays),
    lastReviewId: review._id,
  };
  if (outcome.autoFreeze) {
    const frozen = await CreditLimit.updateOne(
      { _id: limit._id, status: 'ACTIVE' },
      {
        ...update,
        status: 'FROZEN',
        freezeSource: 'REVIEW',
        $push: {
          events: {
            at: now,
            type: 'FROZEN',
            by: actorRef(SYSTEM_ACTOR),
            reason: `Review ${review.reviewNumber}: ${outcome.recommendation.reasons.map((r) => r.code).join(', ')}`,
          },
        },
      },
    );
    if (frozen.modifiedCount === 1) {
      review.autoAction = { action: 'FREEZE', at: now };
      await review.save();
      await audit(SYSTEM_ACTOR, 'LIMIT_AUTO_FROZEN', 'CreditLimit', String(limit._id), { review: review.reviewNumber });
    }
  } else {
    await CreditLimit.updateOne({ _id: limit._id }, update);
  }

  await audit(actor, 'LIMIT_REVIEWED', 'CreditLimit', String(limit._id), {
    review: review.reviewNumber,
    trigger,
    recommendation: outcome.recommendation.action,
    status: review.status,
  });
  return review;
}

export async function runReviewOnDemand(actor: Actor, limitId: string) {
  if (!hasRole(actor, ...REVIEW_RUNNER_ROLES)) throw forbidden('Only credit staff can run a review');
  const limit = await CreditLimit.findById(limitId);
  if (!limit) throw notFound('Credit limit');
  return runReview(limit, 'MANUAL', actor);
}

/** Scheduled job: review every live limit whose review is due and that has no open review. */
export async function runDueReviews(now = new Date(), batchSize = 200) {
  const { params } = await getActiveConfig();
  if (!params.review.enabled) return { reviewed: 0, failed: 0 };
  const open = await LimitReview.distinct('creditLimitId', { status: { $in: OPEN_REVIEW_STATUSES } });
  const due = await CreditLimit.find({
    status: { $in: LIVE_LIMIT_STATUSES },
    _id: { $nin: open },
    $or: [{ nextReviewDueAt: { $lte: now } }, { nextReviewDueAt: null }],
  })
    .sort({ nextReviewDueAt: 1 })
    .limit(batchSize);

  let reviewed = 0;
  let failed = 0;
  for (const limit of due) {
    try {
      await runReview(limit, 'SCHEDULED', SYSTEM_ACTOR, now);
      reviewed++;
    } catch (e) {
      failed++;
      console.error(`Review of ${limit.limitNumber} failed`, e);
    }
  }
  return { reviewed, failed };
}

/** Reviews whose limit is no longer live cannot be acted on. */
export async function supersedeStaleReviews() {
  const open = await LimitReview.find({ status: { $in: OPEN_REVIEW_STATUSES } }).select('creditLimitId');
  if (!open.length) return 0;
  const live = new Set(
    (await CreditLimit.find({ _id: { $in: open.map((r) => r.creditLimitId) }, status: { $in: LIVE_LIMIT_STATUSES } }).select('_id')).map(
      (l) => String(l._id),
    ),
  );
  const stale = open.filter((r) => !live.has(String(r.creditLimitId))).map((r) => r._id);
  if (!stale.length) return 0;
  const res = await LimitReview.updateMany(
    { _id: { $in: stale }, status: { $in: OPEN_REVIEW_STATUSES } },
    { status: 'SUPERSEDED', closedNote: 'Limit is no longer active or frozen' },
  );
  return res.modifiedCount;
}

// ---------------------------------------------------------------- maker-checker decision

export const proposeSchema = z.object({
  action: z.enum(REVIEW_ACTIONS),
  newLimit: z.number().positive().optional(),
  comment: z.string().min(3, 'A comment is required').max(2000),
});

const ALLOWED_FROM: Record<ReviewAction, string[]> = {
  NO_CHANGE: ['ACTIVE', 'FROZEN'],
  DECREASE: ['ACTIVE', 'FROZEN'],
  INCREASE: ['ACTIVE'],
  FREEZE: ['ACTIVE', 'FROZEN'], // FROZEN: confirm an automatic freeze
  UNFREEZE: ['FROZEN'],
  CANCEL: ['ACTIVE', 'FROZEN'],
};

async function loadReview(id: string) {
  const review = await LimitReview.findById(id);
  if (!review) throw notFound('Review');
  const limit = await CreditLimit.findById(review.creditLimitId);
  if (!limit) throw notFound('Credit limit');
  return { review, limit };
}

async function validateAction(review: LimitReviewDocument, limit: LimitDoc, action: ReviewAction, newLimit?: number) {
  const p = (await getActiveConfig()).params;
  if (!ALLOWED_FROM[action].includes(limit.status)) {
    throw conflict(`${action} is not possible while the limit is ${limit.status}`);
  }
  if (action === 'DECREASE' || action === 'INCREASE') {
    if (newLimit === undefined) throw badRequest('newLimit is required to change the limit');
    if (newLimit % p.limits.roundingUnit !== 0) throw badRequest(`Limit must be a multiple of ${p.limits.roundingUnit.toLocaleString()}`);
    if (action === 'DECREASE') {
      if (newLimit >= limit.approvedLimit) throw badRequest('A decrease must be below the current limit');
      if (newLimit < p.limits.minLimit) throw badRequest(`Below the product minimum ${p.limits.minLimit.toLocaleString()}: freeze or cancel instead`);
    } else {
      const max = review.recommendation?.maxEligibleLimit ?? 0;
      if (newLimit <= limit.approvedLimit) throw badRequest('An increase must be above the current limit');
      if (newLimit > max) throw badRequest(`This review supports an increase up to ${max.toLocaleString()} at most`);
    }
  } else if (newLimit !== undefined) {
    throw badRequest(`newLimit is only used for DECREASE and INCREASE`);
  }
  return p;
}

export async function proposeReviewAction(actor: Actor, id: string, input: z.infer<typeof proposeSchema>) {
  if (!hasRole(actor, ...REVIEW_MAKER_ROLES)) throw forbidden('Only credit analysts can propose a review decision');
  const { review, limit } = await loadReview(id);
  if (review.status !== 'PENDING_DECISION') throw conflict(`Review is ${review.status}`);
  await validateAction(review, limit, input.action, input.newLimit);

  review.proposal = { action: input.action, newLimit: input.newLimit, comment: input.comment, by: actorRef(actor), at: new Date() };
  review.status = 'PROPOSED';
  await review.save();
  await audit(actor, 'REVIEW_PROPOSED', 'LimitReview', id, { action: input.action, newLimit: input.newLimit });
  return review;
}

export async function decideReviewAction(actor: Actor, id: string, outcome: 'APPROVE' | 'REJECT', comment?: string) {
  if (!hasRole(actor, ...REVIEW_CHECKER_ROLES)) throw forbidden('You cannot approve review decisions');
  const { review, limit } = await loadReview(id);
  if (review.status !== 'PROPOSED' || !review.proposal?.action) throw conflict(`Review is ${review.status}`);
  if (review.proposal.by?.userId === actor.userId) throw forbidden('Maker-checker: you cannot approve your own proposal');
  const action = review.proposal.action as ReviewAction;
  const newLimit = review.proposal.newLimit ?? undefined;
  const now = new Date();

  if (outcome === 'REJECT') {
    if (!comment?.trim()) throw badRequest('A comment is required when rejecting');
    review.rejectedProposals.push({ ...review.toObject().proposal, rejectedBy: actorRef(actor), rejectedAt: now, comment });
    review.set('proposal', undefined);
    review.status = 'PENDING_DECISION';
    await review.save();
    await audit(actor, 'REVIEW_PROPOSAL_REJECTED', 'LimitReview', id, { action, comment });
    return review;
  }

  const p = await validateAction(review, limit, action, newLimit);
  if (action === 'INCREASE') {
    const finalRole = selectApprovalTier(newLimit!, p).steps.at(-1)!.role;
    if (!actor.roles.includes(finalRole)) {
      throw forbidden(`An increase to ${newLimit!.toLocaleString()} must be approved by ${finalRole.replace(/_/g, ' ').toLowerCase()}`);
    }
  }

  await applyToLimit(limit, action, newLimit, actor, `Review ${review.reviewNumber}: ${review.proposal.comment}`, now);
  review.decision = { outcome: 'APPROVED', comment, by: actorRef(actor), at: now };
  review.status = 'APPLIED';
  await review.save();
  await audit(actor, 'REVIEW_APPLIED', 'LimitReview', id, { action, newLimit, limit: limit.limitNumber });
  return review;
}

/** Applies a decided action with an optimistic guard so concurrent changes cannot be overwritten. */
async function applyToLimit(limit: LimitDoc, action: ReviewAction, newLimit: number | undefined, actor: Actor, reason: string, now: Date) {
  const guard = { _id: limit._id, status: limit.status, approvedLimit: limit.approvedLimit, availableLimit: limit.availableLimit };
  const event = (type: string) => ({ $push: { events: { at: now, type, by: actorRef(actor), reason } } });
  let update: Record<string, unknown>;

  switch (action) {
    case 'NO_CHANGE':
      update = event('REVIEWED_NO_CHANGE');
      break;
    case 'FREEZE':
      update = limit.status === 'FROZEN'
        ? { freezeSource: 'REVIEW', ...event('FREEZE_CONFIRMED') }
        : { status: 'FROZEN', freezeSource: 'REVIEW', ...event('FROZEN') };
      break;
    case 'UNFREEZE':
      update = { status: 'ACTIVE', $unset: { freezeSource: 1 }, ...event('UNFROZEN') };
      break;
    case 'CANCEL':
      update = { status: 'CANCELLED', ...event('CANCELLED') };
      break;
    case 'DECREASE':
    case 'INCREASE': {
      // Drawdowns happen outside the LOS: keep the drawn amount, move the ceiling.
      const drawn = Math.max(0, limit.approvedLimit - limit.availableLimit);
      update = {
        approvedLimit: newLimit,
        availableLimit: Math.max(0, newLimit! - drawn),
        $push: {
          events: {
            at: now,
            type: action === 'INCREASE' ? 'INCREASED' : 'DECREASED',
            by: actorRef(actor),
            reason: `${limit.approvedLimit.toLocaleString()} → ${newLimit!.toLocaleString()}. ${reason}`,
          },
        },
      };
      break;
    }
  }
  const res = await CreditLimit.updateOne(guard, update);
  if (res.modifiedCount !== 1) throw conflict('The limit changed since this review was proposed. Run a new review.');
}
