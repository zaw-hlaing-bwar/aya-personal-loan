import { Router } from 'express';
import { z } from 'zod';
import { ChangeRequest } from '../../models/ChangeRequest.js';
import { notFound } from '../../common/errors.js';
import { objectIdSchema, parse } from '../../common/validate.js';
import { requireRoles } from '../../middleware/auth.js';
import {
  cancelChangeRequest,
  createChangeRequest,
  createChangeRequestSchema,
  decideChangeRequest,
} from './changeRequests.service.js';

export const changeRequestsRouter = Router();
const viewers = requireRoles('RISK_ADMIN', 'CREDIT_HEAD', 'ADMIN');

changeRequestsRouter.get('/', viewers, async (req, res) => {
  const q = parse(
    z.object({
      status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']).optional(),
      entityType: z.enum(['PRODUCT_CONFIG', 'EMPLOYER', 'NEGATIVE_LIST', 'WORKFLOW']).optional(),
    }),
    req.query,
  );
  const filter: Record<string, unknown> = {};
  if (q.status) filter.status = q.status;
  if (q.entityType) filter.entityType = q.entityType;
  // Product config payloads are large; leave them out of the list view.
  res.json(await ChangeRequest.find(filter).select('-payload.params -before.params -payload.definition -before.definition').sort({ createdAt: -1 }).limit(200).lean());
});

changeRequestsRouter.get('/:id', viewers, async (req, res) => {
  const cr = await ChangeRequest.findById(parse(objectIdSchema, req.params.id)).lean();
  if (!cr) throw notFound('Change request');
  res.json(cr);
});

changeRequestsRouter.post('/', async (req, res) => {
  res.status(201).json(await createChangeRequest(req.actor, parse(createChangeRequestSchema, req.body)));
});

const decisionBody = z.object({ comment: z.string().max(1000).optional() });

changeRequestsRouter.post('/:id/approve', async (req, res) => {
  const { comment } = parse(decisionBody, req.body ?? {});
  res.json(await decideChangeRequest(req.actor, parse(objectIdSchema, req.params.id), 'APPROVE', comment));
});

changeRequestsRouter.post('/:id/reject', async (req, res) => {
  const { comment } = parse(decisionBody, req.body ?? {});
  res.json(await decideChangeRequest(req.actor, parse(objectIdSchema, req.params.id), 'REJECT', comment));
});

changeRequestsRouter.post('/:id/cancel', async (req, res) => {
  res.json(await cancelChangeRequest(req.actor, parse(objectIdSchema, req.params.id)));
});
