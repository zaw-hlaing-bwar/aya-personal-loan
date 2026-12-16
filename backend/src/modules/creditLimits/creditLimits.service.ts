import { z } from 'zod';
import { Actor, actorRef } from '../../common/actor.js';
import { addDays, addMonths } from '../../common/money.js';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors.js';
import { MAKER_ROLES } from '../../common/roles.js';
import { approveStep, cannotSign, type RunStep } from '../workflows/engine.js';
import { assertMaker, routeLimitAction } from '../workflows/limitActions.js';
import { Application } from '../../models/Application.js';
import { CreditLimit, LIMIT_STATUSES } from '../../models/CreditLimit.js';
import { LimitReview, OPEN_REVIEW_STATUSES } from '../../models/LimitReview.js';
import { getActiveConfig } from '../config/config.service.js';
import { supersedeStaleReviews } from '../reviews/reviews.service.js';
import { nextNumber } from '../../models/Counter.js';
import { hasRole } from '../../middleware/auth.js';
import { audit } from '../audit/audit.service.js';
import { loadApplication, pushTimeline } from '../applications/applications.service.js';

export const acceptOfferSchema = z.object({
  method: z.enum(['SIGNATURE', 'OTP']),
  comment: z.string().max(1000).optional(),
});

/**
 * Customer accepted the offer: create the credit limit (the "hand-off" is saving it here).
 * Idempotent: the unique applicationId on CreditLimit prevents duplicates on retry.
 */
export async function acceptOffer(actor: Actor, id: string, input: z.infer<typeof acceptOfferSchema>) {
  if (!hasRole(actor, ...MAKER_ROLES)) throw forbidden('Only branch officers can record customer acceptance');
  const app = await loadApplication(actor, id);
  if (app.status !== 'OFFERED' || !app.offer) throw conflict(`No open offer (application is ${app.status})`);

  const now = new Date();
  const { params } = await getActiveConfig();

  // A renewal replaces the limit it renews; the drawn amount carries over.
  const old = app.type === 'RENEWAL' ? await CreditLimit.findById(app.renewalOfLimitId) : null;
  if (app.type === 'RENEWAL') {
    if (!old) throw conflict('The limit being renewed no longer exists');
    const alreadyDone = old.status === 'RENEWED' && old.renewedBy;
    if (!alreadyDone && !['ACTIVE', 'EXPIRED'].includes(old.status)) {
      throw conflict(`The limit being renewed is ${old.status}; the renewal cannot be completed`);
    }
  }

  let limit = await CreditLimit.findOne({ applicationId: app._id });
  if (!limit) {
    const other = await CreditLimit.findOne({
      'customer.nrc': app.applicant.nrc,
      status: { $in: ['ACTIVE', 'FROZEN'] },
      ...(old ? { _id: { $ne: old._id } } : {}),
    }).lean();
    if (other) throw conflict(`Customer already holds credit limit ${other.limitNumber}`);
    const drawn = old ? Math.max(0, old.approvedLimit - old.availableLimit) : 0;
    limit = await CreditLimit.create({
      limitNumber: await nextNumber('CL'),
      applicationId: app._id,
      applicationNumber: app.applicationNumber,
      customer: {
        nrc: app.applicant.nrc,
        fullName: app.applicant.fullName,
        cbsCustomerId: app.applicant.cbsCustomerId ?? undefined,
        phone: app.applicant.phone,
      },
      employerId: app.applicant.employment?.employerId,
      segment: app.assessment?.segment,
      grade: app.assessment?.score?.grade,
      currency: app.offer.currency ?? undefined,
      approvedLimit: app.offer.limit!,
      availableLimit: Math.max(0, app.offer.limit! - drawn),
      interestRatePct: app.offer.interestRatePct ?? undefined,
      processingFeePct: app.offer.processingFeePct ?? undefined,
      validFrom: now,
      expiryDate: addMonths(now, app.offer.limitValidityMonths ?? 12),
      status: 'ACTIVE',
      productConfigVersion: app.assessment?.configVersion,
      nextReviewDueAt: addDays(now, params.review.frequencyDays),
      renewalOf: old?._id,
      events: [
        {
          at: now,
          type: 'ACTIVATED',
          by: actorRef(actor),
          reason: `Offer accepted (${input.method})${old ? `; renews ${old.limitNumber}, drawn ${drawn.toLocaleString()} carried over` : ''}`,
        },
      ],
    });
  }

  if (old && old.status !== 'RENEWED') {
    await CreditLimit.updateOne(
      { _id: old._id, status: old.status },
      {
        status: 'RENEWED',
        renewedBy: limit._id,
        $push: { events: { at: now, type: 'RENEWED', by: actorRef(actor), reason: `Replaced by ${limit.limitNumber}` } },
      },
    );
    await LimitReview.updateMany(
      { creditLimitId: old._id, status: { $in: OPEN_REVIEW_STATUSES } },
      { status: 'SUPERSEDED', closedNote: `Limit renewed as ${limit.limitNumber}` },
    );
    await audit(actor, 'LIMIT_RENEWED', 'CreditLimit', String(old._id), { newLimit: limit.limitNumber });
  }

  app.offer.status = 'ACCEPTED';
  app.offer.respondedAt = now;
  app.offer.acceptanceMethod = input.method;
  app.offer.recordedBy = actorRef(actor);
  app.offer.comment = input.comment;
  app.creditLimitId = limit._id;
  pushTimeline(app, actor, 'OFFER_ACCEPTED', 'LIMIT_ACTIVE', `${limit.limitNumber} via ${input.method}`);
  await app.save();
  await audit(actor, 'LIMIT_ACTIVATED', 'CreditLimit', String(limit._id), {
    applicationNumber: app.applicationNumber,
    approvedLimit: limit.approvedLimit,
  });
  return { application: app, creditLimit: limit };
}

