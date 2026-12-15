import { useState } from 'react';
import { api } from '../lib/api';
import { dateTime, label } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Alert, Card, Loading } from '../components/ui';

interface Log { _id: string; at: string; actor: { name: string }; action: string; entityType: string; entityId: string; details?: unknown }

export function AuditPage() {
  const [entityType, setEntityType] = useState('');
  const [action, setAction] = useState('');
  const q = new URLSearchParams({ limit: '300' });
  if (entityType) q.set('entityType', entityType);
  if (action) q.set('action', action.toUpperCase());
  const list = useAsync(() => api.get<Log[]>(`/audit?${q}`), [q.toString()]);

  return (
    <>
      <div className="page-head">
        <div><h1>Audit log</h1><div className="muted">Append-only record of every action. Most recent first.</div></div>
      </div>
      <Card>
        <div className="actions" style={{ marginBottom: 12 }}>
          <select value={entityType} onChange={(e) => setEntityType(e.target.value)}>
            <option value="">All entities</option>
            {['Application', 'CreditLimit', 'ChangeRequest', 'User'].map((t) => <option key={t}>{t}</option>)}
          </select>
          <input placeholder="Exact action, e.g. APPROVAL_APPROVE" value={action} onChange={(e) => setAction(e.target.value)} style={{ width: 280 }} />
        </div>
        <Alert>{list.error}</Alert>
        {list.loading && !list.data ? <Loading /> : (
          <table>
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead>
            <tbody>
              {list.data?.map((l) => (
                <tr key={l._id}>
                  <td className="small">{dateTime(l.at)}</td><td>{l.actor?.name}</td><td>{label(l.action)}</td>
                  <td className="small">{l.entityType}<div className="mono muted">{l.entityId}</div></td>
                  <td className="mono small" style={{ maxWidth: 420, wordBreak: 'break-word' }}>{l.details ? JSON.stringify(l.details) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
