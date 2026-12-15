import { useState } from 'react';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, label, mmk } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Card, Loading } from '../components/ui';
import { ReviewDetail } from '../components/ReviewDetail';
import type { LimitReview } from '../lib/types';

export function LimitReviewsPage() {
  const { hasRole } = useAuth();
  const [filter, setFilter] = useState('open');
  const query = filter === 'open' ? 'open=true' : filter ? `status=${filter}` : '';
  const list = useAsync(() => api.get<LimitReview[]>(`/limit-reviews?${query}`), [query]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runDue = async () => {
    setError(null);
    try {
      const r = await api.post<{ reviewed: number; failed: number }>('/limit-reviews/run-due');
      setNotice(`Reviewed ${r.reviewed} limit(s)${r.failed ? `, ${r.failed} failed (see server log)` : ''}.`);
      void list.reload();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Limit reviews</h1>
          <div className="muted">
            Periodic reviews of live limits with fresh core banking data. A credit analyst proposes; a different credit manager or head of credit approves.
          </div>
        </div>
        {hasRole('CREDIT_HEAD', 'ADMIN') && <button onClick={runDue}>Run due reviews now</button>}
      </div>
      <Alert>{error}</Alert>
      <Alert tone="ok">{notice}</Alert>
      <Card>
        <div className="actions" style={{ marginBottom: 12 }}>
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="open">Needs action</option>
            <option value="PENDING_DECISION">Waiting for proposal</option>
            <option value="PROPOSED">Waiting for approval</option>
            <option value="APPLIED">Applied</option>
            <option value="CLOSED">Closed (no change)</option>
            <option value="SUPERSEDED">Superseded</option>
            <option value="">All</option>
          </select>
        </div>
        <Alert>{list.error}</Alert>
        {list.loading && !list.data ? <Loading /> : !list.data?.length ? <div className="empty">No reviews here.</div> : (
          <table>
            <thead>
              <tr><th>Review</th><th>Limit</th><th>Customer</th><th>Run</th><th>Recommendation</th><th className="num">Limit at review</th><th>Status</th><th>Proposal</th></tr>
            </thead>
            <tbody>
              {list.data.map((r) => (
                <tr key={r._id} className="clickable" onClick={() => setOpenId(r._id)}>
                  <td className="mono">{r.reviewNumber}</td>
                  <td className="mono">{r.limitNumber}</td>
                  <td>{r.customer.fullName}<div className="small muted mono">{r.customer.nrc}</div></td>
                  <td className="small">{dateTime(r.runAt)}<div className="muted">{label(r.trigger)}</div></td>
                  <td>
                    <Badge value={r.recommendation.action} tone={r.recommendation.action === 'NO_CHANGE' ? '' : 'info'} />
                    {r.autoAction?.action === 'FREEZE' && <div className="small fail">Auto-frozen</div>}
                    <div className="small muted">{r.recommendation.reasons.map((x) => x.code).join(', ')}</div>
                  </td>
                  <td className="num">{mmk(r.before.approvedLimit)}</td>
                  <td><Badge value={r.status} tone={r.status === 'PENDING_DECISION' || r.status === 'PROPOSED' ? 'warn' : undefined} /></td>
                  <td className="small">{r.proposal ? `${label(r.proposal.action)}${r.proposal.newLimit ? ` → ${mmk(r.proposal.newLimit)}` : ''} (${r.proposal.by?.name})` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {openId && <ReviewDetail id={openId} onClose={() => setOpenId(null)} onChanged={() => void list.reload()} />}
    </>
  );
}