export async function rejectOffer(actor: Actor, id: string, comment: string) {
  if (!hasRole(actor, ...MAKER_ROLES)) throw forbidden('Only branch officers can record the customer response');
  if (!comment?.trim()) throw badRequest('A comment is required');
  const app = await loadApplication(actor, id);
  if (app.status !== 'OFFERED' || !app.offer) throw conflict(`No open offer (application is ${app.status})`);
  app.offer.status = 'REJECTED';
  app.offer.respondedAt = new Date();
  app.offer.recordedBy = actorRef(actor);
  app.offer.comment = comment;
  pushTimeline(app, actor, 'OFFER_REJECTED', 'OFFER_REJECTED', comment);
  await app.save();
  await audit(actor, 'OFFER_REJECTED', 'Application', id, { comment });
  return app;
}

type LimitStatus = (typeof LIMIT_STATUSES)[number];
export type LimitOp = 'freeze' | 'unfreeze' | 'cancel';
const TRANSITIONS: Record<LimitOp, { action: 'FREEZE' | 'UNFREEZE' | 'CANCEL'; from: LimitStatus[]; to: LimitStatus; event: string; set?: Record<string, unknown> }> = {
  freeze: { action: 'FREEZE', from: ['ACTIVE'], to: 'FROZEN', event: 'FROZEN', set: { freezeSource: 'MANUAL' } },
  unfreeze: { action: 'UNFREEZE', from: ['FROZEN'], to: 'ACTIVE', event: 'UNFROZEN', set: { $unset: { freezeSource: 1 } } },
  cancel: { action: 'CANCEL', from: ['ACTIVE', 'FROZEN'], to: 'CANCELLED', event: 'CANCELLED' },
};
const OP_OF: Record<string, LimitOp> = { FREEZE: 'freeze', UNFREEZE: 'unfreeze', CANCEL: 'cancel' };

