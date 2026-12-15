import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { ConditionCfg, FactDef, Issue } from '../lib/configTypes';
import type { Change } from '../lib/diff';
import type { ActiveWorkflow, WorkflowDefinition, WorkflowKey, WorkflowRoute, WorkflowStepDef } from '../lib/types';
import { useAsync } from '../lib/useAsync';
import { Alert, Card, Loading, Modal } from '../components/ui';
import { ChangeTable } from '../components/config/ChangeTable';
import { FieldError, MultiCheck, RowButtons, move } from '../components/config/fields';
import { CheckEditor, newCondition } from '../components/config/RulesEditor';
import { RouteView, WORKFLOW_HELP, WORKFLOW_KEYS, WorkflowView, useWorkflowCatalogue, workflowChanges, workflowFacts } from '../components/config/WorkflowView';
import { workflowDraftKey } from './WorkflowsPage';

type Update = (fn: (d: WorkflowDefinition) => void) => void;
interface Check { ok: boolean; errors: Issue[]; warnings: Issue[] }
interface Preview { days: number; cases: number; moved: number; routes: { name: string; before: number; after: number }[] }

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}.`);
/** The route an error or warning belongs to, or -1 for the chain as a whole. */
const routeOf = (path: string) => Number(/^routes\.(\d+)/.exec(path)?.[1] ?? -1);

export function WorkflowEditPage() {
  const { key: raw } = useParams();
  const key = WORKFLOW_KEYS.find((k) => k === raw);
  const { hasRole } = useAuth();
  const list = useAsync(() => api.get<ActiveWorkflow[]>('/workflows'), []);
  const cat = useWorkflowCatalogue();

  const [draft, setDraft] = useState<WorkflowDefinition | null>(null);
  const [restored, setRestored] = useState(false);
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  /** Routes open for editing; the others show as a picture. */
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [reviewing, setReviewing] = useState(false);
  const [submitted, setSubmitted] = useState<string | null>(null);
  const seq = useRef(0);
  const base = list.data?.find((w) => w.key === key);

  // Start from the saved draft for this version, if any, otherwise from the chain in use.
  useEffect(() => {
    if (!base || draft) return;
    const saved = localStorage.getItem(workflowDraftKey(base.key, base.version));
    if (saved) {
      try {
        setDraft(JSON.parse(saved));
        setRestored(true);
        return;
      } catch {
        localStorage.removeItem(workflowDraftKey(base.key, base.version));
      }
    }
    setDraft(structuredClone(base.definition));
  }, [base, draft]);

  const changes = useMemo(() => (draft && base ? workflowChanges(base.definition, draft) : []), [draft, base]);

  useEffect(() => {
    if (!draft || !base || submitted) return;
    if (changes.length) localStorage.setItem(workflowDraftKey(base.key, base.version), JSON.stringify(draft));
    else localStorage.removeItem(workflowDraftKey(base.key, base.version));
  }, [draft, changes.length, base, submitted]);

  // Ask the server to check the draft shortly after each edit. Only the latest answer counts.
  useEffect(() => {
    if (!draft || changes.length === 0) {
      setCheck(null);
      return;
    }
    const n = ++seq.current;
    const t = setTimeout(async () => {
      setChecking(true);
      try {
        const r = await api.post<Check>('/workflows/check', draft);
        if (n === seq.current) setCheck(r);
      } catch (e) {
        if (n === seq.current) setCheck({ ok: false, errors: [{ path: '', message: errorText(e) }], warnings: [] });
      } finally {
        if (n === seq.current) setChecking(false);
      }
    }, 450);
    return () => clearTimeout(t);
  }, [draft, changes.length]);

  const update: Update = useCallback((fn) => setDraft((d) => {
    const c = structuredClone(d!);
    fn(c);
    return c;
  }), []);

  const errors = check?.errors ?? [];
  const warnings = check?.warnings ?? [];
  const err = (path: string) => errors.find((e) => e.path === path)?.message;

  if (!key) return <Navigate to="/config/workflows" replace />;
  const back = `/config/workflows?w=${key}`;
  if (!hasRole('RISK_ADMIN')) {
    return <Alert>Only risk administrators can propose changes to an approval chain. <Link to={back}>Back to approval chains</Link></Alert>;
  }
  if (!base || !cat.data || !draft) return list.error || cat.error ? <Alert>{list.error || cat.error}</Alert> : <Loading />;

  if (submitted) {
    return (
      <Card title="Change request raised">
        <Alert tone="ok">{submitted} was raised. The new chain takes effect only after a different user (risk administrator or head of credit) approves it. Cases already in progress finish on the chain they started with.</Alert>
        <div className="actions">
          <Link to="/config/change-requests">Go to change requests →</Link>
          <Link to={back}>Back to approval chains</Link>
        </div>
      </Card>
    );
  }

  const facts = workflowFacts(cat.data, key);
  const limitAction = key === 'LIMIT_ACTION';
  const routes = draft.routes;
  const factBy = new Map(facts.map((f) => [f.key, f]));
  const discard = () => {
    if (!window.confirm('Discard all your changes?')) return;
    localStorage.removeItem(workflowDraftKey(key, base.version));
    setDraft(structuredClone(base.definition));
    setRestored(false);
    setOpen(new Set());
  };
  const toggle = (i: number) => setOpen((s) => {
    const n = new Set(s);
    if (!n.delete(i)) n.add(i);
    return n;
  });
  /** Route positions change when one is moved or removed, so close the open ones. */
  const reorder: Update = (fn) => { setOpen(new Set()); update(fn); };
  const newStep = (): WorkflowStepDef => ({ name: 'Approval', roles: [], approvals: 1, ...(key === 'APPLICATION_APPROVAL' ? { canReduceLimit: false } : {}) });
  /** A new route goes above the last one, which must stay the catch-all for every other case. */
  const addRoute = () => {
    setOpen(new Set([Math.max(routes.length - 1, 0)]));
    update(insertRoute);
  };
  const insertRoute = (d: WorkflowDefinition) => {
    let name = 'New route';
    for (let n = 2; d.routes.some((r) => r.name === name); n++) name = `New route ${n}`;
    const route: WorkflowRoute = { name, when: facts[0] ? [newCondition(facts[0])] : [], steps: [newStep()], ...(limitAction ? { makerRoles: [] } : {}) };
    d.routes.splice(Math.max(d.routes.length - 1, 0), 0, route);
  };
  const chainIssues = (list: Issue[]) => list.filter((e) => routeOf(e.path) < 0);
  const firstProblem = () => {
    const i = Math.max(routeOf(errors[0].path), 0);
    setOpen((s) => new Set(s).add(i));
    document.getElementById(`wf-route-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="config-editor">
      <div className="page-head">
        <div>
          <h1>Change chain: {draft.name}</h1>
          <div className="muted">
            Editing a copy of {base.version === 0 ? 'the built-in default' : `v${base.version}`}. {WORKFLOW_HELP[key]} Nothing changes until you submit and a different user approves.
          </div>
        </div>
        <Link to={back} style={{ whiteSpace: 'nowrap' }}>← Back to approval chains</Link>
      </div>

      {base.pendingChange && (
        <Alert tone="warn">
          {base.pendingChange.requestNumber} is waiting for a checker. A new change can be submitted after it is approved or rejected;
          you can still prepare your changes here. <Link to="/config/change-requests">View change requests →</Link>
        </Alert>
      )}
      {restored && changes.length > 0 && (
        <Alert tone="info">Your unsaved changes from last time were restored. <button className="link" onClick={discard}>Discard them</button></Alert>
      )}
      {chainIssues(errors).map((e, i) => <Alert key={i}>{e.message}</Alert>)}
      {chainIssues(warnings).map((w, i) => <Alert key={i} tone="warn">{w.message}</Alert>)}

      <p className="small muted">
        Routes are tried from the top; the first one whose conditions all hold is used. The last route has no conditions, so every case has a route.
      </p>

      {routes.map((r, i) => (
        <RouteEditor
          key={i}
          route={r}
          index={i}
          count={routes.length}
          wfKey={key}
          facts={facts}
          factBy={factBy}
          roles={cat.data!.roles}
          newStep={newStep}
          open={open.has(i)}
          onToggle={() => toggle(i)}
          edit={(fn) => update((d) => fn(d.routes[i]))}
          reorder={reorder}
          err={err}
          errors={errors.filter((e) => under(e.path, `routes.${i}`)).map((e) => e.message)}
          warnings={warnings.filter((e) => under(e.path, `routes.${i}`)).map((e) => e.message)}
        />
      ))}
      <div className="actions" style={{ margin: '10px 0 16px' }}>
        <button type="button" onClick={addRoute}>+ Add route</button>
        <span className="small muted">A new route is added above the last one.</span>
      </div>

      {!limitAction && <PreviewPanel wfKey={key} draft={draft} ready={changes.length > 0 && !!check?.ok && !checking} />}

      <div className="save-bar">
        <span>
          {changes.length === 0 ? <span className="muted">No changes yet</span> : <b>{changes.length} change{changes.length === 1 ? '' : 's'}</b>}
          {checking && <span className="muted"> · checking…</span>}
          {!checking && errors.length > 0 && <span className="fail"> · {errors.length} to fix</span>}
          {!checking && errors.length === 0 && warnings.length > 0 && <span style={{ color: 'var(--warn)' }}> · {warnings.length} warning{warnings.length === 1 ? '' : 's'}</span>}
          {!checking && check?.ok && warnings.length === 0 && <span className="pass"> · all checks pass</span>}
        </span>
        <span className="actions">
          {errors.length > 0 && <button type="button" onClick={firstProblem}>Show first problem</button>}
          <button type="button" onClick={discard} disabled={changes.length === 0}>Discard</button>
          <button type="button" className="primary" disabled={changes.length === 0 || !check?.ok || checking || !!base.pendingChange} onClick={() => setReviewing(true)}>
            Review and submit
          </button>
        </span>
      </div>

      {reviewing && (
        <SubmitDialog
          version={base.version}
          changes={changes}
          warnings={warnings}
          draft={draft}
          facts={facts}
          onClose={() => setReviewing(false)}
          onDone={(n) => {
            localStorage.removeItem(workflowDraftKey(key, base.version));
            setReviewing(false);
            setSubmitted(n);
          }}
        />
      )}
    </div>
  );
}

