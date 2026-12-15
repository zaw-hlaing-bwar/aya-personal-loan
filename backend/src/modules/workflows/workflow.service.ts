import { Actor, actorRef } from '../../common/actor.js';
import { badRequest, conflict } from '../../common/errors.js';
import { parse } from '../../common/validate.js';
import { ChangeRequest } from '../../models/ChangeRequest.js';
import { Workflow } from '../../models/Workflow.js';
import { getActiveConfig } from '../config/config.service.js';
import { DEFAULT_WORKFLOWS } from './defaults.js';
import { checkWorkflow, WORKFLOW_KEYS, workflowDefinitionSchema, type WorkflowDefinition, type WorkflowKey } from './workflow.schema.js';

export interface ActiveWorkflow {
  key: WorkflowKey;
  version: number;
  definition: WorkflowDefinition;
}

export async function getActiveWorkflow(key: WorkflowKey): Promise<ActiveWorkflow> {
  const w = await Workflow.findOne({ key, status: 'ACTIVE' }).lean();
  // Databases seeded before workflows existed run on the defaults (version 0) until the seed adds v1.
  if (!w) return { key, version: 0, definition: DEFAULT_WORKFLOWS[key] };
  return { key, version: w.version, definition: workflowDefinitionSchema.parse(w.definition) };
}

/** Adds version 1 of every workflow that has none. Safe to re-run. */
export async function seedWorkflows() {
  for (const key of WORKFLOW_KEYS) {
    if (await Workflow.exists({ key })) continue;
    await Workflow.create({
      key,
      version: 1,
      status: 'ACTIVE',
      definition: DEFAULT_WORKFLOWS[key],
      maker: { userId: 'SYSTEM', name: 'Initial seed' },
      checker: { userId: 'SYSTEM', name: 'Initial seed' },
    });
  }
}

/** What a proposed workflow is checked against: the product's rule codes and document types. */
export async function checkWorkflowProposal(payload: unknown) {
  const { params } = await getActiveConfig();
  return checkWorkflow(payload, {
    ruleCodes: params.rules.map((r) => r.code),
    documentTypes: [...new Set(params.documents.map((d) => d.type))],
  });
}

/** Change request preparation for entityType WORKFLOW (called by the change request service). */
export async function prepareWorkflowChange(payload: unknown) {
  const check = await checkWorkflowProposal(payload);
  if (!check.definition) throw badRequest('Validation failed', check.errors, 'VALIDATION_ERROR');
  const def = check.definition;
  const active = await getActiveWorkflow(def.key);
  return {
    targetId: def.key,
    payload: { key: def.key, baseVersion: active.version, definition: def },
    before: { version: active.version, definition: active.definition },
    summary: `Workflow "${def.name}" v${active.version} → v${active.version + 1}`,
    warnings: check.warnings,
  };
}

/** Applies an approved workflow change as a new version. */
export async function applyWorkflowChange(cr: InstanceType<typeof ChangeRequest>, checker: Actor): Promise<string> {
  const payload = cr.payload as { key: WorkflowKey; baseVersion: number; definition: unknown };
  const active = await getActiveWorkflow(payload.key);
  if (active.version !== payload.baseVersion) {
    throw conflict(`The workflow changed since this request was made (now v${active.version}). Reject it and propose again.`);
  }
  const definition = parse(workflowDefinitionSchema, payload.definition);
  if (active.version > 0) {
    const res = await Workflow.updateOne({ key: payload.key, status: 'ACTIVE', version: active.version }, { status: 'SUPERSEDED' });
    if (res.modifiedCount !== 1) throw conflict('The workflow was changed concurrently. Try again.');
  }
  const created = await Workflow.create({
    key: payload.key,
    version: active.version + 1,
    status: 'ACTIVE',
    definition,
    maker: cr.maker,
    checker: actorRef(checker),
    changeRequestId: String(cr._id),
  });
  return String(created._id);
}
