import { Router } from 'express';
import { z } from 'zod';
import { CreditLimit, LIMIT_STATUSES } from '../../models/CreditLimit.js';
import { notFound } from '../../common/errors.js';
import { objectIdSchema, parse } from '../../common/validate.js';
import { changeLimitStatus } from './creditLimits.service.js';
import { hasRole } from '../../middleware/auth.js';
import { Application } from '../../models/Application.js';

export const creditLimitsRouter = Router();

/** Branch-only users see limits created from their branch's applications. */
async function branchFilter(actor: Express.Request['actor']) {
  if (hasRole(actor, 'ADMIN', 'CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE', 'RISK_ADMIN')) return {};
  const ids = await Application.find({ 'maker.branchCode': actor.branchCode ?? '__none__', creditLimitId: { $ne: null } })
    .distinct('creditLimitId');
  return { _id: { $in: ids } };
}

creditLimitsRouter.get('/', async (req, res) => {
  const q = parse(z.object({ status: z.enum(LIMIT_STATUSES).optional(), q: z.string().max(100).optional() }), req.query);
  const filter: Record<string, unknown> = { ...(await branchFilter(req.actor)) };
  if (q.status) filter.status = q.status;
  if (q.q) {
    const rx = new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ limitNumber: rx }, { 'customer.fullName': rx }, { 'customer.nrc': rx }, { applicationNumber: rx }];
  }
  res.json(await CreditLimit.find(filter).sort({ createdAt: -1 }).limit(500).lean());
});

creditLimitsRouter.get('/:id', async (req, res) => {
  const id = parse(objectIdSchema, req.params.id);
  const limit = await CreditLimit.findOne({ _id: id, ...(await branchFilter(req.actor)) }).lean();
  if (!limit) throw notFound('Credit limit');
  res.json(limit);
});

const reasonBody = z.object({ reason: z.string().min(3).max(1000) });
for (const op of ['freeze', 'unfreeze', 'cancel'] as const) {
  creditLimitsRouter.post(`/:id/${op}`, async (req, res) => {
    const { reason } = parse(reasonBody, req.body ?? {});
    res.json(await changeLimitStatus(req.actor, parse(objectIdSchema, req.params.id), op, reason));
  });
}
