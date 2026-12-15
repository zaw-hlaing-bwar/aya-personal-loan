/**
 * Step-by-step approval chain with maker-checker, following the APPLICATION_APPROVAL workflow:
 *  - steps run in order; only the current step can act
 *  - the acting user must hold one of the step's roles
 *  - a step needs its number of approvals from different people
 *  - the maker can never act, and one user signs at most once per round
 *  - every required document must be verified before any approval
 *  - where the step allows it, approvers may lower (never raise) the limit, with a comment
 */
import { z } from 'zod';
import { Actor, actorRef } from '../../common/actor.js';
import { addDays, addMonths } from '../../common/money.js';
import { badRequest, conflict, forbidden } from '../../common/errors.js';
import { ApplicationDocument } from '../../models/Application.js';
import { audit } from '../audit/audit.service.js';
import { buildChecklist } from '../assessment/assessment.service.js';
import { getActiveConfig } from '../config/config.service.js';
import type { Segment } from '../config/productConfig.schema.js';
import { loadApplication, pushTimeline } from '../applications/applications.service.js';
import { approveStep, cannotSign, closeStep, remainingApprovals, type RunStep } from '../workflows/engine.js';

export const approvalActionSchema = z.object({
  action: z.enum(['APPROVE', 'RETURN', 'REJECT']),
  comment: z.string().max(2000).optional(),
  approvedLimit: z.number().positive().optional(),
  reasonCode: z.string().max(50).optional(),
});

export const DECLINE_REASON_CODES = [
  'INSUFFICIENT_INCOME',
  'HIGH_DEBT_BURDEN',
  'POOR_REPAYMENT_HISTORY',
  'UNVERIFIABLE_INFORMATION',
  'GUARANTOR_UNSUITABLE',
  'POLICY_EXCEPTION_NOT_APPROVED',
  'SUSPECTED_FRAUD',
  'OTHER',
] as const;

/** Why this actor may not act on the current step, or null if they may. */
const stepsOf = (app: ApplicationDocument) => app.approval!.steps as unknown as RunStep[];

export function cannotActReason(actor: Actor, app: ApplicationDocument): string | null {
  if (app.status !== 'PENDING_APPROVAL' || !app.approval) return `Application is ${app.status}`;
  return cannotSign(stepsOf(app), app.approval.currentStep ?? 0, actor, {
    excluded: [{ userId: app.maker?.userId, reason: 'Maker-checker: the maker cannot approve their own application' }],
  });
}

/** The limit currently on the table: the latest approver's figure, or the system's proposal. */
export function currentProposedLimit(app: ApplicationDocument): number {
  let limit = app.approval!.proposedLimit ?? 0;
  for (const s of stepsOf(app)) {
    for (const a of s.approvals ?? []) if (a.approvedLimit != null) limit = a.approvedLimit;
    if (!(s.approvals ?? []).length && s.status === 'APPROVED' && s.approvedLimit != null) limit = s.approvedLimit;
  }
  return limit;
}

