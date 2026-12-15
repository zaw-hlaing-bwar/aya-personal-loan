import { Router } from 'express';
import { z } from 'zod';
import { ROLES } from '../../common/roles.js';
import { parse } from '../../common/validate.js';
import { requireRoles } from '../../middleware/auth.js';
import { Application } from '../../models/Application.js';
import { ChangeRequest } from '../../models/ChangeRequest.js';
import { Workflow } from '../../models/Workflow.js';
import { RULE_OPERATORS } from '../config/productConfig.schema.js';
import { getActiveConfig } from '../config/config.service.js';
import type { Assessment } from '../assessment/engine.js';
import { selectRoute } from './engine.js';
import { applicationFacts } from './facts.js';
import { WORKFLOW_FACTS, WORKFLOW_KEYS, workflowDefinitionSchema, type WorkflowKey } from './workflow.schema.js';
import { checkWorkflowProposal, getActiveWorkflow } from './workflow.service.js';

export const workflowsRouter = Router();
const editors = requireRoles('RISK_ADMIN', 'CREDIT_HEAD', 'ADMIN');
const keyParam = z.enum(WORKFLOW_KEYS);

/** Active version of each workflow, with any change waiting for approval. */
workflowsRouter.get('/', async (_req, res) => {
  const pending = await ChangeRequest.find({ entityType: 'WORKFLOW', status: 'PENDING' }).select('requestNumber targetId maker createdAt').lean();
  res.json(
    await Promise.all(
      WORKFLOW_KEYS.map(async (key) => ({
        ...(await getActiveWorkflow(key)),
        pendingChange: pending.find((p) => p.targetId === key) ?? null,
      })),
    ),
  );
});

/** What a route condition can test, and the choices for steps. */
workflowsRouter.get('/catalogue', async (_req, res) => {
  const { params } = await getActiveConfig();
  res.json({
    facts: WORKFLOW_FACTS,
    operators: RULE_OPERATORS,
    roles: ROLES,
    ruleCodes: params.rules.map((r) => ({ code: r.code, description: r.description })),
    documentTypes: [...new Map(params.documents.map((d) => [d.type, { type: d.type, label: d.label }])).values()],
  });
});

workflowsRouter.get('/:key/versions', async (req, res) => {
  const key = parse(keyParam, req.params.key);
  res.json(await Workflow.find({ key }).sort({ version: -1 }).lean());
});

/** Live check while editing: errors and warnings, nothing saved. */
workflowsRouter.post('/check', editors, async (req, res) => {
  const r = await checkWorkflowProposal(req.body);
  res.json({ ok: !!r.definition, errors: r.errors, warnings: r.warnings });
});

/**
 * Which route recent cases take under the active and the proposed workflow.
 * Application approval: submitted applications of the last `days`. Documents: their uploads.
 */
workflowsRouter.post('/:key/preview', editors, async (req, res) => {
  const key = parse(keyParam, req.params.key) as WorkflowKey;
  const { definition, days } = parse(z.object({ definition: z.unknown(), days: z.number().int().min(1).max(365).default(90) }), req.body ?? {});
  const proposed = workflowDefinitionSchema.parse(definition);
  const active = (await getActiveWorkflow(key)).definition;
  const since = new Date(Date.now() - days * 86_400_000);
  const counts = new Map<string, { before: number; after: number }>();
  const bump = (name: string, side: 'before' | 'after') => {
    const c = counts.get(name) ?? { before: 0, after: 0 };
    c[side]++;
    counts.set(name, c);
  };
  let cases = 0;
  let moved = 0;
  if (key === 'APPLICATION_APPROVAL') {
    const apps = await Application.find({ submittedAt: { $gte: since }, assessment: { $exists: true } })
      .select('requestedLimit type applicant.employment assessment')
      .lean();
    for (const app of apps) {
      const a = app.assessment as Assessment;
      if (!a?.limit || a.autoDecline) continue;
      const facts = applicationFacts(a, app);
      const b = selectRoute(active, facts).name;
      const n = selectRoute(proposed, facts).name;
      bump(b, 'before');
      bump(n, 'after');
      cases++;
      if (b !== n) moved++;
    }
  } else if (key === 'DOCUMENT_VERIFICATION') {
    const apps = await Application.find({ createdAt: { $gte: since } }).select('requestedLimit type documents assessment.segment').lean();
    for (const app of apps) {
      for (const d of app.documents ?? []) {
        const facts = {
          documentType: d.type, documentOwner: d.owner, segment: (app.assessment as Assessment | undefined)?.segment ?? null,
          requestedAmount: app.requestedLimit, applicationType: app.type ?? 'NEW',
        };
        const b = selectRoute(active, facts).name;
        const n = selectRoute(proposed, facts).name;
        bump(b, 'before');
        bump(n, 'after');
        cases++;
        if (b !== n) moved++;
      }
    }
  }
  res.json({ days, cases, moved, routes: [...counts].map(([name, c]) => ({ name, ...c })) });
});
