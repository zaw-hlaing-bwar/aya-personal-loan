import { z } from 'zod';
import { Types } from 'mongoose';
import { Actor, actorRef } from '../../common/actor.js';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors.js';
import { MAKER_ROLES, Role } from '../../common/roles.js';
import { nrcSchema } from '../../common/validate.js';
import {
  Application,
  ApplicationDocument,
  ApplicationStatus,
  EDITABLE_STATUSES,
  OPEN_STATUSES,
} from '../../models/Application.js';
import { CreditLimit } from '../../models/CreditLimit.js';
import { Employer } from '../../models/Employer.js';
import { nextNumber } from '../../models/Counter.js';
import { PreAssessment } from '../../models/PreAssessment.js';
import { hasRole } from '../../middleware/auth.js';
import { audit } from '../audit/audit.service.js';
import { getActiveConfig } from '../config/config.service.js';
import { coreBanking } from '../corebanking/mockCoreBanking.js';
import { storage } from '../documents/storage.js';
import { assessApplication, buildChecklist, currentSegment } from '../assessment/assessment.service.js';
import type { Segment } from '../config/productConfig.schema.js';
import { EMPLOYMENT_TYPES } from '../assessment/eligibility.js';
import { applicationFacts } from '../workflows/facts.js';
import { approveStep, buildSteps, cannotSign, closeStep, selectRoute, type RunStep } from '../workflows/engine.js';
import { getActiveWorkflow } from '../workflows/workflow.service.js';

// ---------------------------------------------------------------- schemas

const address = z.object({
  line: z.string().max(300).optional(),
  township: z.string().max(100).optional(),
  region: z.string().max(100).optional(),
});
const pastDate = z.coerce.date().refine((d) => d < new Date(), 'Must be in the past');
const optDate = z.coerce.date().optional().nullable();
const amount = z.number().nonnegative();

export const applicantSchema = z.object({
  fullName: z.string().min(2).max(200),
  nrc: nrcSchema,
  dateOfBirth: pastDate,
  gender: z.enum(['M', 'F', 'OTHER']).optional(),
  maritalStatus: z.enum(['SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED']).optional(),
  phone: z.string().regex(/^(\+?95|0)9\d{7,10}$/, 'Myanmar mobile number, e.g. 09xxxxxxxxx'),
  email: z.string().email().optional().or(z.literal('')),
  address: address.optional(),
  // No .default(): in zod 4 a .partial() schema would still fill defaults and wipe stored values on PATCH.
  // Mongoose applies the defaults on create.
  residenceYears: z.number().min(0).max(100).optional(),
  dependents: z.number().int().min(0).max(30).optional(),
  employment: z.object({
    employerId: z.string().regex(/^[a-f0-9]{24}$/i).optional().nullable(),
    employerName: z.string().max(200).optional(),
    employmentType: z.enum(EMPLOYMENT_TYPES),
    position: z.string().max(200).optional(),
    /** Optional when joinDate is given: it is then worked out from the date. */
    employmentMonths: z.number().int().min(0).max(720).optional(),
    joinDate: optDate,
    previousJobStart: optDate,
    previousJobEnd: optDate,
    contractEndDate: optDate,
  }),
  // Digits only; the length is checked by rule E05 so that the customer gets its message.
  payrollAccountNo: z.string().regex(/^\d{1,20}$/, 'Digits only').optional().or(z.literal('')),
  mobileRegisteredOwnName: z.boolean().optional(),
  hrLetterDate: optDate,
  declaredMonthlyIncome: amount,
  declaredMonthlyObligations: amount.optional(),
  documentedMonthlyIncome: amount.optional().nullable(),
});

const tenor = z.number().int().min(1).max(120);

export const createApplicationSchema = z.object({
  applicant: applicantSchema,
  requestedLimit: z.number().positive(),
  tenorMonths: tenor.optional(),
  purpose: z.string().max(500).optional(),
  /** The pre-assessment this application follows on from, if any. */
  preAssessmentId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
});

