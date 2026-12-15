import { Router } from 'express';
import { nrcMatch } from '../../common/nrc.js';
import fs from 'node:fs';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { badRequest, notFound } from '../../common/errors.js';
import { objectIdSchema, parse } from '../../common/validate.js';
import { Application, APPLICATION_STATUSES } from '../../models/Application.js';
import { requireRoles } from '../../middleware/auth.js';
import { MAKER_ROLES } from '../../common/roles.js';
import { ALLOWED_MIME, storage } from '../documents/storage.js';
import {
  addDocument,
  addGuarantor,
  checklistFor,
  createApplication,
  createApplicationSchema,
  guarantorSchema,
  loadApplication,
  previewAssessment,
  removeDocument,
  removeGuarantor,
  submitApplication,
  updateApplication,
  updateApplicationSchema,
  updateGuarantor,
  verifyDocument,
  visibilityFilter,
  withdrawApplication,
} from './applications.service.js';
import { actOnApproval, approvalActionSchema, cannotActReason, DECLINE_REASON_CODES } from '../approvals/approvals.service.js';
import { acceptOffer, acceptOfferSchema, rejectOffer } from '../creditLimits/creditLimits.service.js';

export const applicationsRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxUploadBytes, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME.includes(file.mimetype)) cb(null, true);
    else cb(badRequest(`File type ${file.mimetype} not allowed (PDF, JPEG, PNG only)`));
  },
});

const commentBody = z.object({ comment: z.string().max(2000).optional() });
const requiredComment = z.object({ comment: z.string().min(1, 'Comment is required').max(2000) });

/** Adds fields the UI needs: whether the current user can act on the approval step. */
function present(actor: Express.Request['actor'], app: InstanceType<typeof Application>) {
  const obj = app.toObject();
  const cannot = cannotActReason(actor, app);
  return { ...obj, permissions: { canAct: cannot === null, cannotActReason: cannot, isMaker: app.maker?.userId === actor.userId } };
}

applicationsRouter.get('/', async (req, res) => {
  const q = parse(
    z.object({
      status: z.enum(APPLICATION_STATUSES).optional(),
      q: z.string().max(100).optional(),
      scope: z.enum(['all', 'mine', 'queue']).default('all'),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(25),
    }),
    req.query,
  );
  const actor = req.actor;
  const filter: Record<string, unknown> = { ...visibilityFilter(actor) };
  if (q.status) filter.status = q.status;
  if (q.scope === 'mine') filter['maker.userId'] = actor.userId;
  if (q.scope === 'queue') {
    filter.status = 'PENDING_APPROVAL';
    filter['maker.userId'] = { $ne: actor.userId };
    filter['approval.steps'] = { $elemMatch: { status: 'PENDING', role: { $in: actor.roles } } };
    filter['approval.steps.actedBy.userId'] = { $ne: actor.userId };
  }
  if (q.q) {
    const rx = new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ applicationNumber: rx }, { 'applicant.fullName': rx }, { 'applicant.nrc': rx }, ...nrcMatch(q.q, 'applicant.nrc')];
  }
  const projection = {
    applicationNumber: 1, status: 1, maker: 1, 'applicant.fullName': 1, 'applicant.nrc': 1, requestedLimit: 1,
    'assessment.segment': 1, 'assessment.score.grade': 1, 'assessment.score.total': 1, 'assessment.recommendation': 1,
    'assessment.limit.finalLimit': 1, 'approval.tierName': 1, 'approval.currentStep': 1, 'approval.steps.name': 1,
    'approval.steps.role': 1, 'approval.steps.status': 1, 'finalDecision.approvedLimit': 1, 'offer.limit': 1,
    'offer.expiresAt': 1, submittedAt: 1, createdAt: 1, updatedAt: 1,
  };
  const [items, total] = await Promise.all([
    Application.find(filter, projection).sort({ updatedAt: -1 }).skip((q.page - 1) * q.pageSize).limit(q.pageSize).lean(),
    Application.countDocuments(filter),
  ]);
  res.json({ items, total, page: q.page, pageSize: q.pageSize });
});

applicationsRouter.get('/meta/decline-reasons', (_req, res) => {
  res.json(DECLINE_REASON_CODES);
});

