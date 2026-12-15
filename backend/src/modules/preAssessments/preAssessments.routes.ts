import { Router } from 'express';
import { notFound } from '../../common/errors.js';
import { MAKER_ROLES } from '../../common/roles.js';
import { objectIdSchema, parse } from '../../common/validate.js';
import { requireRoles } from '../../middleware/auth.js';
import { PreAssessment } from '../../models/PreAssessment.js';
import { visibilityFilter } from '../applications/applications.service.js';
import { runPreAssessment, runPreAssessmentSchema } from './preAssessments.service.js';

export const preAssessmentsRouter = Router();

const BRANCH_FIELD = 'createdBy.branchCode';

/** The most recent pre-assessments the user may see (own branch, or all for head-office roles). */
preAssessmentsRouter.get('/', async (req, res) => {
  const items = await PreAssessment.find(visibilityFilter(req.actor, BRANCH_FIELD), { assessment: 0 })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  res.json(items);
});

preAssessmentsRouter.post('/', requireRoles(...MAKER_ROLES), async (req, res) => {
  res.status(201).json(await runPreAssessment(req.actor, parse(runPreAssessmentSchema, req.body)));
});

preAssessmentsRouter.get('/:id', async (req, res) => {
  const id = parse(objectIdSchema, req.params.id);
  const doc = await PreAssessment.findOne({ _id: id, ...visibilityFilter(req.actor, BRANCH_FIELD) }).lean();
  if (!doc) throw notFound('Pre-assessment');
  res.json(doc);
});
