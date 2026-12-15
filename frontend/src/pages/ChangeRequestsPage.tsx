import { useState } from 'react';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, label } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Card, KV, Loading, Modal } from '../components/ui';
import type { ChangeRequest } from '../lib/types';

/** Flattens nested objects to "a.b.c" → value, for showing what changed. */
function flatten(v: unknown, prefix = '', out: Record<string, string> = {}) {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v)) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  } else if (Array.isArray(v) && v.some((x) => x && typeof x === 'object')) {
    v.forEach((x, i) => flatten(x, `${prefix}[${i}]`, out));
  } else out[prefix] = JSON.stringify(v);
  return out;
}

function diff(before: unknown, after: unknown) {
  const a = flatten(before);
  const b = flatten(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((k) => a[k] !== b[k] && !['_id', '__v', 'createdAt', 'updatedAt'].includes(k))
    .map((k) => ({ path: k, before: a[k], after: b[k] }));
}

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

  const after = open && (open.entityType === 'PRODUCT_CONFIG' ? (open.payload as { params: unknown }).params : open.action === 'UPDATE' ? { ...(open.before as object), ...(open.payload as object) } : open.payload);
  const before = open && (open.entityType === 'PRODUCT_CONFIG' ? (open.before as { params: unknown })?.params : open.before);
  const changes = open && open.before ? diff(before, after) : null;
  const mine = open?.maker.userId === user?.id;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Change requests</h1>
          <div className="muted">Maker-checker queue for policy configuration, the employer master and the negative list.</div>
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
            ...(open.checker ? [['Checker', `${open.checker.name} · ${dateTime(open.decidedAt)}`] as [string, string], ['Checker comment', open.checkerComment || '—'] as [string, string]] : []),
          ]} />
          <h3>{changes ? `What changes (${changes.length})` : 'Details'}</h3>
          {changes ? (
            changes.length === 0 ? <p className="muted">No differences.</p> : (
              <table>
                <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
                <tbody>{changes.map((c) => (
                  <tr key={c.path}><td className="mono small">{c.path}</td><td className="mono small" style={{ color: 'var(--bad)' }}>{c.before ?? '—'}</td><td className="mono small" style={{ color: 'var(--ok)' }}>{c.after ?? '—'}</td></tr>
                ))}</tbody>
              </table>
            )
          ) : (
            <pre className="mono" style={{ background: '#f6f8fa', padding: 10, borderRadius: 6, overflow: 'auto' }}>{JSON.stringify(open.payload, null, 2)}</pre>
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
