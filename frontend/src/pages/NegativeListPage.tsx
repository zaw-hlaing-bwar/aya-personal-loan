import { useState } from 'react';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, label } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Card, Loading, Modal } from '../components/ui';

interface Entry { _id: string; nrc: string; name: string; category: string; reason: string; status: string; addedBy: { name: string }; createdAt: string; removalReason?: string }
const CATS = ['DEFAULT', 'WRITE_OFF', 'FRAUD', 'COURT_CASE', 'OTHER'];

export function NegativeListPage() {
  const { hasRole } = useAuth();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('ACTIVE');
  const list = useAsync(() => api.get<Entry[]>(`/negative-list?status=${status}${q ? `&q=${encodeURIComponent(q)}` : ''}`), [q, status]);
  const [draft, setDraft] = useState<{ nrc: string; name: string; category: string; reason: string; comment: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const isMaker = hasRole('RISK_ADMIN');

  const propose = async (body: object) => {
    setError(null);
    try {
      const cr = await api.post<{ requestNumber: string }>('/change-requests', body);
      setDone(`Change request ${cr.requestNumber} created; it applies once a checker approves it.`);
      setDraft(null);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Internal negative list</h1>
          <div className="muted">Replaces a credit bureau blacklist. Applicants and guarantors on this list fail screening. Additions and removals need maker-checker approval.</div>
        </div>
        {isMaker && <button className="primary" onClick={() => { setDraft({ nrc: '', name: '', category: 'DEFAULT', reason: '', comment: '' }); setDone(null); }}>Propose new entry</button>}
      </div>
      <Alert>{error}</Alert>
      <Alert tone="ok">{done}</Alert>
      <Card>
        <div className="actions" style={{ marginBottom: 12 }}>
          <input placeholder="Search NRC or name" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 260 }} />
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="ACTIVE">Active</option><option value="REMOVED">Removed</option>
          </select>
        </div>
        <Alert>{list.error}</Alert>
        {list.loading && !list.data ? <Loading /> : !list.data?.length ? <div className="empty">No entries. The list started empty and grows as entries are approved.</div> : (
          <table>
            <thead><tr><th>NRC</th><th>Name</th><th>Category</th><th>Reason</th><th>Added</th><th>Status</th><th /></tr></thead>
            <tbody>
              {list.data.map((e) => (
                <tr key={e._id}>
                  <td className="mono">{e.nrc}</td><td>{e.name}</td><td>{label(e.category)}</td>
                  <td>{e.reason}{e.removalReason && <div className="small muted">Removed: {e.removalReason}</div>}</td>
                  <td className="small">{date(e.createdAt)} · {e.addedBy?.name}</td>
                  <td><Badge value={e.status} tone={e.status === 'ACTIVE' ? 'bad' : ''} /></td>
                  <td className="right">
                    {isMaker && e.status === 'ACTIVE' && (
                      <button className="small" onClick={() => {
                        const reason = window.prompt(`Reason to remove ${e.name} from the negative list?`);
                        if (reason) void propose({ entityType: 'NEGATIVE_LIST', action: 'DELETE', targetId: e._id, payload: { reason } });
                      }}>Propose removal</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {draft && (
        <Modal title="Propose negative list entry" onClose={() => setDraft(null)}>
          <Alert>{error}</Alert>
          <div className="form-grid">
            <label className="field">NRC<input value={draft.nrc} onChange={(e) => setDraft({ ...draft, nrc: e.target.value.toUpperCase() })} /></label>
            <label className="field span-2">Name<input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
            <label className="field">Category<select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>{CATS.map((c) => <option key={c} value={c}>{label(c)}</option>)}</select></label>
            <label className="field span-2">Reason<input value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} /></label>
          </div>
          <div className="actions" style={{ marginTop: 14 }}>
            <button className="primary" onClick={() => { const { comment, ...payload } = draft; void propose({ entityType: 'NEGATIVE_LIST', action: 'CREATE', payload, comment }); }}>Submit for approval</button>
            <button onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </Modal>
      )}
    </>
  );
}