export const updateApplicationSchema = z.object({
  applicant: applicantSchema.omit({ nrc: true }).partial().optional(),
  requestedLimit: z.number().positive().optional(),
  tenorMonths: tenor.optional(),
  purpose: z.string().max(500).optional(),
});

export const guarantorSchema = z.object({
  fullName: z.string().min(2).max(200),
  nrc: nrcSchema,
  dateOfBirth: pastDate,
  phone: z.string().regex(/^(\+?95|0)9\d{7,10}$/, 'Myanmar mobile number, e.g. 09xxxxxxxxx'),
  address: address.optional(),
  relationship: z.string().min(2).max(100),
  employerName: z.string().max(200).optional(),
  occupation: z.string().max(200).optional(),
  monthlyIncome: amount,
});

// ---------------------------------------------------------------- helpers

/** Credit-side roles see every application; branch-only users see their branch. */
const CENTRAL_ROLES: Role[] = ['ADMIN', 'CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE', 'RISK_ADMIN'];

/** The branch a user is limited to, or null for head-office roles that see every branch. */
export function branchScope(actor: Actor): string | null {
  return hasRole(actor, ...CENTRAL_ROLES) ? null : actor.branchCode ?? '__none__';
}

/** Limits a query to the user's branch; `field` is where the record keeps the branch of the staff who made it. */
export function visibilityFilter(actor: Actor, field = 'maker.branchCode'): Record<string, unknown> {
  const branch = branchScope(actor);
  return branch === null ? {} : { [field]: branch };
}

export async function loadApplication(actor: Actor, id: string): Promise<ApplicationDocument> {
  if (!Types.ObjectId.isValid(id)) throw notFound('Application');
  const app = await Application.findOne({ _id: id, ...visibilityFilter(actor) });
  if (!app) throw notFound('Application');
  await expireOfferIfDue(app);
  return app;
}

export function pushTimeline(app: ApplicationDocument, actor: Actor, action: string, toStatus?: ApplicationStatus, comment?: string) {
  const from = app.status;
  if (toStatus) app.status = toStatus;
  app.timeline.push({ at: new Date(), by: actorRef(actor), action, fromStatus: from, toStatus: app.status, comment });
}

function assertMakerCanEdit(actor: Actor, app: ApplicationDocument) {
  if (app.maker?.userId !== actor.userId) throw forbidden('Only the maker of this application can change it');
  if (!EDITABLE_STATUSES.includes(app.status as ApplicationStatus)) {
    throw conflict(`Application cannot be edited while ${app.status}`);
  }
}

export async function validateEmployer(employerId?: string | null) {
  if (!employerId) return;
  const emp = await Employer.findOne({ _id: employerId, active: true }).lean();
  if (!emp) throw badRequest('Employer not found or inactive');
}

/** Why this customer cannot start a new application (an open one, or a live limit), or null. */
export async function existingBusinessReason(nrc: string): Promise<string | null> {
  const open = await Application.findOne({ 'applicant.nrc': nrc, status: { $in: OPEN_STATUSES } }).lean();
  if (open) return `Customer already has an open application ${open.applicationNumber} (${open.status})`;
  const limit = await CreditLimit.findOne({ 'customer.nrc': nrc, status: { $in: ['ACTIVE', 'FROZEN'] } }).lean();
  if (limit) return `Customer already holds credit limit ${limit.limitNumber} (${limit.status}). To extend it, use Renew on the limit.`;
  return null;
}

export async function expireOfferIfDue(app: ApplicationDocument, now = new Date()) {
  if (app.status === 'OFFERED' && app.offer?.expiresAt && app.offer.expiresAt < now) {
    app.offer.status = 'EXPIRED';
    app.timeline.push({
      at: now, by: { userId: 'SYSTEM', name: 'System' }, action: 'OFFER_EXPIRED',
      fromStatus: 'OFFERED', toStatus: 'OFFER_EXPIRED',
    });
    app.status = 'OFFER_EXPIRED';
    await app.save();
  }
}

