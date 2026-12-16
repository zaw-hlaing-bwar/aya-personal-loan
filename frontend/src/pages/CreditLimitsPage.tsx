import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, dateTime, label, mmk } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Card, Grade, KV, Loading, Modal } from '../components/ui';
import { ReviewDetail } from '../components/ReviewDetail';
import type { Application, CreditLimit, LimitReview } from '../lib/types';

export function CreditLimitsPage() {
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [status, setStatus] = useState(params.get('filter') === 'renewal' ? 'RENEWAL_DUE' : '');
  const [openId, setOpenId] = useState<string | null>(null);
  const query = new URLSearchParams();
  if (q) query.set('q', q);
  if (status === 'RENEWAL_DUE') query.set('renewalDue', 'true');
  else if (status) query.set('status', status);
  const list = useAsync(() => api.get<CreditLimit[]>(`/credit-limits?${query}`), [query.toString()]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Credit limits</h1>
          <div className="muted">Pre-approved limits created when a customer accepts an offer. Drawdown happens outside the LOS.</div>
        </div>
      </div>
      <Card>
        <div className="actions" style={{ marginBottom: 12 }}>
          <input placeholder="Search limit, application, name or NRC" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 300 }} />
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            <option value="RENEWAL_DUE">Due for renewal</option>
            {['ACTIVE', 'FROZEN', 'RENEWED', 'CANCELLED', 'EXPIRED'].map((s) => <option key={s} value={s}>{label(s)}</option>)}
          </select>
        </div>
        <Alert>{list.error}</Alert>
        {list.loading && !list.data ? <Loading /> : !list.data?.length ? <div className="empty">No credit limits.</div> : (
          <table>
            <thead>
              <tr>
                <th>Limit</th><th>Customer</th><th>Status</th><th>Grade</th><th className="num">Approved</th><th className="num">Available</th>
                <th>Expires</th><th>Review</th><th>Renewal</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((l) => (
                <tr key={l._id} className="clickable" onClick={() => setOpenId(l._id)}>
                  <td className="mono">{l.limitNumber}</td>
                  <td>{l.customer.fullName}<div className="small muted mono">{l.customer.nrc}</div></td>
                  <td>
                    <Badge value={l.status} />{l.status === 'FROZEN' && l.freezeSource && <div className="small muted">by {l.freezeSource.toLowerCase()}</div>}
                    {l.pendingAction && <div className="small"><Badge value={`${l.pendingAction.action}_REQUESTED`} tone="warn" /></div>}
                  </td>
                  <td><Grade g={l.grade} /></td>
                  <td className="num">{mmk(l.approvedLimit)}</td>
                  <td className="num">{mmk(l.availableLimit)}</td>
                  <td>{date(l.expiryDate)}</td>
                  <td className="small">
                    {l.openReview ? <Badge value={l.openReview.status} tone="warn" /> : l.nextReviewDueAt && ['ACTIVE', 'FROZEN'].includes(l.status) ? `next ${date(l.nextReviewDueAt)}` : '—'}
                  </td>
                  <td className="small">
                    {l.renewal.openApplication ? <span className="mono">{l.renewal.openApplication.applicationNumber}</span>
                      : l.renewal.due ? <Badge value="DUE" tone="warn" />
                      : l.status === 'ACTIVE' ? `opens ${date(l.renewal.windowOpensAt)}` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {openId && <LimitModal id={openId} onClose={() => setOpenId(null)} onChanged={() => void list.reload()} />}
    </>
  );
}

function LimitModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { hasRole } = useAuth();
  const nav = useNavigate();
  const { data: l, error, loading, reload } = useAsync(() => api.get<CreditLimit & {
    reviews: LimitReview[]; renewalOfNumber: string | null; renewedByNumber: string | null;
    /** What this user may do with the pending action; null when none is waiting. */
    pendingActionPermissions: { canDecide: boolean; cannotDecideReason: string | null; canWithdraw: boolean } | null;
  }>(`/credit-limits/${id}`), [id]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
      await reload();
      onChanged();
    } catch (e) {
      setActionError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = (op: 'freeze' | 'unfreeze' | 'cancel') => {
    const reason = window.prompt(`Reason to ${op} this limit?`);
    if (reason) void act(() => api.post(`/credit-limits/${id}/${op}`, { reason }));
  };
  const decide = (decision: 'approve' | 'reject') => {
    const comment = window.prompt(decision === 'approve' ? 'Comment (optional)' : 'Reason for rejecting?');
    if (comment === null || (decision === 'reject' && !comment.trim())) return;
    void act(() => api.post(`/credit-limits/${id}/pending-action/${decision}`, { comment: comment.trim() || undefined }));
  };
  const withdraw = () => {
    if (window.confirm('Withdraw this request?')) void act(() => api.post(`/credit-limits/${id}/pending-action/withdraw`));
  };
  const runReview = () =>
    act(async () => {
      const r = await api.post<LimitReview>(`/credit-limits/${id}/review`);
      if (r.status !== 'CLOSED') setReviewId(r._id);
    });
  const renew = () =>
    act(async () => {
      const app = await api.post<Application>(`/credit-limits/${id}/renew`);
      nav(`/applications/${app._id}`);
    });

  if (reviewId) return <ReviewDetail id={reviewId} onClose={() => { setReviewId(null); void reload(); onChanged(); }} />;

  return (
    <Modal title={l ? `Credit limit ${l.limitNumber}` : 'Credit limit'} onClose={onClose}>
      {loading && !l ? <Loading /> : !l ? <Alert>{error}</Alert> : (
        <>
          <Alert>{actionError}</Alert>
          {l.renewal.due && !l.renewal.openApplication && (
            <Alert tone="warn">This limit expires on {date(l.expiryDate)} and is due for renewal.</Alert>
          )}
          {l.openReview && (
            <Alert tone="warn">
              Review {l.openReview.reviewNumber} is waiting ({label(l.openReview.status)}).{' '}
              <button className="link" onClick={() => setReviewId(l.openReview!._id)}>Open it →</button>
            </Alert>
          )}
          {l.pendingAction && (() => {
            const pa = l.pendingAction;
            const perm = l.pendingActionPermissions;
            const step = pa.run.steps[pa.run.currentStep];
            return (
              <Alert tone="warn">
                <b>{label(pa.action)} requested</b> by {pa.requestedBy?.name} on {dateTime(pa.requestedAt)}: {pa.reason}
                {step && (
                  <div className="small">
                    Waiting for {step.name} ({step.roles.map((r) => label(r)).join(' or ')}
                    {step.approvalsRequired > 1 ? `, ${step.approvals.length} of ${step.approvalsRequired} signed` : ''})
                  </div>
                )}
                <div className="actions" style={{ marginTop: 8 }}>
                  {perm?.canDecide && <button className="primary" disabled={busy} onClick={() => decide('approve')}>Approve {label(pa.action).toLowerCase()}</button>}
                  {perm?.canDecide && <button className="danger" disabled={busy} onClick={() => decide('reject')}>Reject</button>}
                  {perm?.canWithdraw && <button disabled={busy} onClick={withdraw}>Withdraw request</button>}
                  {!perm?.canDecide && !perm?.canWithdraw && perm?.cannotDecideReason && <span className="small muted">{perm.cannotDecideReason}</span>}
                </div>
              </Alert>
            );
          })()}
          <KV rows={[
            ['Status', <><Badge value={l.status} />{l.freezeSource && l.status === 'FROZEN' ? <span className="small muted"> frozen by {l.freezeSource.toLowerCase()}</span> : null}</>],
            ['Customer', `${l.customer.fullName} (${l.customer.nrc})`],
            ['Application', <Link to={`/applications/${l.applicationId}`}>{l.applicationNumber}</Link>],
            ['Approved / available', `${mmk(l.approvedLimit)} / ${mmk(l.availableLimit)}`],
            ['Rate / fee', `${l.interestRatePct}% / ${l.processingFeePct}%`],
            ['Valid', `${date(l.validFrom)} to ${date(l.expiryDate)}`],
            ['Segment / grade', <>{l.segment} <Grade g={l.grade} /></>],
            ['Last / next review', `${date(l.lastReviewedAt)} / ${['ACTIVE', 'FROZEN'].includes(l.status) ? date(l.nextReviewDueAt) : '—'}`],
            ['Renewal', l.renewal.openApplication
              ? <Link to={`/applications/${l.renewal.openApplication._id}`}>{l.renewal.openApplication.applicationNumber} ({label(l.renewal.openApplication.status)})</Link>
              : l.status === 'ACTIVE' ? `window opens ${date(l.renewal.windowOpensAt)}` : '—'],
            ...(l.renewalOfNumber ? [['Renews', <span className="mono">{l.renewalOfNumber}</span>] as [string, React.ReactNode]] : []),
            ...(l.renewedByNumber ? [['Replaced by', <span className="mono">{l.renewedByNumber}</span>] as [string, React.ReactNode]] : []),
          ]} />

          <div className="actions" style={{ marginTop: 14 }}>
            {hasRole('BRANCH_OFFICER') && l.status === 'ACTIVE' && !l.renewal.openApplication && (
              <button className="primary" disabled={busy || !l.renewal.due} onClick={renew}
                title={l.renewal.due ? '' : `Renewal opens ${date(l.renewal.windowOpensAt)}`}>
                Start renewal
              </button>
            )}
            {hasRole('CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD') && ['ACTIVE', 'FROZEN'].includes(l.status) && !l.openReview && (
              <button disabled={busy} onClick={runReview}>Run review now</button>
            )}
            {hasRole('CREDIT_MANAGER', 'CREDIT_HEAD') && !l.pendingAction && (
              <>
                {l.status === 'ACTIVE' && <button disabled={busy} onClick={() => changeStatus('freeze')}>Freeze</button>}
                {l.status === 'FROZEN' && <button disabled={busy} onClick={() => changeStatus('unfreeze')}>Unfreeze</button>}
                {['ACTIVE', 'FROZEN'].includes(l.status) && <button className="danger" disabled={busy} onClick={() => changeStatus('cancel')}>Cancel limit</button>}
              </>
            )}
          </div>

          <h3>Reviews</h3>
          {!l.reviews.length ? <p className="muted small">No reviews yet.</p> : (
            <table>
              <thead><tr><th>Review</th><th>Run</th><th>Recommendation</th><th>Status</th></tr></thead>
              <tbody>
                {l.reviews.map((r) => (
                  <tr key={r._id} className="clickable" onClick={() => setReviewId(r._id)}>
                    <td className="mono">{r.reviewNumber}</td>
                    <td className="small">{dateTime(r.runAt)} · {label(r.trigger)}</td>
                    <td><Badge value={r.recommendation.action} tone={r.recommendation.action === 'NO_CHANGE' ? '' : 'info'} /></td>
                    <td><Badge value={r.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h3>History</h3>
          <ul className="timeline">
            {[...l.events].reverse().map((e, i) => (
              <li key={i}><b>{label(e.type)}</b> <span className="small muted">{dateTime(e.at)} · {e.by?.name}</span><div className="small">{e.reason}</div></li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}
