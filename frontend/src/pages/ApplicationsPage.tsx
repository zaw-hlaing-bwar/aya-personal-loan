import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { date, mmk } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Card, Grade, Loading } from '../components/ui';
import type { ApplicationSummary } from '../lib/types';

const STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'RETURNED', 'DECLINED', 'OFFERED', 'OFFER_REJECTED', 'OFFER_EXPIRED', 'LIMIT_ACTIVE', 'WITHDRAWN'];

export function ApplicationsPage({ scope }: { scope: 'all' | 'queue' }) {
  const nav = useNavigate();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [mine, setMine] = useState(false);
  const [page, setPage] = useState(1);

  const params = new URLSearchParams({ scope: scope === 'queue' ? 'queue' : mine ? 'mine' : 'all', page: String(page) });
  if (status && scope !== 'queue') params.set('status', status);
  if (q) params.set('q', q);
  const { data, error, loading } = useAsync(
    () => api.get<{ items: ApplicationSummary[]; total: number; pageSize: number }>(`/applications?${params}`),
    [params.toString()],
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{scope === 'queue' ? 'My approval queue' : 'Applications'}</h1>
          <div className="muted">
            {scope === 'queue'
              ? 'Applications whose current approval step needs your role'
              : 'All applications you can see'}
          </div>
        </div>
      </div>
      <Card>
        <div className="actions" style={{ marginBottom: 12 }}>
          <input placeholder="Search number, name or NRC" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} style={{ width: 280 }} />
          {scope === 'all' && (
            <>
              <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
                <option value="">All statuses</option>
                {STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
              </select>
              <label className="field inline">
                <input type="checkbox" checked={mine} onChange={(e) => { setMine(e.target.checked); setPage(1); }} /> Created by me
              </label>
            </>
          )}
        </div>
        <Alert>{error}</Alert>
        {loading && !data ? (
          <Loading />
        ) : !data?.items.length ? (
          <div className="empty">{scope === 'queue' ? 'Nothing is waiting for you.' : 'No applications found.'}</div>
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th>Number</th><th>Applicant</th><th>Status</th><th>Segment</th><th>Grade</th>
                  <th>Recommendation</th><th className="num">Requested</th><th className="num">Proposed / approved</th>
                  <th>Current step</th><th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((a) => {
                  const step = a.approval?.steps?.[a.approval.currentStep ?? 0];
                  return (
                    <tr key={a._id} className="clickable" onClick={() => nav(`/applications/${a._id}`)}>
                      <td className="mono">{a.applicationNumber}{a.type === 'RENEWAL' && <div><Badge value="RENEWAL" tone="info" /></div>}</td>
                      <td>{a.applicant.fullName}<div className="small muted mono">{a.applicant.nrc}</div></td>
                      <td><Badge value={a.status} /></td>
                      <td>{a.assessment?.segment ?? '—'}</td>
                      <td><Grade g={a.assessment?.score?.grade} /></td>
                      <td><Badge value={a.assessment?.recommendation} /></td>
                      <td className="num">{mmk(a.requestedLimit)}</td>
                      <td className="num">{mmk(a.offer?.limit ?? a.finalDecision?.approvedLimit ?? a.assessment?.limit?.finalLimit)}</td>
                      <td className="small">{a.status === 'PENDING_APPROVAL' && step ? step.name : '—'}</td>
                      <td className="small">{date(a.updatedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="actions" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
              <span className="muted small">{data.total} total</span>
              <button className="small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
              <button className="small" disabled={page * data.pageSize >= data.total} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
