/**
 * Step-by-step approval chain with maker-checker:
 *  - steps run in order; only the current step can act
 *  - the acting user must hold the step's role
 *  - the maker can never act, and one user can act on only one step per round
 *  - every required document must be verified before any approval
 *  - approvers may lower (never raise) the proposed limit, with a comment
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
export function cannotActReason(actor: Actor, app: ApplicationDocument): string | null {
  if (app.status !== 'PENDING_APPROVAL' || !app.approval) return `Application is ${app.status}`;
  const step = app.approval.steps[app.approval.currentStep ?? 0];
  if (!step || step.status !== 'PENDING') return 'No step is waiting for action';
  if (!actor.roles.includes(step.role!)) return `Current step "${step.name}" requires role ${step.role}`;
  if (app.maker?.userId === actor.userId) return 'Maker-checker: the maker cannot approve their own application';
  if (app.approval.steps.some((s) => s.actedBy?.userId === actor.userId)) {
    return 'You have already acted on another step of this application';
  }
  return null;
}

/** The limit currently on the table: the last approver's figure, or the system's proposal. */
export function currentProposedLimit(app: ApplicationDocument): number {
  const approved = app.approval!.steps.filter((s) => s.status === 'APPROVED' && s.approvedLimit != null);
  return approved.length ? approved[approved.length - 1].approvedLimit! : app.approval!.proposedLimit ?? 0;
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
      if (!p.approval.approverCanReduceLimit) throw badRequest('Approvers cannot change the limit under current policy');
      if (!input.comment?.trim()) throw badRequest('A comment is required when reducing the limit');
    }
    if (limit < p.limits.minLimit) {
      throw badRequest(`Limit is below the product minimum of ${p.limits.minLimit.toLocaleString()}. Reject instead.`);
    }
    if (limit % p.limits.roundingUnit !== 0) {
      throw badRequest(`Limit must be a multiple of ${p.limits.roundingUnit.toLocaleString()}`);
    }

    Object.assign(step, { status: 'APPROVED', actedBy: actorRef(actor), actedAt: now, comment: input.comment, approvedLimit: limit });
    const isLast = idx === round.steps.length - 1;

    if (!isLast) {
      round.currentStep = idx + 1;
      round.steps[idx + 1].status = 'PENDING';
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
    Object.assign(step, { status: 'RETURNED', actedBy: actorRef(actor), actedAt: now, comment: input.comment });
    round.outcome = 'RETURNED';
    round.endedAt = now;
    pushTimeline(app, actor, 'RETURNED_TO_MAKER', 'RETURNED', `${step.name}: ${input.comment}`);
  } else {
    const code = input.reasonCode ?? 'OTHER';
    if (!(DECLINE_REASON_CODES as readonly string[]).includes(code)) throw badRequest(`Unknown reason code ${code}`);
    Object.assign(step, { status: 'REJECTED', actedBy: actorRef(actor), actedAt: now, comment: input.comment, reasonCode: code });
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
    role: step.role,
    approvedLimit: step.approvedLimit,
    reasonCode: input.reasonCode,
    comment: input.comment,
  });
  return app;
}

export function limitExpiry(from: Date, months: number) {
  return addMonths(from, months);
}
