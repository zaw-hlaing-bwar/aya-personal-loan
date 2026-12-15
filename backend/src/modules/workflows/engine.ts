/** Runs a workflow route: who may sign, and what signing does. Pure functions. */
import type { Actor } from '../../common/actor.js';
import { conditionHolds, type Facts } from '../assessment/rules.js';
import type { WorkflowDefinition, WorkflowRoute } from './workflow.schema.js';

export type StepStatus = 'WAITING' | 'PENDING' | 'APPROVED' | 'RETURNED' | 'REJECTED';

export interface Signoff {
  userId: string;
  name: string;
  at: Date;
  comment?: string;
  approvedLimit?: number;
}

export interface RunStep {
  seq: number;
  name: string;
  /** First role, kept for display and queue indexes. */
  role: string;
  roles: string[];
  approvalsRequired: number;
  canReduceLimit: boolean;
  status: StepStatus;
  approvals: Signoff[];
  /** The person whose action closed the step. */
  actedBy?: { userId: string; name: string };
  actedAt?: Date;
  comment?: string;
  reasonCode?: string;
  approvedLimit?: number;
}

/** The first route whose conditions all hold (the last route has none, so one always matches). */
export function selectRoute(def: WorkflowDefinition, facts: Facts): WorkflowRoute {
  return def.routes.find((r) => r.when.every((c) => conditionHolds(c, facts))) ?? def.routes[def.routes.length - 1];
}

export function buildSteps(route: WorkflowRoute): RunStep[] {
  return route.steps.map((s, i) => ({
    seq: i + 1,
    name: s.name,
    role: s.roles[0],
    roles: [...s.roles],
    approvalsRequired: s.approvals,
    canReduceLimit: !!s.canReduceLimit,
    status: i === 0 ? 'PENDING' : 'WAITING',
    approvals: [],
  }));
}

/** Roles of a stored step (runs saved before workflows had a single `role`). */
export const stepRoles = (s: { role?: string | null; roles?: string[] | null }) =>
  s.roles && s.roles.length ? s.roles : s.role ? [s.role] : [];

export interface SignContext {
  /** People who may never sign this run, with the reason shown to them (maker, uploader). */
  excluded: { userId: string | undefined | null; reason: string }[];
}

/** Why this person may not sign the current step, or null if they may. */
export function cannotSign(steps: RunStep[], current: number, actor: Actor, ctx: SignContext): string | null {
  const step = steps[current];
  if (!step || step.status !== 'PENDING') return 'No step is waiting for action';
  const roles = stepRoles(step);
  if (!roles.some((r) => actor.roles.includes(r as never))) {
    return `Step "${step.name}" needs ${roles.map((r) => r.replace(/_/g, ' ').toLowerCase()).join(' or ')}`;
  }
  for (const x of ctx.excluded) if (x.userId && x.userId === actor.userId) return x.reason;
  const signed = steps.some((s) => (s.approvals ?? []).some((a) => a.userId === actor.userId) || s.actedBy?.userId === actor.userId);
  if (signed) return 'Maker-checker: you have already signed this case once';
  return null;
}

/**
 * Records one approval on the current step. The step is done when it has its number of
 * approvals; the run is done when the last step is.
 */
export function approveStep(
  steps: RunStep[],
  current: number,
  signoff: Signoff,
): { stepDone: boolean; runDone: boolean; next: number } {
  const step = steps[current];
  step.approvals = [...(step.approvals ?? []), signoff];
  const required = step.approvalsRequired ?? 1;
  if (step.approvals.length < required) return { stepDone: false, runDone: false, next: current };
  step.status = 'APPROVED';
  step.actedBy = { userId: signoff.userId, name: signoff.name };
  step.actedAt = signoff.at;
  step.comment = signoff.comment;
  if (signoff.approvedLimit !== undefined) step.approvedLimit = signoff.approvedLimit;
  const runDone = current === steps.length - 1;
  if (!runDone) steps[current + 1].status = 'PENDING';
  return { stepDone: true, runDone, next: runDone ? current : current + 1 };
}

/** Closes the current step with a return or rejection. */
export function closeStep(steps: RunStep[], current: number, status: 'RETURNED' | 'REJECTED', by: Signoff, reasonCode?: string) {
  Object.assign(steps[current], {
    status,
    actedBy: { userId: by.userId, name: by.name },
    actedAt: by.at,
    comment: by.comment,
    ...(reasonCode ? { reasonCode } : {}),
  });
}

/** Approvals still needed on the current step. */
export const remainingApprovals = (step: RunStep) => Math.max(0, (step.approvalsRequired ?? 1) - (step.approvals?.length ?? 0));