// ---------------------------------------------------------------- create / update

export async function createApplication(actor: Actor, input: z.infer<typeof createApplicationSchema>) {
  if (!hasRole(actor, ...MAKER_ROLES)) throw forbidden('Only branch officers can create applications');
  const nrc = input.applicant.nrc;

  const blocked = await existingBusinessReason(nrc);
  if (blocked) throw conflict(blocked);

  // A pre-assessment the application follows on from: same customer, visible to this user, not yet used.
  const pre = input.preAssessmentId
    ? await PreAssessment.findOne({ _id: input.preAssessmentId, ...visibilityFilter(actor, 'createdBy.branchCode') }).lean()
    : null;
  if (input.preAssessmentId && (!pre || pre.applicant.nrc !== nrc || pre.applicationId)) {
    throw badRequest('Pre-assessment not found, for another NRC, or already used for an application');
  }

  await validateEmployer(input.applicant.employment.employerId);
  const cbs = await coreBanking.findCustomerByNrc(nrc);

  const app = new Application({
    applicationNumber: await nextNumber('PL'),
    status: 'DRAFT',
    maker: { ...actorRef(actor), branchCode: actor.branchCode },
    applicant: { ...input.applicant, cbsCustomerId: cbs?.customerId },
    requestedLimit: input.requestedLimit,
    tenorMonths: input.tenorMonths,
    purpose: input.purpose,
  });
  pushTimeline(app, actor, 'CREATED', 'DRAFT', pre ? `From pre-assessment ${pre.number}` : undefined);
  await app.save();
  if (pre) await PreAssessment.updateOne({ _id: pre._id }, { applicationId: app._id });
  await audit(actor, 'APPLICATION_CREATED', 'Application', String(app._id), {
    applicationNumber: app.applicationNumber,
    preAssessmentNumber: pre?.number,
  });
  return app;
}

export async function updateApplication(actor: Actor, id: string, input: z.infer<typeof updateApplicationSchema>) {
  const app = await loadApplication(actor, id);
  assertMakerCanEdit(actor, app);
  if (input.applicant) {
    await validateEmployer(input.applicant.employment?.employerId);
    const current = app.toObject().applicant;
    app.set('applicant', { ...current, ...input.applicant });
  }
  if (input.requestedLimit !== undefined) app.requestedLimit = input.requestedLimit;
  if (input.tenorMonths !== undefined) app.tenorMonths = input.tenorMonths;
  if (input.purpose !== undefined) app.purpose = input.purpose;
  pushTimeline(app, actor, 'UPDATED');
  await app.save();
  await audit(actor, 'APPLICATION_UPDATED', 'Application', id, { fields: Object.keys(input) });
  return app;
}

// ---------------------------------------------------------------- guarantors

export async function addGuarantor(actor: Actor, id: string, input: z.infer<typeof guarantorSchema>) {
  const app = await loadApplication(actor, id);
  assertMakerCanEdit(actor, app);
  const { params } = await getActiveConfig();
  if (app.guarantors.length >= params.guarantor.maxCount) {
    throw badRequest(`At most ${params.guarantor.maxCount} guarantor(s) allowed`);
  }
  if (input.nrc === app.applicant.nrc) throw badRequest('The applicant cannot be their own guarantor');
  if (app.guarantors.some((g) => g.nrc === input.nrc)) throw conflict('This guarantor is already on the application');
  app.guarantors.push(input);
  pushTimeline(app, actor, 'GUARANTOR_ADDED', undefined, input.fullName);
  await app.save();
  await audit(actor, 'GUARANTOR_ADDED', 'Application', id, { nrc: input.nrc });
  return app;
}

