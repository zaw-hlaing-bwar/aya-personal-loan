import { Router } from 'express';
import { z } from 'zod';
import { Employer } from '../../models/Employer.js';
import { CreditLimit } from '../../models/CreditLimit.js';
import { parse } from '../../common/validate.js';

export const employersRouter = Router();

/** Read-only. Changes go through /change-requests (maker-checker). */
employersRouter.get('/', async (req, res) => {
  const q = parse(z.object({ includeInactive: z.enum(['true', 'false']).optional() }), req.query);
  const filter = q.includeInactive === 'true' ? {} : { active: true };
  const employers = await Employer.find(filter).sort({ name: 1 }).lean();
  const exposure = await CreditLimit.aggregate<{ _id: unknown; total: number; count: number }>([
    { $match: { status: { $in: ['ACTIVE', 'FROZEN'] }, employerId: { $ne: null } } },
    { $group: { _id: '$employerId', total: { $sum: '$approvedLimit' }, count: { $sum: 1 } } },
  ]);
  const byId = new Map(exposure.map((e) => [String(e._id), e]));
  res.json(
    employers.map((e) => ({
      ...e,
      currentExposure: byId.get(String(e._id))?.total ?? 0,
      activeLimits: byId.get(String(e._id))?.count ?? 0,
    })),
  );
});
