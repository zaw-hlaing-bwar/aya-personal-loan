import { Router } from 'express';
import { ProductConfig } from '../../models/ProductConfig.js';
import { notFound } from '../../common/errors.js';
import { getActiveConfig } from './config.service.js';
import { EMPLOYER_TIERS, GRADES, RULE_OPERATORS, SEGMENTS } from './productConfig.schema.js';
import { ROLES } from '../../common/roles.js';

export const configRouter = Router();

configRouter.get('/product/active', async (_req, res) => {
  res.json(await getActiveConfig());
});

configRouter.get('/product/versions', async (_req, res) => {
  res.json(
    await ProductConfig.find({ productCode: 'PL' }).select('-params').sort({ version: -1 }).lean(),
  );
});

configRouter.get('/product/versions/:version', async (req, res) => {
  const cfg = await ProductConfig.findOne({ productCode: 'PL', version: Number(req.params.version) }).lean();
  if (!cfg) throw notFound('Configuration version');
  res.json(cfg);
});

/** Enumerations used by the UI to build forms. */
configRouter.get('/enums', (_req, res) => {
  res.json({ segments: SEGMENTS, grades: GRADES, employerTiers: EMPLOYER_TIERS, ruleOperators: RULE_OPERATORS, roles: ROLES });
});
