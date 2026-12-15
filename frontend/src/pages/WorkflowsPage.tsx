import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime } from '../lib/format';
import type { ActiveWorkflow, Actor, WorkflowKey } from '../lib/types';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Loading } from '../components/ui';
import { WORKFLOW_HELP, WORKFLOW_KEYS, WorkflowView, useWorkflowCatalogue, workflowFacts } from '../components/config/WorkflowView';

interface WorkflowVersion { _id: string; version: number; status: string; maker?: Actor; checker?: Actor; createdAt: string }

export const workflowDraftKey = (key: WorkflowKey, version: number) => `los.workflowDraft.${key}.v${version}`;

/** The approval chains as they run today. Risk administrators can propose a change from here. */
export function WorkflowsPage() {
  const { hasRole } = useAuth();
  const [params, setParams] = useSearchParams();
  const list = useAsync(() => api.get<ActiveWorkflow[]>('/workflows'), []);
  const cat = useWorkflowCatalogue();
  const key = WORKFLOW_KEYS.find((k) => k === params.get('w')) ?? 'APPLICATION_APPROVAL';
  const versions = useAsync(() => api.get<WorkflowVersion[]>(`/workflows/${key}/versions`), [key]);

  if (!list.data) return list.error ? <Alert>{list.error}</Alert> : <Loading />;
  const w = list.data.find((x) => x.key === key)!;
  const hasDraft = !!localStorage.getItem(workflowDraftKey(key, w.version));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Approval chains</h1>
          <div className="muted">Who must sign off, and in what order. A change takes effect only after a second person approves it.</div>
        </div>
      </div>

      <div className="tabs" role="tablist">
        {list.data.map((x) => (
          <button key={x.key} role="tab" aria-selected={x.key === key} className={x.key === key ? 'active' : ''} onClick={() => setParams({ w: x.key }, { replace: true })}>
            {x.definition.name}
            {x.pendingChange && <span className="count warn" title="A change is waiting for approval">1</span>}
          </button>
        ))}
      </div>

      {w.pendingChange && (
        <Alert tone="warn">
          {w.pendingChange.requestNumber}, raised by {w.pendingChange.maker.name}, is waiting for a checker. The chain below stays in use until it is approved.{' '}
          <Link to="/config/change-requests">View change requests →</Link>
        </Alert>
      )}

      <section className="panel" style={{ marginBottom: 16 }}>
        <div className="panel-head">
          <div>
            <h2>{w.definition.name} <span className="badge">{w.version === 0 ? 'Built-in default' : `v${w.version}`}</span></h2>
            <div className="small muted">{WORKFLOW_HELP[key]}</div>
          </div>
          {hasRole('RISK_ADMIN') && (
            <Link className="btn primary r" to={`/config/workflows/${key}/edit`}>{hasDraft ? 'Continue editing' : 'Change this chain'}</Link>
          )}
        </div>
        <div className="panel-body">
          <p className="small muted" style={{ marginTop: 0 }}>
            Routes are tried from the top. The first one whose conditions all hold is used{key === 'LIMIT_ACTION' ? '.' : ', and its steps are signed in order.'}
          </p>
          <WorkflowView definition={w.definition} facts={workflowFacts(cat.data, key)} />
          <p className="small muted" style={{ marginBottom: 0 }}>
            Always true and not editable: the maker never signs their own case, one person signs at most once per case, and whoever uploaded a document never verifies it.
          </p>
        </div>
      </section>

      <details className="impact-details">
        <summary>Version history</summary>
        <Alert>{versions.error}</Alert>
        {!versions.data?.length ? <div className="muted small">{versions.loading ? 'Loading…' : 'Never changed: the built-in default is in use.'}</div> : (
          <table>
            <thead><tr><th>Version</th><th>Status</th><th>Proposed by</th><th>Approved by</th><th>In use since</th></tr></thead>
            <tbody>
              {versions.data.map((v) => (
                <tr key={v._id}>
                  <td className="mono">v{v.version}</td><td><Badge value={v.status} /></td>
                  <td>{v.maker?.name ?? '—'}</td><td>{v.checker?.name ?? '—'}</td><td className="small">{dateTime(v.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </details>
    </>
  );
}