async function applyTransition(actor: Actor, id: string, op: LimitOp, reason: string, extraUnset: Record<string, 1> = {}) {
  const t = TRANSITIONS[op];
  const set = { ...(t.set ?? {}) } as Record<string, unknown>;
  const unset = { ...((set.$unset as Record<string, 1>) ?? {}), ...extraUnset };
  delete set.$unset;
  const limit = await CreditLimit.findOneAndUpdate(
    { _id: id, status: { $in: t.from } },
    { ...set, ...(Object.keys(unset).length ? { $unset: unset } : {}), status: t.to, $push: { events: { at: new Date(), type: t.event, by: actorRef(actor), reason } } },
    { returnDocument: 'after' },
  );
  if (!limit) {
    if (!(await CreditLimit.exists({ _id: id }))) throw notFound('Credit limit');
    throw conflict(`Limit cannot be ${t.event.toLowerCase()} from its current status`);
  }
  await audit(actor, `LIMIT_${t.event}`, 'CreditLimit', id, { reason });
  return limit;
}

/**
 * Requests a manual freeze, unfreeze or cancellation. The LIMIT_ACTION workflow decides who
 * may request it and who must approve it; with no approval steps it applies at once.
 */
export async function changeLimitStatus(actor: Actor, id: string, op: LimitOp, reason: string) {
  if (!reason?.trim()) throw badRequest('A reason is required');
  const t = TRANSITIONS[op];
  if (!t) throw badRequest('Unknown operation');
  const limit = await CreditLimit.findById(id);
  if (!limit) throw notFound('Credit limit');
  if (!t.from.includes(limit.status as LimitStatus)) throw conflict(`Limit cannot be ${t.event.toLowerCase()} from its current status`);
  if (limit.pendingAction?.action) throw conflict(`A ${limit.pendingAction.action.toLowerCase()} request is already waiting for approval`);
  const { route, run } = await routeLimitAction({
    action: t.action, origin: 'MANUAL', amount: limit.approvedLimit,
    newAmount: op === 'cancel' ? 0 : limit.approvedLimit, segment: limit.segment ?? null, grade: limit.grade ?? null,
  });
  assertMaker(route, actor);
  if (run.steps.length === 0) return applyTransition(actor, id, op, reason);

  const pendingAction = { action: t.action, reason, requestedBy: actorRef(actor), requestedAt: new Date(), run };
  const updated = await CreditLimit.findOneAndUpdate(
    { _id: id, pendingAction: { $exists: false }, status: { $in: t.from } },
    { pendingAction, $push: { events: { at: new Date(), type: `${t.action}_REQUESTED`, by: actorRef(actor), reason: `${route.name}: ${reason}` } } },
    { returnDocument: 'after' },
  );
  if (!updated) throw conflict('The limit changed; reload and try again');
  await audit(actor, 'LIMIT_ACTION_REQUESTED', 'CreditLimit', id, { action: t.action, route: route.name, reason });
  return updated;
}

type PendingAction = { requestedBy?: { userId?: string | null } | null; run?: { currentStep?: number | null; steps: unknown } | null };

/** Why the actor may not sign the pending action, or null when they may. */
function cannotDecide(pa: PendingAction, actor: Actor): string | null {
  return cannotSign(pa.run!.steps as RunStep[], pa.run!.currentStep ?? 0, actor, {
    excluded: [{ userId: pa.requestedBy?.userId, reason: 'Maker-checker: you cannot approve your own request' }],
  });
}

/** What the actor may do with the limit's pending action, for the screen; null when none is waiting. */
export function pendingActionPermissions(pa: PendingAction | null | undefined, actor: Actor) {
  if (!pa?.run) return null;
  const cannotDecideReason = cannotDecide(pa, actor);
  return { canDecide: cannotDecideReason === null, cannotDecideReason, canWithdraw: pa.requestedBy?.userId === actor.userId };
}

