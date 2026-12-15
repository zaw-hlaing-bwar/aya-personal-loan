import { z } from 'zod';
import { Actor, actorRef } from '../../common/actor.js';
import { forbidden } from '../../common/errors.js';
import { MAKER_ROLES } from '../../common/roles.js';
import { hasRole } from '../../middleware/auth.js';
import { Application } from '../../models/Application.js';
import { nextNumber } from '../../models/Counter.js';
import { PreAssessment, PreAssessmentOutcome } from '../../models/PreAssessment.js';
import { audit } from '../audit/audit.service.js';
import { getActiveConfig } from '../config/config.service.js';
import type { ProductParams } from '../config/productConfig.schema.js';
import { buildAssessmentInput } from '../assessment/assessment.service.js';
import { Assessment, GuarantorCheck, Recommendation, runAssessment } from '../assessment/engine.js';
import { applicantSchema, existingBusinessReason, validateEmployer } from '../applications/applications.service.js';

export const runPreAssessmentSchema = z.object({
  consent: z.literal(true, { error: 'The customer must consent before bank data is checked' }),
  // Only what the check needs; the rest of the application is collected at the formal application.
  applicant: applicantSchema.pick({
    fullName: true, nrc: true, dateOfBirth: true, phone: true, residenceYears: true, employment: true,
    payrollAccountNo: true, mobileRegisteredOwnName: true, declaredMonthlyIncome: true, declaredMonthlyObligations: true,
  }),
  // The allowed range is rule E09, so that the customer gets its message.
  tenorMonths: z.number().int().min(1).max(120),
});

const OUTCOME: Record<Recommendation, PreAssessmentOutcome> = { APPROVE: 'ELIGIBLE', REFER: 'REFER', DECLINE: 'NOT_ELIGIBLE' };

/** Data that exists only once a formal application is made: uploaded documents and guarantors. */
const isDeferredFact = (fact: string) => fact.startsWith('documents.') || fact.startsWith('guarantor.');
const isDeferred = (r: ProductParams['rules'][number]) => isDeferredFact(r.fact) || (r.when ?? []).some((c) => isDeferredFact(c.fact));

/**
 * Guarantors are nominated at the formal application. The scorecard assumes the minimum number
 * will be eligible, as every formal application must have them.
 */
const pendingGuarantor = (i: number): GuarantorCheck => ({
  guarantorId: `pending-${i + 1}`, fullName: 'To be nominated at formal application', nrc: '', age: 0, monthlyIncome: 0,
  negativeListHit: false, sanctionsHit: false, activeGuarantees: 0, cbsCurrentDpd: null, cbsHasWrittenOff: null,
  eligible: true, reasons: [],
});

/** The constraint that caps the range. Capacity is measured at the product maximum, so "requested" means that. */
function limitedBy(a: Assessment): string | undefined {
  const code = a.limit.bindingConstraint === 'REQUESTED' ? 'PRODUCT_MAX' : a.limit.bindingConstraint;
  return a.limit.constraints.find((c) => c.code === code)?.label;
}

/** Knock-outs carry the customer message of their reject code; referrals and grade declines the engine's reason. */
function reasonsOf(a: Assessment): { code: string; message: string; messageMy?: string }[] {
  return a.eligibility.eligible
    ? a.reasons
    : a.eligibility.messages.map((m) => ({ code: m.rejectCode, message: m.en, messageMy: m.my }));
}

/**
 * Indicative eligibility before a formal application: the same policy rules, scorecard and amount
 * calculation as an application, on the customer's declared details plus core banking data.
 * Rules on documents and guarantors are left for the formal application.
 * Nothing is created except the pre-assessment record.
 */
export async function runPreAssessment(actor: Actor, input: z.infer<typeof runPreAssessmentSchema>, now = new Date()) {
  if (!hasRole(actor, ...MAKER_ROLES)) throw forbidden('Only branch officers can run a pre-assessment');
  await validateEmployer(input.applicant.employment.employerId);
  const cfg = await getActiveConfig();
  const p = cfg.params;

  let assessment: Assessment | undefined;
  let outcome: PreAssessmentOutcome;
  let reasons: ReturnType<typeof reasonsOf>;
  let deferredChecks: string[] = [];
  const blocked = await existingBusinessReason(input.applicant.nrc);
  if (blocked) {
    outcome = 'NOT_ELIGIBLE';
    reasons = [{ code: 'EXISTING_BUSINESS', message: blocked }];
  } else {
    // An unsaved application lets the check gather exactly the data a formal application would.
    const draft = new Application({
      applicant: input.applicant, requestedLimit: p.limits.maxLimit, tenorMonths: input.tenorMonths, guarantors: [],
    });
    const engineInput = await buildAssessmentInput(draft, cfg, now);
    engineInput.guarantors = Array.from({ length: p.guarantor.minCount }, (_, i) => pendingGuarantor(i));
    deferredChecks = p.rules.filter((r) => r.enabled && isDeferred(r)).map((r) => r.description);
    assessment = runAssessment(engineInput, { ...p, rules: p.rules.filter((r) => !isDeferred(r)) });
    // Checks the data source cannot make (E10 with AYA Pay) are also still open.
    deferredChecks.push(...assessment.ruleResults.filter((r) => r.manual).map((r) => `${r.description}: staff to confirm`));
    outcome = OUTCOME[assessment.recommendation];
    reasons = reasonsOf(assessment);
  }

  const eligible = outcome !== 'NOT_ELIGIBLE' && assessment !== undefined;
  const doc = await PreAssessment.create({
    number: await nextNumber('PA'),
    createdBy: { ...actorRef(actor), branchCode: actor.branchCode },
    consent: { given: true, at: now },
    applicant: input.applicant,
    tenorMonths: input.tenorMonths,
    outcome,
    indicativeRange: eligible ? { min: p.limits.minLimit, max: assessment!.limit.eligibleAmount } : undefined,
    limitedBy: eligible ? limitedBy(assessment!) : undefined,
    reasons,
    deferredChecks,
    configVersion: cfg.version,
    assessment,
  });
  await audit(actor, 'PRE_ASSESSMENT_RUN', 'PreAssessment', String(doc._id), { number: doc.number, outcome });
  return doc;
}
