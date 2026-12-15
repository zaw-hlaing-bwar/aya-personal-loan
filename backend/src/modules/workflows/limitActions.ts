import type { Actor } from '../../common/actor.js';
import { forbidden } from '../../common/errors.js';
import { buildSteps, selectRoute } from './engine.js';
import type { LimitActionType, WorkflowRoute } from './workflow.schema.js';
import { getActiveWorkflow } from './workflow.service.js';

export interface LimitActionFacts {
  action: LimitActionType;
  origin: 'MANUAL' | 'REVIEW';
  /** Current limit. */
  amount: number;
  /** Limit after the action (same as amount when it does not change). */
  newAmount: number;
  segment: string | null;
  grade: string | null;
}

/** The LIMIT_ACTION route for an action, and a fresh run of its steps. */
export async function routeLimitAction(f: LimitActionFacts) {
  const wf = await getActiveWorkflow('LIMIT_ACTION');
  const changePct = f.amount > 0 ? Math.round(((f.newAmount - f.amount) / f.amount) * 1000) / 10 : 0;
  const route = selectRoute(wf.definition, { ...f, changePct });
  return {
    route,
    run: { workflowVersion: wf.version, routeName: route.name, currentStep: 0, steps: buildSteps(route) },
  };
}

export function assertMaker(route: WorkflowRoute, actor: Actor) {
  const roles = route.makerRoles ?? [];
  if (!roles.some((r) => actor.roles.includes(r))) {
    throw forbidden(`Only ${roles.map((r) => r.replace(/_/g, ' ').toLowerCase()).join(' or ')} can request "${route.name}"`);
  }
}