/** One route: its name, when it is used, who may request it (limit actions) and its steps in order. */
function RouteEditor({ route, index: i, count, wfKey, facts, factBy, roles, newStep, open, onToggle, edit, reorder, err, errors, warnings }: {
  route: WorkflowRoute;
  index: number;
  count: number;
  wfKey: WorkflowKey;
  facts: FactDef[];
  factBy: Map<string, FactDef>;
  roles: string[];
  newStep: () => WorkflowStepDef;
  open: boolean;
  onToggle: () => void;
  edit: (fn: (r: WorkflowRoute) => void) => void;
  reorder: Update;
  err: (path: string) => string | undefined;
  errors: string[];
  warnings: string[];
}) {
  const p = `routes.${i}`;
  const last = i === count - 1;
  const buttons = (
    <>
      <button type="button" className="small" aria-expanded={open} onClick={onToggle}>{open ? 'Done' : 'Edit'}</button>
      <RowButtons
        what={`route ${i + 1}`}
        onRemove={() => reorder((d) => { d.routes.splice(i, 1); })}
        onUp={i > 0 ? () => reorder((d) => move(d.routes, i, -1)) : null}
        onDown={!last ? () => reorder((d) => move(d.routes, i, 1)) : null}
      />
    </>
  );
  const issues = (errors.length > 0 || warnings.length > 0) && (
    <div className="wf-issues">
      {errors.map((m, k) => <FieldError key={k} msg={m} />)}
      {warnings.map((m, k) => <span key={k} className="wf-warning">{m}</span>)}
    </div>
  );
  if (!open) {
    return <RouteView route={route} index={i} last={last} facts={factBy} showMakers={wfKey === 'LIMIT_ACTION'} id={`wf-route-${i}`} actions={buttons} notes={issues} />;
  }
  return (
    <section className="wf-edit" id={`wf-route-${i}`} aria-label={`Route ${i + 1}`}>
      <div className="wf-edit-head">
        <span className="wf-num" aria-hidden>{i + 1}</span>
        <input aria-label="Route name" className={err(`${p}.name`) ? 'invalid' : undefined} value={route.name} onChange={(e) => edit((r) => { r.name = e.target.value; })} />
        <span className="actions wf-actions">{buttons}</span>
      </div>
      {issues}
      <div className="wf-edit-body">
        <div>
          <div className="lbl">
            Used when {route.when.length === 0 && <span className="muted">{last ? '(no conditions: all other cases)' : '(no conditions: always, so the routes below are never used)'}</span>}
          </div>
          {route.when.map((c, j) => (
            <div className="rule-check" key={j}>
              <CheckEditor c={c as ConditionCfg} edit={(fn) => edit((r) => fn(r.when[j] as ConditionCfg))} facts={facts} allowReview={false} err={err} path={`${p}.when.${j}`} />
              <button type="button" className="small danger" aria-label={`Remove condition ${j + 1}`} onClick={() => edit((r) => { r.when.splice(j, 1); })}>Remove</button>
            </div>
          ))}
          {facts[0] && <button type="button" className="small" onClick={() => edit((r) => { r.when.push(newCondition(facts[0])); })}>+ Add condition</button>}
        </div>

        {wfKey === 'LIMIT_ACTION' && (
          <div>
            <div className="lbl">Who may request it</div>
            <MultiCheck options={roles} value={route.makerRoles ?? []} ariaLabel="Who may request it" labels onChange={(v) => edit((r) => { r.makerRoles = v; })} />
          </div>
        )}

        <div>
          <div className="lbl">
            Steps, signed in this order {route.steps.length === 0 && <span className="muted">(no step: the action applies as soon as it is requested)</span>}
          </div>
          {route.steps.map((s, j) => {
            const sp = `${p}.steps.${j}`;
            const step = (fn: (x: WorkflowStepDef) => void) => edit((r) => fn(r.steps[j]));
            return (
              <div className="wf-step-edit" key={j}>
                <span className="wf-step-k">Step {j + 1}</span>
                <input aria-label={`Step ${j + 1} name`} placeholder="What this step is called" className={err(`${sp}.name`) ? 'invalid' : undefined} value={s.name} onChange={(e) => step((x) => { x.name = e.target.value; })} />
                <label className="wf-inline">
                  Checkers
                  <select aria-label={`Step ${j + 1}: number of checkers`} value={s.approvals} className={err(`${sp}.approvals`) ? 'invalid' : undefined} onChange={(e) => step((x) => { x.approvals = Number(e.target.value); })}>
                    {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
                <RowButtons
                  what={`step ${j + 1}`}
                  onRemove={() => edit((r) => { r.steps.splice(j, 1); })}
                  onUp={j > 0 ? () => edit((r) => move(r.steps, j, -1)) : null}
                  onDown={j < route.steps.length - 1 ? () => edit((r) => move(r.steps, j, 1)) : null}
                />
                <div className={`wf-step-roles${err(`${sp}.roles`) ? ' invalid' : ''}`}>
                  <span className="small muted">Signed by any of</span>
                  <MultiCheck options={roles} value={s.roles} ariaLabel={`Step ${j + 1}: who may sign`} labels onChange={(v) => step((x) => { x.roles = v; })} />
                  {wfKey === 'APPLICATION_APPROVAL' && (
                    <label className="wf-inline wf-lower">
                      <input type="checkbox" checked={!!s.canReduceLimit} onChange={(e) => step((x) => { x.canReduceLimit = e.target.checked; })} />
                      May lower the limit
                    </label>
                  )}
                </div>
              </div>
            );
          })}
          <button type="button" className="small" onClick={() => edit((r) => { r.steps.push(newStep()); })}>+ Add step</button>
        </div>
      </div>
    </section>
  );
}

/** Which route recent cases took, and which they would take under the draft. */
function PreviewPanel({ wfKey, draft, ready }: { wfKey: WorkflowKey; draft: WorkflowDefinition; ready: boolean }) {
  const [days, setDays] = useState(90);
  const [result, setResult] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // An earlier answer no longer describes the draft once it is edited.
  useEffect(() => setResult(null), [draft]);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.post<Preview>(`/workflows/${wfKey}/preview`, { definition: draft, days }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const what = wfKey === 'DOCUMENT_VERIFICATION' ? 'uploaded documents' : 'submitted applications';
  return (
    <Card title="Effect on recent cases">
      <div className="actions">
        <select aria-label="Period" value={days} onChange={(e) => { setDays(Number(e.target.value)); setResult(null); }}>
          <option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={180}>Last 180 days</option><option value={365}>Last 365 days</option>
        </select>
        <button type="button" onClick={run} disabled={!ready || busy}>{busy ? 'Checking…' : 'Show which route recent cases would take'}</button>
        {!ready && <span className="small muted">Available once the draft has changes and no problems.</span>}
      </div>
      <Alert>{error}</Alert>
      {result && (result.cases === 0 ? <p className="muted">No {what} in the last {result.days} days.</p> : (
        <>
          <p>
            <b>{result.moved}</b> of {result.cases} {what} in the last {result.days} days would take a different route.
          </p>
          <table>
            <thead><tr><th>Route</th><th className="num">Today</th><th className="num">With this change</th></tr></thead>
            <tbody>
              {result.routes.map((r) => (
                <tr key={r.name}><td>{r.name}</td><td className="num">{r.before}</td><td className="num">{r.after !== r.before ? <b>{r.after}</b> : r.after}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      ))}
    </Card>
  );
}

function SubmitDialog({ version, changes, warnings, draft, facts, onClose, onDone }: {
  version: number;
  changes: Change[];
  warnings: Issue[];
  draft: WorkflowDefinition;
  facts: FactDef[];
  onClose: () => void;
  onDone: (requestNumber: string) => void;
}) {
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const cr = await api.post<{ requestNumber: string }>('/change-requests', { entityType: 'WORKFLOW', action: 'UPDATE', payload: draft, comment });
      onDone(cr.requestNumber);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Modal title={`Submit ${draft.name} v${version} → v${version + 1} for approval`} onClose={onClose}>
      <Alert>{error}</Alert>
      <h3>The chain after this change</h3>
      <WorkflowView definition={draft} facts={facts} />
      <h3>What changes ({changes.length})</h3>
      <ChangeTable changes={changes} />
      {warnings.length > 0 && (
        <>
          <h3>Warnings (the checker sees these too)</h3>
          <ul className="tight warn-list">{warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
        </>
      )}
      <label className="field" style={{ marginTop: 12 }}>
        Reason for the change (required)
        <textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="e.g. Credit committee decision of 12 Dec: head of credit signs from 10,000,000" />
      </label>
      <div className="actions" style={{ marginTop: 12 }}>
        <button className="primary" disabled={busy || comment.trim().length < 5} onClick={submit}>Submit for approval</button>
        <button onClick={onClose}>Keep editing</button>
      </div>
    </Modal>
  );
}
