import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { api } from '../../lib/api';
import type { ConditionCfg, FactDef } from '../../lib/configTypes';
import { Change, diff } from '../../lib/diff';
import { label as nice } from '../../lib/format';
import type { WorkflowCatalogue, WorkflowDefinition, WorkflowKey, WorkflowRoute } from '../../lib/types';
import { useAsync } from '../../lib/useAsync';
import { conditionText } from './RulesEditor';

export const WORKFLOW_KEYS: WorkflowKey[] = ['APPLICATION_APPROVAL', 'DOCUMENT_VERIFICATION', 'LIMIT_ACTION'];

/** What each chain decides, in the words of the people who use it. */
export const WORKFLOW_HELP: Record<WorkflowKey, string> = {
  APPLICATION_APPROVAL: 'Who signs a submitted application, and in what order.',
  DOCUMENT_VERIFICATION: 'Who may verify an uploaded document.',
  LIMIT_ACTION: 'Who may request a change to a live limit, and who must approve it.',
};

let catalogue: Promise<WorkflowCatalogue> | null = null;
/** The fields, roles, rule codes and document types a chain can use. Loaded once per page load. */
export function useWorkflowCatalogue() {
  return useAsync(() => (catalogue ??= api.get<WorkflowCatalogue>('/workflows/catalogue').catch((e) => { catalogue = null; throw e; })), []);
}

/** The fields a route condition of this chain can test, in the shape the condition controls take. */
export function workflowFacts(cat: WorkflowCatalogue | null, key: WorkflowKey): FactDef[] {
  if (!cat) return [];
  const facts: FactDef[] = cat.facts[key].map((f) => ({
    key: f.key,
    label: f.label,
    kind: f.kind === 'number' || f.kind === 'boolean' ? f.kind : 'text',
    unit: f.unit,
    scope: 'application',
    group: 'The case',
    values: f.key === 'documentType' ? cat.documentTypes.map((d) => d.type) : f.values,
  }));
  if (key === 'APPLICATION_APPROVAL') {
    for (const r of cat.ruleCodes) {
      facts.push({
        key: `rule.${r.code}`, label: `Rule ${r.code}${r.description ? `: ${r.description}` : ''}`, kind: 'text', scope: 'application',
        group: 'Result of a policy rule', values: ['FAILED', 'PASSED', 'NOT_APPLICABLE'],
      });
    }
  }
  return facts;
}

/**
 * Field-by-field differences between two versions of a chain. Routes are matched by name, so
 * adding a route does not make every later route look changed; a new order shows as one line.
 */
export function workflowChanges(before: WorkflowDefinition, after: WorkflowDefinition): Change[] {
  const shape = (d: WorkflowDefinition) => ({
    name: d.name,
    description: d.description,
    order: d.routes.map((r) => r.name),
    routes: Object.fromEntries(d.routes.map(({ name, ...rest }) => [name, rest])),
  });
  return diff(shape(before), shape(after)).map((c) => (c.path === 'order' ? { ...c, section: 'Order of routes' } : c));
}

const roleList = (roles: string[]) => roles.map(nice).join(' or ');

/** One route: when it is used, then its steps left to right. `actions` sit at the right of its heading, `notes` under it. */
export function RouteView({ route, index, last, facts, showMakers, id, actions, notes }: {
  route: WorkflowRoute;
  index: number;
  last: boolean;
  facts: Map<string, FactDef>;
  showMakers: boolean;
  id?: string;
  actions?: ReactNode;
  notes?: ReactNode;
}) {
  return (
    <div className="wf-route" id={id}>
      <div className="wf-route-head">
        <span className="wf-num" aria-hidden>{index + 1}</span>
        <div>
          <b>{route.name}</b>
          <div className="small muted">
            {route.when.length === 0
              ? last ? 'All other cases' : 'Always (no conditions)'
              : <>When {route.when.map((c) => conditionText(c as ConditionCfg, facts)).join(' and ')}</>}
          </div>
        </div>
        {actions && <span className="actions wf-actions">{actions}</span>}
      </div>
      {notes}
      <ol className="wf-chain">
        {showMakers && (
          <li className="wf-step maker">
            <span className="wf-step-k">Requested by</span>
            <b>{route.makerRoles?.length ? roleList(route.makerRoles) : '—'}</b>
          </li>
        )}
        {route.steps.map((s, j) => (
          <li className="wf-step" key={j}>
            {(showMakers || j > 0) && <ChevronRight className="wf-arrow" aria-hidden />}
            <span className="wf-step-k">Step {j + 1}</span>
            <b>{s.name}</b>
            <span className="small muted">{roleList(s.roles)}</span>
            {(s.approvals > 1 || s.canReduceLimit) && (
              <span className="wf-tags">
                {s.approvals > 1 && <span className="badge info">{s.approvals} checkers</span>}
                {s.canReduceLimit && <span className="badge">May lower the limit</span>}
              </span>
            )}
          </li>
        ))}
        {route.steps.length === 0 && (
          <li className="wf-step none">
            {showMakers && <ChevronRight className="wf-arrow" aria-hidden />}
            <span className="wf-step-k">No checker</span>
            <b>Applies as soon as it is requested</b>
          </li>
        )}
      </ol>
    </div>
  );
}

/** Read-only picture of a chain. Also shown to the checker of a change request. */
export function WorkflowView({ definition, facts }: { definition: WorkflowDefinition; facts: FactDef[] }) {
  const factBy = new Map(facts.map((f) => [f.key, f]));
  return (
    <div className="wf-routes">
      {definition.routes.map((r, i) => (
        <RouteView key={i} route={r} index={i} last={i === definition.routes.length - 1} facts={factBy} showMakers={definition.key === 'LIMIT_ACTION'} />
      ))}
    </div>
  );
}