applicationsRouter.post('/', requireRoles(...MAKER_ROLES), async (req, res) => {
  const app = await createApplication(req.actor, parse(createApplicationSchema, req.body));
  res.status(201).json(present(req.actor, app));
});

applicationsRouter.get('/:id', async (req, res) => {
  res.json(present(req.actor, await loadApplication(req.actor, req.params.id)));
});

applicationsRouter.patch('/:id', async (req, res) => {
  const app = await updateApplication(req.actor, req.params.id, parse(updateApplicationSchema, req.body));
  res.json(present(req.actor, app));
});

// --- guarantors
applicationsRouter.post('/:id/guarantors', async (req, res) => {
  const app = await addGuarantor(req.actor, req.params.id, parse(guarantorSchema, req.body));
  res.status(201).json(present(req.actor, app));
});
applicationsRouter.put('/:id/guarantors/:gid', async (req, res) => {
  const app = await updateGuarantor(req.actor, req.params.id, parse(objectIdSchema, req.params.gid), parse(guarantorSchema, req.body));
  res.json(present(req.actor, app));
});
applicationsRouter.delete('/:id/guarantors/:gid', async (req, res) => {
  const app = await removeGuarantor(req.actor, req.params.id, parse(objectIdSchema, req.params.gid));
  res.json(present(req.actor, app));
});

// --- documents
applicationsRouter.get('/:id/checklist', async (req, res) => {
  res.json(await checklistFor(await loadApplication(req.actor, req.params.id)));
});

applicationsRouter.post('/:id/documents', upload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('file is required');
  const meta = parse(
    z.object({
      type: z.string().regex(/^[A-Z0-9_]+$/),
      owner: z.enum(['APPLICANT', 'GUARANTOR']),
      guarantorId: objectIdSchema.optional(),
    }),
    req.body,
  );
  const app = await addDocument(req.actor, req.params.id, meta, req.file);
  res.status(201).json(present(req.actor, app));
});

applicationsRouter.get('/:id/documents/:docId/file', async (req, res) => {
  const app = await loadApplication(req.actor, req.params.id);
  const doc = app.documents.id(req.params.docId);
  if (!doc?.storedName) throw notFound('Document');
  const filePath = storage.path(doc.storedName);
  if (!fs.existsSync(filePath)) throw notFound('Document file');
  res.setHeader('Content-Type', doc.mimeType ?? 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.fileName ?? 'document')}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(filePath).pipe(res);
});

applicationsRouter.delete('/:id/documents/:docId', async (req, res) => {
  const app = await removeDocument(req.actor, req.params.id, parse(objectIdSchema, req.params.docId));
  res.json(present(req.actor, app));
});

applicationsRouter.post('/:id/documents/:docId/verify', async (req, res) => {
  const body = parse(z.object({ status: z.enum(['VERIFIED', 'REJECTED']), remark: z.string().max(500).optional() }), req.body);
  const app = await verifyDocument(req.actor, req.params.id, parse(objectIdSchema, req.params.docId), body);
  res.json(present(req.actor, app));
});

// --- assessment, submission, approval
applicationsRouter.post('/:id/assessment/preview', async (req, res) => {
  res.json(await previewAssessment(req.actor, req.params.id));
});

applicationsRouter.post('/:id/submit', async (req, res) => {
  const { comment } = parse(commentBody, req.body ?? {});
  res.json(present(req.actor, await submitApplication(req.actor, req.params.id, comment)));
});

applicationsRouter.post('/:id/withdraw', async (req, res) => {
  const { comment } = parse(requiredComment, req.body ?? {});
  res.json(present(req.actor, await withdrawApplication(req.actor, req.params.id, comment)));
});

applicationsRouter.post('/:id/approval', async (req, res) => {
  const app = await actOnApproval(req.actor, req.params.id, parse(approvalActionSchema, req.body));
  res.json(present(req.actor, app));
});

// --- offer
applicationsRouter.post('/:id/offer/accept', async (req, res) => {
  const result = await acceptOffer(req.actor, req.params.id, parse(acceptOfferSchema, req.body));
  res.json({ application: present(req.actor, result.application), creditLimit: result.creditLimit });
});

applicationsRouter.post('/:id/offer/reject', async (req, res) => {
  const { comment } = parse(requiredComment, req.body ?? {});
  res.json(present(req.actor, await rejectOffer(req.actor, req.params.id, comment)));
});
