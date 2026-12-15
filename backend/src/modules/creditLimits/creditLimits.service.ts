import { z } from 'zod';
import { Actor, actorRef } from '../../common/actor.js';
import { addMonths } from '../../common/money.js';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors.js';
import { LIMIT_ADMIN_ROLES, MAKER_ROLES } from '../../common/roles.js';
import { Application } from '../../models/Application.js';
import { CreditLimit, LIMIT_STATUSES } from '../../models/CreditLimit.js';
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
  let limit = await CreditLimit.findOne({ applicationId: app._id });
  if (!limit) {
    const other = await CreditLimit.findOne({ 'customer.nrc': app.applicant.nrc, status: { $in: ['ACTIVE', 'FROZEN'] } }).lean();
    if (other) throw conflict(`Customer already holds credit limit ${other.limitNumber}`);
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
      availableLimit: app.offer.limit!,
      interestRatePct: app.offer.interestRatePct ?? undefined,
      processingFeePct: app.offer.processingFeePct ?? undefined,
      validFrom: now,
      expiryDate: addMonths(now, app.offer.limitValidityMonths ?? 12),
      status: 'ACTIVE',
      productConfigVersion: app.assessment?.configVersion,
      events: [{ at: now, type: 'ACTIVATED', by: actorRef(actor), reason: `Offer accepted (${input.method})` }],
    });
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
const TRANSITIONS: Record<string, { from: LimitStatus[]; to: LimitStatus; event: string }> = {
  freeze: { from: ['ACTIVE'], to: 'FROZEN', event: 'FROZEN' },
  unfreeze: { from: ['FROZEN'], to: 'ACTIVE', event: 'UNFROZEN' },
  cancel: { from: ['ACTIVE', 'FROZEN'], to: 'CANCELLED', event: 'CANCELLED' },
};

export async function changeLimitStatus(actor: Actor, id: string, op: keyof typeof TRANSITIONS, reason: string) {
  if (!hasRole(actor, ...LIMIT_ADMIN_ROLES)) throw forbidden('Only credit managers can change limit status');
  if (!reason?.trim()) throw badRequest('A reason is required');
  const t = TRANSITIONS[op];
  if (!t) throw badRequest('Unknown operation');
  const limit = await CreditLimit.findOneAndUpdate(
    { _id: id, status: { $in: t.from } },
    { status: t.to, $push: { events: { at: new Date(), type: t.event, by: actorRef(actor), reason } } },
    { returnDocument: 'after' },
  );
  if (!limit) {
    if (!(await CreditLimit.exists({ _id: id }))) throw notFound('Credit limit');
    throw conflict(`Limit cannot be ${t.event.toLowerCase()} from its current status`);
  }
  await audit(actor, `LIMIT_${t.event}`, 'CreditLimit', id, { reason });
  return limit;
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
  return { offersExpired: offers.length, limitsExpired: limits.modifiedCount };
}
