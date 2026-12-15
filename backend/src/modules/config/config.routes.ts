import { Router } from 'express';
import { ProductConfig } from '../../models/ProductConfig.js';
import { notFound } from '../../common/errors.js';
import { getActiveConfig } from './config.service.js';
import { EMPLOYER_TIERS, GRADES, RULE_OPERATORS, SEGMENTS } from './productConfig.schema.js';
import { CONFIG_CHECKER_ROLES, CONFIG_MAKER_ROLES, ROLES } from '../../common/roles.js';
import { badRequest } from '../../common/errors.js';
import { parse } from '../../common/validate.js';
import { z } from 'zod';
import { previewImpact } from './impact.js';
import { requireRoles } from '../../middleware/auth.js';
import { FACTS } from './facts.js';
import { checkProposal } from './proposalChecks.js';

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

/** The data fields rules and scorecard attributes can use, with their kind and unit. */
configRouter.get('/facts', (_req, res) => {
  res.json(FACTS);
});

/**
 * Dry run for the settings form: checks a proposed configuration without saving anything.
 * Returns errors (block submission) and warnings (allowed, shown to maker and checker).
 */
configRouter.post('/product/check', requireRoles(...CONFIG_MAKER_ROLES), (req, res) => {
  const { errors, warnings } = checkProposal(req.body);
  res.json({ valid: errors.length === 0, errors, warnings });
});

/**
 * Impact preview: replays applications assessed in the last `days` days through the active
 * and the proposed settings. For the maker while editing and the checker before approving.
 */
configRouter.post('/product/impact', requireRoles(...new Set([...CONFIG_MAKER_ROLES, ...CONFIG_CHECKER_ROLES])), async (req, res) => {
  const body = parse(z.object({ params: z.unknown(), days: z.number().int().min(1).max(730).default(180) }), req.body);
  const check = checkProposal(body.params);
  if (!check.params) throw badRequest('Fix the settings before previewing their impact', check.errors, 'VALIDATION_ERROR');
  const active = await getActiveConfig();
  res.json({ baseVersion: active.version, ...(await previewImpact(active.params, check.params, body.days)) });
});
