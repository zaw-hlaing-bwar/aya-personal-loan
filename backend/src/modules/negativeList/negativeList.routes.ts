import { Router } from 'express';
import { z } from 'zod';
import { NegativeListEntry } from '../../models/NegativeListEntry.js';
import { normalizeNrc, parse } from '../../common/validate.js';
import { requireRoles } from '../../middleware/auth.js';

export const negativeListRouter = Router();

/** Read-only. Changes go through /change-requests (maker-checker). */
negativeListRouter.get(
  '/',
  requireRoles('RISK_ADMIN', 'CREDIT_HEAD', 'CREDIT_MANAGER', 'CREDIT_ANALYST', 'ADMIN'),
  async (req, res) => {
    const q = parse(z.object({ status: z.enum(['ACTIVE', 'REMOVED']).optional(), q: z.string().optional() }), req.query);
    const filter: Record<string, unknown> = {};
    if (q.status) filter.status = q.status;
    if (q.q) {
      const rx = new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ nrc: normalizeNrc(q.q) }, { name: rx }];
    }
    res.json(await NegativeListEntry.find(filter).sort({ createdAt: -1 }).limit(500).lean());
  },
);
