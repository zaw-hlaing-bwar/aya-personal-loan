import { useState } from 'react';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, label } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Card, KV, Loading, Modal } from '../components/ui';
import type { ChangeRequest, WorkflowDefinition } from '../lib/types';
import { diff } from '../lib/diff';
import { ChangeTable } from '../components/config/ChangeTable';
import { ImpactPanel } from '../components/config/ImpactPanel';
import { WorkflowView, useWorkflowCatalogue, workflowChanges, workflowFacts } from '../components/config/WorkflowView';

export function ChangeRequestsPage() {
  const { user, hasRole } = useAuth();
  const [status, setStatus] = useState('PENDING');
  const list = useAsync(() => api.get<ChangeRequest[]>(`/change-requests${status ? `?status=${status}` : ''}`), [status]);
  const [open, setOpen] = useState<ChangeRequest | null>(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const isChecker = hasRole('RISK_ADMIN', 'CREDIT_HEAD');

  const show = async (id: string) => {
    setError(null);
    setComment('');
    setOpen(await api.get<ChangeRequest>(`/change-requests/${id}`));
  };

  const decide = async (op: 'approve' | 'reject' | 'cancel') => {
    if (!open) return;
    setError(null);
    try {
      await api.post(`/change-requests/${open._id}/${op}`, { comment: comment || undefined });
      setOpen(null);
      void list.reload();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const cat = useWorkflowCatalogue();
  /** A workflow change carries the whole proposed chain. */
  const chain = open?.entityType === 'WORKFLOW' ? (open.payload as { definition?: WorkflowDefinition }).definition : undefined;
  const after = open && (open.entityType === 'PRODUCT_CONFIG' ? (open.payload as { params: unknown }).params : chain ? chain : open.action === 'UPDATE' ? { ...(open.before as object), ...(open.payload as object) } : open.payload);
  const before = open && (open.entityType === 'PRODUCT_CONFIG' ? (open.before as { params: unknown })?.params : chain ? (open.before as { definition: unknown })?.definition : open.before);
  const changes = open && open.before ? (chain && before ? workflowChanges(before as WorkflowDefinition, chain) : diff(before, after)) : null;
  const mine = open?.maker.userId === user?.id;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Change requests</h1>
          <div className="muted">Maker-checker queue for policy configuration, approval chains, the employer master and the negative list.</div>
        </div>
      </div>
      <Card>
        <div className="actions" style={{ marginBottom: 12 }}>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="PENDING">Pending</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option>
            <option value="CANCELLED">Cancelled</option><option value="">All</option>
          </select>
        </div>
        <Alert>{list.error}</Alert>
        {list.loading && !list.data ? <Loading /> : !list.data?.length ? <div className="empty">No change requests.</div> : (
          <table>
            <thead><tr><th>Number</th><th>Change</th><th>Type</th><th>Maker</th><th>Raised</th><th>Status</th><th>Checker</th></tr></thead>
            <tbody>
              {list.data.map((c) => (
                <tr key={c._id} className="clickable" onClick={() => void show(c._id)}>
                  <td className="mono">{c.requestNumber}</td><td>{c.summary}</td><td>{label(c.entityType)} · {label(c.action)}</td>
                  <td>{c.maker.name}</td><td className="small">{dateTime(c.createdAt)}</td><td><Badge value={c.status} /></td><td>{c.checker?.name ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {open && (
        <Modal title={`${open.requestNumber}: ${open.summary}`} onClose={() => setOpen(null)}>
          <Alert>{error}</Alert>
          <KV rows={[
            ['Status', <Badge value={open.status} />],
            ['Maker', `${open.maker.name} · ${dateTime(open.createdAt)}`],
            ['Maker comment', open.makerComment || '—'],
            ...(open.checker?.name ? [['Checker', `${open.checker.name} · ${dateTime(open.decidedAt)}`] as [string, string], ['Checker comment', open.checkerComment || '—'] as [string, string]] : []),
          ]} />
          {chain && (
            <>
              <h3>The chain after this change</h3>
              <WorkflowView definition={chain} facts={workflowFacts(cat.data, chain.key)} />
            </>
          )}
          <h3>{changes ? `What changes (${changes.length})` : 'Details'}</h3>
          {open.warnings && open.warnings.length > 0 && (
            <Alert tone="warn">
              <b>Warnings raised when this was proposed:</b>
              <ul className="tight">{open.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
            </Alert>
          )}
          {changes ? <ChangeTable changes={changes} /> : (
            <pre className="mono" style={{ background: 'var(--panel-2)', padding: 10, borderRadius: 6, overflow: 'auto' }}>{JSON.stringify(open.payload, null, 2)}</pre>
          )}
          {open.status === 'PENDING' && open.entityType === 'PRODUCT_CONFIG' && (
            <details className="impact-details">
              <summary>Impact preview: how would these settings have decided recent applications?</summary>
              <ImpactPanel params={(open.payload as { params: unknown }).params} compact />
            </details>
          )}
          {open.status === 'PENDING' && (
            <>
              <label className="field" style={{ marginTop: 12 }}>Comment<input value={comment} onChange={(e) => setComment(e.target.value)} /></label>
              <div className="actions" style={{ marginTop: 12 }}>
                {isChecker && !mine && <button className="ok" onClick={() => decide('approve')}>Approve and apply</button>}
                {isChecker && !mine && <button className="danger" onClick={() => decide('reject')}>Reject</button>}
                {mine && <button onClick={() => decide('cancel')}>Cancel my request</button>}
                {mine && <span className="small muted">You raised this request, so another user must check it.</span>}
              </div>
            </>
          )}
        </Modal>
      )}
    </>
  );
}
