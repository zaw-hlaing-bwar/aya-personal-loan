/**
 * Editable maker-checker workflows. A workflow is a list of routes; the first route whose
 * conditions all hold is used. A route is a list of steps run in order; each step needs
 * sign-off from `approvals` different people holding one of its roles.
 *
 * Fixed in code (not editable): the maker never signs, one person signs at most once per
 * run, a document's uploader never verifies it, and every change to a workflow needs a
 * second person's approval (change request).
 */
import { z } from 'zod';
import { ROLES } from '../../common/roles.js';
import { REVIEW_ACTIONS } from '../../models/LimitReview.js';
import { EMPLOYMENT_TYPES } from '../assessment/eligibility.js';
import { conditionSchema, EMPLOYER_TIERS, GRADES, SEGMENTS, type Condition } from '../config/productConfig.schema.js';

export const WORKFLOW_KEYS = ['APPLICATION_APPROVAL', 'DOCUMENT_VERIFICATION', 'LIMIT_ACTION'] as const;
export type WorkflowKey = (typeof WORKFLOW_KEYS)[number];

export const LIMIT_ACTIONS = REVIEW_ACTIONS; // NO_CHANGE, DECREASE, INCREASE, FREEZE, UNFREEZE, CANCEL
export type LimitActionType = (typeof LIMIT_ACTIONS)[number];

export const stepSchema = z.object({
  name: z.string().trim().min(1, 'Name the step').max(100),
  /** Anyone holding one of these roles may sign this step. */
  roles: z.array(z.enum(ROLES)).min(1, 'Pick at least one role'),
  /** Number of different people who must sign this step (number of checkers). */
  approvals: z.number().int().min(1, 'At least 1 checker').max(5, 'At most 5 checkers'),
  /** Application approval: the signer may lower the limit (never raise it). */
  canReduceLimit: z.boolean().optional(),
});
export type WorkflowStep = z.infer<typeof stepSchema>;

export const routeSchema = z.object({
  name: z.string().trim().min(1, 'Name the route').max(100),
  /** All must hold for the route to be used. Empty = always (the catch-all route). */
  when: z.array(conditionSchema).default([]),
  /** Limit actions: who may request the action on this route. */
  makerRoles: z.array(z.enum(ROLES)).optional(),
  steps: z.array(stepSchema),
});
export type WorkflowRoute = z.infer<typeof routeSchema>;

export const workflowDefinitionSchema = z
  .object({
    key: z.enum(WORKFLOW_KEYS),
    name: z.string().min(1),
    description: z.string().optional(),
    routes: z.array(routeSchema).min(1, 'Add at least one route'),
  })
  .superRefine((w, ctx) => {
    const last = w.routes[w.routes.length - 1];
    if (last && last.when.length > 0) {
      ctx.addIssue({ code: 'custom', path: ['routes', w.routes.length - 1, 'when'], message: 'The last route must have no conditions, so every case has a route' });
    }
    const names = new Set<string>();
    w.routes.forEach((r, i) => {
      if (names.has(r.name)) ctx.addIssue({ code: 'custom', path: ['routes', i, 'name'], message: `Duplicate route name "${r.name}"` });
      names.add(r.name);
      if (w.key !== 'LIMIT_ACTION' && r.steps.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['routes', i, 'steps'], message: 'Each route needs at least one step' });
      }
      if (w.key === 'LIMIT_ACTION' && !r.makerRoles?.length) {
        ctx.addIssue({ code: 'custom', path: ['routes', i, 'makerRoles'], message: 'Say who may request this action' });
      }
      r.steps.forEach((s, j) => {
        if (s.canReduceLimit && w.key !== 'APPLICATION_APPROVAL') {
          ctx.addIssue({ code: 'custom', path: ['routes', i, 'steps', j, 'canReduceLimit'], message: 'Only approval steps can lower a limit' });
        }
      });
    });
  });
export type WorkflowDefinition = z.infer<typeof workflowDefinitionSchema>;

// ---------------------------------------------------------------- condition fields

export type WorkflowFactKind = 'number' | 'boolean' | 'enum' | 'text';
export interface WorkflowFact {
  key: string;
  label: string;
  kind: WorkflowFactKind;
  values?: readonly string[];
  unit?: string;
}

const RULE_STATES = ['FAILED', 'PASSED', 'NOT_APPLICABLE'] as const;