export async function updateGuarantor(actor: Actor, id: string, gid: string, input: z.infer<typeof guarantorSchema>) {
  const app = await loadApplication(actor, id);
  assertMakerCanEdit(actor, app);
  const g = app.guarantors.id(gid);
  if (!g) throw notFound('Guarantor');
  if (input.nrc === app.applicant.nrc) throw badRequest('The applicant cannot be their own guarantor');
  if (app.guarantors.some((o) => o.nrc === input.nrc && String(o._id) !== gid)) {
    throw conflict('This guarantor is already on the application');
  }
  g.set(input);
  pushTimeline(app, actor, 'GUARANTOR_UPDATED', undefined, input.fullName);
  await app.save();
  await audit(actor, 'GUARANTOR_UPDATED', 'Application', id, { guarantorId: gid });
  return app;
}

export async function removeGuarantor(actor: Actor, id: string, gid: string) {
  const app = await loadApplication(actor, id);
  assertMakerCanEdit(actor, app);
  const g = app.guarantors.id(gid);
  if (!g) throw notFound('Guarantor');
  const docs = app.documents.filter((d) => String(d.guarantorId) === gid);
  docs.forEach((d) => app.documents.pull(d._id));
  app.guarantors.pull(g._id);
  pushTimeline(app, actor, 'GUARANTOR_REMOVED', undefined, g.fullName);
  await app.save();
  await Promise.all(docs.map((d) => d.storedName && storage.remove(d.storedName)));
  await audit(actor, 'GUARANTOR_REMOVED', 'Application', id, { guarantorId: gid });
  return app;
}

// ---------------------------------------------------------------- documents

export async function addDocument(
  actor: Actor,
  id: string,
  meta: { type: string; owner: 'APPLICANT' | 'GUARANTOR'; guarantorId?: string },
  file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
) {
  const app = await loadApplication(actor, id);
  assertMakerCanEdit(actor, app);
  const { params } = await getActiveConfig();
  if (!params.documents.some((d) => d.type === meta.type && d.owner === meta.owner)) {
    throw badRequest(`Unknown document type ${meta.type} for ${meta.owner}`);
  }
  if (meta.owner === 'GUARANTOR' && (!meta.guarantorId || !app.guarantors.id(meta.guarantorId))) {
    throw badRequest('guarantorId must reference a guarantor on this application');
  }
  const verification = await verificationRun(app, meta.type, meta.owner, params);
  const storedName = await storage.save(file.buffer, file.originalname);
  app.documents.push({
    type: meta.type,
    owner: meta.owner,
    guarantorId: meta.owner === 'GUARANTOR' ? new Types.ObjectId(meta.guarantorId) : undefined,
    fileName: file.originalname,
    storedName,
    mimeType: file.mimetype,
    size: file.size,
    uploadedBy: actorRef(actor),
    uploadedAt: new Date(),
    status: 'PENDING',
    verification,
  });
  pushTimeline(app, actor, 'DOCUMENT_UPLOADED', undefined, `${meta.owner} ${meta.type}`);
  try {
    await app.save();
  } catch (e) {
    await storage.remove(storedName);
    throw e;
  }
  await audit(actor, 'DOCUMENT_UPLOADED', 'Application', id, { type: meta.type, owner: meta.owner });
  return app;
}

export async function removeDocument(actor: Actor, id: string, docId: string) {
  const app = await loadApplication(actor, id);
  assertMakerCanEdit(actor, app);
  const doc = app.documents.id(docId);
  if (!doc) throw notFound('Document');
  if (doc.status === 'VERIFIED') throw conflict('A verified document cannot be deleted');
  app.documents.pull(doc._id);
  pushTimeline(app, actor, 'DOCUMENT_REMOVED', undefined, doc.type);
  await app.save();
  if (doc.storedName) await storage.remove(doc.storedName);
  await audit(actor, 'DOCUMENT_REMOVED', 'Application', id, { docId });
  return app;
}

/** The DOCUMENT_VERIFICATION workflow route for a document, as a run to store with it. */
async function verificationRun(app: ApplicationDocument, type: string, owner: string, p: Awaited<ReturnType<typeof getActiveConfig>>['params']) {
  const wf = await getActiveWorkflow('DOCUMENT_VERIFICATION');
  const segment = await currentSegment(app, p);
  const route = selectRoute(wf.definition, {
    documentType: type,
    documentOwner: owner,
    segment,
    requestedAmount: app.requestedLimit,
    applicationType: app.type ?? 'NEW',
  });
  return { workflowVersion: wf.version, routeName: route.name, currentStep: 0, steps: buildSteps(route) };
}