/** A checker signs (or rejects) the pending manual action. The last signature applies it. */
export async function decideLimitAction(actor: Actor, id: string, decision: 'APPROVE' | 'REJECT', comment?: string) {
  const limit = await CreditLimit.findById(id);
  if (!limit) throw notFound('Credit limit');
  const pa = limit.pendingAction;
  if (!pa?.action || !pa.run) throw conflict('No action is waiting for approval on this limit');
  const steps = pa.run.steps as unknown as RunStep[];
  const current = pa.run.currentStep ?? 0;
  const why = cannotDecide(pa, actor);
  if (why) throw forbidden(why);
  const signedBefore = steps[current].approvals?.length ?? 0;
  const guard = { _id: id, 'pendingAction.requestedAt': pa.requestedAt, 'pendingAction.run.currentStep': current };
  const now = new Date();

  if (decision === 'REJECT') {
    if (!comment?.trim()) throw badRequest('A comment is required when rejecting');
    const res = await CreditLimit.updateOne(guard, {
      $unset: { pendingAction: 1 },
      $push: { events: { at: now, type: `${pa.action}_REJECTED`, by: actorRef(actor), reason: comment } },
    });
    if (res.modifiedCount !== 1) throw conflict('The request changed; reload and try again');
    await audit(actor, 'LIMIT_ACTION_REJECTED', 'CreditLimit', id, { action: pa.action, comment });
    return CreditLimit.findById(id);
  }

  const r = approveStep(steps, current, { ...actorRef(actor), at: now, comment });
  if (!r.runDone) {
    const res = await CreditLimit.updateOne(
      { ...guard, [`pendingAction.run.steps.${current}.approvals`]: { $size: signedBefore } },
      { 'pendingAction.run.steps': steps, 'pendingAction.run.currentStep': r.next },
    );
    if (res.modifiedCount !== 1) throw conflict('The request changed; reload and try again');
    await audit(actor, 'LIMIT_ACTION_SIGNED', 'CreditLimit', id, { action: pa.action, step: steps[current].name });
    return CreditLimit.findById(id);
  }
  const reason = `${pa.reason} (requested by ${pa.requestedBy?.name}${comment ? `; ${comment}` : ''})`;
  return applyTransition(actor, id, OP_OF[pa.action], reason, { pendingAction: 1 });
}

/** The requester takes back a pending action. */
export async function withdrawLimitAction(actor: Actor, id: string) {
  const limit = await CreditLimit.findById(id);
  if (!limit?.pendingAction?.action) throw conflict('No action is waiting on this limit');
  if (limit.pendingAction.requestedBy?.userId !== actor.userId) throw forbidden('Only the requester can withdraw it');
  await CreditLimit.updateOne(
    { _id: id, 'pendingAction.requestedAt': limit.pendingAction.requestedAt },
    { $unset: { pendingAction: 1 }, $push: { events: { at: new Date(), type: `${limit.pendingAction.action}_WITHDRAWN`, by: actorRef(actor), reason: 'Withdrawn by requester' } } },
  );
  await audit(actor, 'LIMIT_ACTION_WITHDRAWN', 'CreditLimit', id, { action: limit.pendingAction.action });
  return CreditLimit.findById(id);
}

/** Periodic housekeeping: expire offers and limits past their dates. */
export async function runExpiryJob(now = new Date()) {
  const offers = await Application.find({ status: 'OFFERED', 'offer.expiresAt': { $lt: now } });
  for (const app of offers) {
    app.offer!.status = 'EXPIRED';
    app.timeline.push({ at: now, by: { userId: 'SYSTEM', name: 'System' }, action: 'OFFER_EXPIRED', fromStatus: 'OFFERED', toStatus: 'OFFER_EXPIRED' });
    app.status = 'OFFER_EXPIRED';
    await app.save().catch(() => undefined); // a concurrent update wins; next run retries
  }
  const limits = await CreditLimit.updateMany(
    { status: { $in: ['ACTIVE', 'FROZEN'] }, expiryDate: { $lt: now } },
    { status: 'EXPIRED', $push: { events: { at: now, type: 'EXPIRED', by: { userId: 'SYSTEM', name: 'System' }, reason: 'Validity ended' } } },
  );
  const reviewsSuperseded = await supersedeStaleReviews();
  return { offersExpired: offers.length, limitsExpired: limits.modifiedCount, reviewsSuperseded };
}
