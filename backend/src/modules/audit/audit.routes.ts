import { Router } from 'express';
import { z } from 'zod';
import { AuditLog } from '../../models/AuditLog.js';
import { requireRoles } from '../../middleware/auth.js';
import { parse } from '../../common/validate.js';

export const auditRouter = Router();

auditRouter.get('/', requireRoles('ADMIN', 'CREDIT_HEAD', 'RISK_ADMIN'), async (req, res) => {
  const q = parse(
    z.object({
      entityType: z.string().optional(),
      entityId: z.string().optional(),
      action: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(500).default(100),
    }),
    req.query,
  );
  const filter: Record<string, unknown> = {};
  if (q.entityType) filter.entityType = q.entityType;
  if (q.entityId) filter.entityId = q.entityId;
  if (q.action) filter.action = q.action;
  res.json(await AuditLog.find(filter).sort({ at: -1 }).limit(q.limit).lean());
});