/**
 * Checker steps for documents, following the DOCUMENT_VERIFICATION workflow. The uploader and
 * the application's maker never verify; each step needs its number of different checkers.
 * A rejection at any step rejects the document.
 */
export async function verifyDocument(
  actor: Actor,
  id: string,
  docId: string,
  input: { status: 'VERIFIED' | 'REJECTED'; remark?: string },
) {
  const app = await loadApplication(actor, id);
  if (!['PENDING_APPROVAL', 'DRAFT', 'RETURNED'].includes(app.status)) {
    throw conflict(`Documents cannot be verified while ${app.status}`);
  }
  const doc = app.documents.id(docId);
  if (!doc) throw notFound('Document');
  if (doc.status !== 'PENDING') throw conflict(`Document is already ${doc.status}`);
  if (input.status === 'REJECTED' && !input.remark) throw badRequest('A remark is required when rejecting a document');
  if (!doc.verification?.steps?.length) {
    // Uploaded before workflows: start a run now.
    doc.set('verification', await verificationRun(app, doc.type, doc.owner, (await getActiveConfig()).params));
  }
  const run = doc.verification!;
  const steps = run.steps as unknown as RunStep[];
  const current = run.currentStep ?? 0;
  const reason = cannotSign(steps, current, actor, {
    excluded: [
      { userId: doc.uploadedBy?.userId, reason: 'Maker-checker: you cannot verify a document you uploaded' },
      { userId: app.maker?.userId, reason: 'Maker-checker: you cannot verify documents on your own application' },
    ],
  });
  if (reason) throw forbidden(reason);
  const signoff = { ...actorRef(actor), at: new Date(), comment: input.remark };
  let finalStatus: 'VERIFIED' | 'REJECTED' | null = null;
  if (input.status === 'REJECTED') {
    closeStep(steps, current, 'REJECTED', signoff);
    finalStatus = 'REJECTED';
  } else {
    const r = approveStep(steps, current, signoff);
    if (r.runDone) finalStatus = 'VERIFIED';
    else run.currentStep = r.next;
  }
  doc.markModified('verification');
  if (finalStatus) {
    doc.status = finalStatus;
    doc.remark = input.remark;
    doc.verifiedBy = actorRef(actor);
    doc.verifiedAt = new Date();
  } else {
    const step = steps[run.currentStep ?? 0];
    pushTimeline(app, actor, 'DOCUMENT_SIGNED', undefined, `${doc.type}: waiting for ${step.name}`);
    await app.save();
    await audit(actor, 'DOCUMENT_SIGNED', 'Application', id, { docId, type: doc.type });
    return app;
  }
  pushTimeline(app, actor, `DOCUMENT_${input.status}`, undefined, `${doc.type}${input.remark ? `: ${input.remark}` : ''}`);
  await app.save();
  await audit(actor, `DOCUMENT_${input.status}`, 'Application', id, { docId, type: doc.type });
  return app;
}

export async function checklistFor(app: ApplicationDocument) {
  const { params } = await getActiveConfig();
  const segment: Segment = (app.assessment?.segment as Segment) ?? (await currentSegment(app, params));
  return { segment, items: buildChecklist(app, segment, params) };
}

// ---------------------------------------------------------------- assessment & submission

export async function previewAssessment(actor: Actor, id: string) {
  const app = await loadApplication(actor, id);
  return assessApplication(app, await getActiveConfig());
}