export const WORKFLOW_FACTS: Record<WorkflowKey, WorkflowFact[]> = {
  APPLICATION_APPROVAL: [
    { key: 'amount', label: 'Proposed limit', kind: 'number', unit: 'MMK' },
    { key: 'requestedAmount', label: 'Requested amount', kind: 'number', unit: 'MMK' },
    { key: 'segment', label: 'Customer segment', kind: 'enum', values: SEGMENTS },
    { key: 'grade', label: 'Risk grade', kind: 'enum', values: GRADES },
    { key: 'recommendation', label: 'System recommendation', kind: 'enum', values: ['APPROVE', 'REFER', 'DECLINE'] },
    { key: 'referred', label: 'A REFER rule failed', kind: 'boolean' },
    { key: 'reducedOffer', label: 'Offer is below the request', kind: 'boolean' },
    { key: 'applicationType', label: 'New or renewal', kind: 'enum', values: ['NEW', 'RENEWAL'] },
    { key: 'employerTier', label: 'Employer tier', kind: 'enum', values: EMPLOYER_TIERS },
    { key: 'employmentType', label: 'Employment type', kind: 'enum', values: EMPLOYMENT_TYPES },
    { key: 'payrollSources', label: 'Payroll source', kind: 'enum', values: ['AYA_BANK', 'AYAPAY', 'BOTH', 'NONE'] },
  ],
  DOCUMENT_VERIFICATION: [
    { key: 'documentType', label: 'Document type', kind: 'text' },
    { key: 'documentOwner', label: 'Belongs to', kind: 'enum', values: ['APPLICANT', 'GUARANTOR'] },
    { key: 'segment', label: 'Customer segment', kind: 'enum', values: SEGMENTS },
    { key: 'requestedAmount', label: 'Requested amount', kind: 'number', unit: 'MMK' },
    { key: 'applicationType', label: 'New or renewal', kind: 'enum', values: ['NEW', 'RENEWAL'] },
  ],
  LIMIT_ACTION: [
    { key: 'action', label: 'Action', kind: 'enum', values: LIMIT_ACTIONS },
    { key: 'origin', label: 'Requested from', kind: 'enum', values: ['MANUAL', 'REVIEW'] },
    { key: 'amount', label: 'Current limit', kind: 'number', unit: 'MMK' },
    { key: 'newAmount', label: 'New limit', kind: 'number', unit: 'MMK' },
    { key: 'changePct', label: 'Change from current limit', kind: 'number', unit: '%' },
    { key: 'segment', label: 'Customer segment', kind: 'enum', values: SEGMENTS },
    { key: 'grade', label: 'Risk grade now', kind: 'enum', values: GRADES },
  ],
};

/** Application approval may also route on any policy rule's result: rule.<CODE> = FAILED / PASSED / NOT_APPLICABLE. */
export const RULE_FACT = /^rule\.([A-Z0-9_]+)$/;

export function workflowFact(key: WorkflowKey, fact: string): WorkflowFact | undefined {
  const known = WORKFLOW_FACTS[key].find((f) => f.key === fact);
  if (known) return known;
  const m = key === 'APPLICATION_APPROVAL' ? RULE_FACT.exec(fact) : null;
  return m ? { key: fact, label: `Rule ${m[1]}`, kind: 'enum', values: RULE_STATES } : undefined;
}

export interface WorkflowIssue {
  path: string;
  message: string;
}

/** Checks a proposed workflow: schema, then condition fields and values, then warnings. */
export function checkWorkflow(payload: unknown, opts: { ruleCodes?: string[]; documentTypes?: string[] } = {}) {
  const parsed = workflowDefinitionSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      definition: null,
      errors: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) as WorkflowIssue[],
      warnings: [] as WorkflowIssue[],
    };
  }
  const w = parsed.data;
  const errors: WorkflowIssue[] = [];
  const warnings: WorkflowIssue[] = [];
  const checkCondition = (c: Condition, path: string) => {
    const def = workflowFact(w.key, c.fact);
    if (!def) return errors.push({ path: `${path}.fact`, message: `Unknown field "${c.fact}"` });
    const m = RULE_FACT.exec(c.fact);
    if (m && opts.ruleCodes && !opts.ruleCodes.includes(m[1])) {
      warnings.push({ path: `${path}.fact`, message: `No policy rule ${m[1]} in the current product settings` });
    }
    const numeric = ['gt', 'gte', 'lt', 'lte', 'between'].includes(c.operator);
    if (numeric && def.kind !== 'number') return errors.push({ path: `${path}.operator`, message: `"${def.label}" is not a number` });
    const values = Array.isArray(c.value) ? c.value : [c.value];
    if (def.kind === 'number' && values.some((v) => typeof v !== 'number')) return errors.push({ path: `${path}.value`, message: 'Enter a number' });
    if (def.kind === 'boolean' && values.some((v) => typeof v !== 'boolean')) return errors.push({ path: `${path}.value`, message: 'Choose Yes or No' });
    if (def.kind === 'enum' && values.some((v) => !def.values!.includes(String(v)))) {
      return errors.push({ path: `${path}.value`, message: `Must be one of ${def.values!.join(', ')}` });
    }
    if (c.fact === 'documentType' && opts.documentTypes && values.some((v) => !opts.documentTypes!.includes(String(v)))) {
      warnings.push({ path: `${path}.value`, message: `Not a document type in the product settings: ${values.filter((v) => !opts.documentTypes!.includes(String(v))).join(', ')}` });
    }
    if ((c.operator === 'in' || c.operator === 'notIn') !== Array.isArray(c.value) && c.operator !== 'between') {
      return errors.push({ path: `${path}.value`, message: 'in / not in need a list; other operators need one value' });
    }
    return undefined;
  };
  w.routes.forEach((r, i) => {
    r.when.forEach((c, j) => checkCondition(c, `routes.${i}.when.${j}`));
    if (r.steps.length === 0) warnings.push({ path: `routes.${i}.steps`, message: `"${r.name}" has no checker: the action applies as soon as it is requested` });
    r.steps.forEach((s, j) => {
      if (s.roles.includes('BRANCH_OFFICER')) warnings.push({ path: `routes.${i}.steps.${j}.roles`, message: 'Branch officers are makers, not usually checkers' });
    });
    const signers = r.steps.reduce((n, s) => n + s.approvals, 0);
    if (signers > 6) warnings.push({ path: `routes.${i}.steps`, message: `"${r.name}" needs ${signers} different people` });
    // A route after a catch-all can never be reached.
    if (i < w.routes.length - 1 && r.when.length === 0) {
      warnings.push({ path: `routes.${i}.when`, message: `"${r.name}" has no conditions, so the routes after it are never used` });
    }
  });
  return { definition: errors.length ? null : w, errors, warnings };
}