export async function actOnApproval(actor: Actor, id: string, input: z.infer<typeof approvalActionSchema>) {
  const app = await loadApplication(actor, id);
  const reason = cannotActReason(actor, app);
  if (reason) throw forbidden(reason);

  const cfg = await getActiveConfig();
  const p = cfg.params;
  const round = app.approval!;
  const idx = round.currentStep ?? 0;
  const step = round.steps[idx];
  const now = new Date();

  if ((input.action === 'RETURN' || input.action === 'REJECT') && !input.comment?.trim()) {
    throw badRequest('A comment is required to return or reject');
  }

  if (input.action === 'APPROVE') {
    const segment = app.assessment.segment as Segment;
    const unverified = buildChecklist(app, segment, p).filter((i) => i.required && !i.verified);
    if (unverified.length) {
      throw badRequest(
        'All required documents must be verified before approval',
        unverified.map((u) => ({ type: u.type, label: u.label, owner: u.owner, guarantor: u.guarantorName })),
        'DOCUMENTS_NOT_VERIFIED',
      );
    }
    const proposed = currentProposedLimit(app);
    const limit = input.approvedLimit ?? proposed;
    if (limit > proposed) throw badRequest(`Approved limit cannot exceed the proposed ${proposed.toLocaleString()}`);
    if (limit < proposed) {
      if (!step.canReduceLimit) throw badRequest(`The step "${step.name}" cannot change the limit`);
      if (!input.comment?.trim()) throw badRequest('A comment is required when reducing the limit');
    }
    if (limit < p.limits.minLimit) {
      throw badRequest(`Limit is below the product minimum of ${p.limits.minLimit.toLocaleString()}. Reject instead.`);
    }
    if (limit % p.limits.roundingUnit !== 0) {
      throw badRequest(`Limit must be a multiple of ${p.limits.roundingUnit.toLocaleString()}`);
    }

    const steps = stepsOf(app);
    const r = approveStep(steps, idx, { ...actorRef(actor), at: now, comment: input.comment, approvedLimit: limit });
    app.markModified('approval.steps');

    if (!r.stepDone) {
      pushTimeline(app, actor, 'STEP_SIGNED', undefined,
        `${step.name}: ${remainingApprovals(steps[idx])} more approval(s) needed${input.comment ? `. ${input.comment}` : ''}`);
    } else if (!r.runDone) {
      round.currentStep = r.next;
      pushTimeline(app, actor, 'STEP_APPROVED', undefined, `${step.name}${input.comment ? `: ${input.comment}` : ''}`);
    } else {
      round.outcome = 'APPROVED';
      round.endedAt = now;
      app.finalDecision = {
        decision: 'APPROVED', approvedLimit: limit, decidedAt: now, decidedBy: actorRef(actor), auto: false, reasons: [],
      };
      pushTimeline(app, actor, 'FINAL_APPROVED', undefined, `${step.name}: limit ${limit.toLocaleString()}`);
      app.offer = {
        limit,
        currency: p.product.currency,
        interestRatePct: app.assessment.pricing.annualRatePct,
        processingFeePct: app.assessment.pricing.processingFeePct,
        limitValidityMonths: p.offer.limitValidityMonths,
        issuedAt: now,
        expiresAt: addDays(now, p.offer.offerExpiryDays),
        status: 'OFFERED',
      };
      pushTimeline(app, actor, 'OFFER_ISSUED', 'OFFERED', `Valid until ${addDays(now, p.offer.offerExpiryDays).toISOString().slice(0, 10)}`);
    }
  } else if (input.action === 'RETURN') {
    closeStep(stepsOf(app), idx, 'RETURNED', { ...actorRef(actor), at: now, comment: input.comment });
    app.markModified('approval.steps');
    round.outcome = 'RETURNED';
    round.endedAt = now;
    pushTimeline(app, actor, 'RETURNED_TO_MAKER', 'RETURNED', `${step.name}: ${input.comment}`);
  } else {
    const code = input.reasonCode ?? 'OTHER';
    if (!(DECLINE_REASON_CODES as readonly string[]).includes(code)) throw badRequest(`Unknown reason code ${code}`);
    closeStep(stepsOf(app), idx, 'REJECTED', { ...actorRef(actor), at: now, comment: input.comment }, code);
    app.markModified('approval.steps');
    round.outcome = 'REJECTED';
    round.endedAt = now;
    app.finalDecision = {
      decision: 'DECLINED', approvedLimit: 0, decidedAt: now, decidedBy: actorRef(actor), auto: false,
      reasons: [`${code}: ${input.comment}`],
    };
    pushTimeline(app, actor, 'REJECTED', 'DECLINED', `${step.name}: ${code} – ${input.comment}`);
  }

  await app.save();
  await audit(actor, `APPROVAL_${input.action}`, 'Application', id, {
    step: step.name,
    roles: step.roles,
    approvedLimit: input.action === 'APPROVE' ? currentProposedLimit(app) : undefined,
    reasonCode: input.reasonCode,
    comment: input.comment,
  });
  return app;
}

export function limitExpiry(from: Date, months: number) {
  return addMonths(from, months);
}