export async function submitApplication(actor: Actor, id: string, comment?: string) {
  const app = await loadApplication(actor, id);
  assertMakerCanEdit(actor, app);
  const cfg = await getActiveConfig();
  const p = cfg.params;

  if (app.guarantors.length < p.guarantor.minCount) {
    throw badRequest(`At least ${p.guarantor.minCount} guarantor(s) are required`, undefined, 'GUARANTOR_REQUIRED');
  }

  const assessment = await assessApplication(app, cfg);
  const missing = buildChecklist(app, assessment.segment, p).filter((i) => i.required && !i.uploaded);
  if (missing.length > 0) {
    throw badRequest(
      'Required documents are missing',
      missing.map((m) => ({ type: m.type, label: m.label, owner: m.owner, guarantor: m.guarantorName })),
      'DOCUMENTS_MISSING',
    );
  }

  const resubmission = app.status === 'RETURNED';
  if (app.assessment) app.assessmentHistory.push(app.assessment);
  if (app.approval?.steps?.length) app.approvalHistory.push(app.approval);
  app.assessment = assessment;
  app.submittedAt = new Date();

  // Link the payroll employer found by core banking if the officer did not pick one.
  if (!app.applicant.employment?.employerId && assessment.employer) {
    app.set('applicant.employment.employerId', assessment.employer.id);
    app.set('applicant.employment.employerName', assessment.employer.name);
  }

  pushTimeline(app, actor, resubmission ? 'RESUBMITTED' : 'SUBMITTED', undefined, comment);

  if (assessment.autoDecline) {
    app.set('approval', undefined);
    app.finalDecision = {
      decision: 'DECLINED',
      approvedLimit: 0,
      decidedAt: new Date(),
      decidedBy: { userId: 'SYSTEM', name: 'System' },
      auto: true,
      reasons: assessment.reasons.map((r) => `${r.code}: ${r.message}`),
    };
    pushTimeline(
      app,
      { userId: 'SYSTEM', username: 'system', fullName: 'System', roles: [] },
      'AUTO_DECLINED',
      'DECLINED',
      assessment.reasons.map((r) => r.code).join(', '),
    );
  } else {
    const wf = await getActiveWorkflow('APPLICATION_APPROVAL');
    const route = selectRoute(wf.definition, applicationFacts(assessment, app));
    const steps = buildSteps(route);
    app.set('approval', {
      round: (app.approvalHistory?.length ?? 0) + 1,
      tierName: route.name,
      workflowVersion: wf.version,
      proposedLimit: assessment.limit.finalLimit,
      startedAt: new Date(),
      outcome: 'IN_PROGRESS',
      currentStep: 0,
      steps,
    });
    pushTimeline(
      app, actor, 'APPROVAL_STARTED', 'PENDING_APPROVAL',
      `${route.name} (workflow v${wf.version}): ${steps.map((s) => `${s.roles.join('/')}${s.approvalsRequired > 1 ? ` ×${s.approvalsRequired}` : ''}`).join(' → ')}`,
    );
  }

  await app.save();
  await audit(actor, resubmission ? 'APPLICATION_RESUBMITTED' : 'APPLICATION_SUBMITTED', 'Application', id, {
    grade: assessment.score.grade,
    score: assessment.score.total,
    recommendation: assessment.recommendation,
    limit: assessment.limit.finalLimit,
    autoDecline: assessment.autoDecline,
    configVersion: cfg.version,
  });
  return app;
}

export async function withdrawApplication(actor: Actor, id: string, comment: string) {
  const app = await loadApplication(actor, id);
  if (app.maker?.userId !== actor.userId) throw forbidden('Only the maker can withdraw the application');
  if (!['DRAFT', 'RETURNED', 'PENDING_APPROVAL'].includes(app.status)) {
    throw conflict(`Application cannot be withdrawn while ${app.status}`);
  }
  if (app.approval && app.approval.outcome === 'IN_PROGRESS') {
    app.approval.outcome = 'WITHDRAWN';
    app.approval.endedAt = new Date();
  }
  pushTimeline(app, actor, 'WITHDRAWN', 'WITHDRAWN', comment);
  await app.save();
  await audit(actor, 'APPLICATION_WITHDRAWN', 'Application', id, { comment });
  return app;
}
