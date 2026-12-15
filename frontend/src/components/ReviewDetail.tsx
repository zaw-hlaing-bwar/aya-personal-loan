import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, fact, label, mmk } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import type { LimitReview, ReviewAction } from '../lib/types';
import { Alert, Badge, Grade, KV, Loading, Modal } from './ui';

const ACTIONS: ReviewAction[] = ['NO_CHANGE', 'DECREASE', 'INCREASE', 'FREEZE', 'UNFREEZE', 'CANCEL'];
const ACTION_HELP: Record<ReviewAction, string> = {
  NO_CHANGE: 'Leave the limit as it is (a frozen limit stays frozen)',
  DECREASE: 'Lower the limit; the amount already drawn is kept',
  INCREASE: 'Raise the limit, up to the maximum this review supports',
  FREEZE: 'Stop further drawdowns (or confirm an automatic freeze)',
  UNFREEZE: 'Allow drawdowns again',
  CANCEL: 'Close the limit permanently',
};

/** Review detail with the maker (propose) and checker (approve/reject) actions. */
export function ReviewDetail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged?: () => void }) {
  const { user, hasRole } = useAuth();
  const { data: r, setData, error, loading } = useAsync(() => api.get<LimitReview>(`/limit-reviews/${id}`), [id]);
  const [action, setAction] = useState<ReviewAction | null>(null);
  const [newLimit, setNewLimit] = useState<number | ''>('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const call = async (path: string, body: object) => {
    setBusy(true);
    setActionError(null);
    try {
      setData(await api.post<LimitReview>(`/limit-reviews/${id}/${path}`, body));
      setComment('');
      onChanged?.();
    } catch (e) {
      setActionError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (loading && !r) return <Modal title="Review" onClose={onClose}><Loading /></Modal>;
  if (!r) return <Modal title="Review" onClose={onClose}><Alert>{error}</Alert></Modal>;

  const chosen = action ?? r.recommendation.action;
  const needsAmount = chosen === 'DECREASE' || chosen === 'INCREASE';
  const amount = newLimit === '' ? (needsAmount ? r.recommendation.proposedLimit : undefined) : newLimit;
  const s = r.snapshot;
  const isMaker = hasRole('CREDIT_ANALYST');
  const isChecker = hasRole('CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE');
  const ownProposal = r.proposal?.by?.userId === user?.id;

  return (
    <Modal title={`Review ${r.reviewNumber} · ${r.limitNumber}`} onClose={onClose}>
      <Alert>{actionError}</Alert>
      <div className="actions" style={{ marginBottom: 12 }}>
        <Badge value={r.status} tone={r.status === 'PENDING_DECISION' || r.status === 'PROPOSED' ? 'warn' : undefined} />
        <span className="small muted">{label(r.trigger)} review · {dateTime(r.runAt)} · policy v{r.configVersion}</span>
        <Link to={`/limits?q=${r.limitNumber}`} className="small" onClick={onClose}>Open limit →</Link>
      </div>

      {r.autoAction?.action === 'FREEZE' && (
        <Alert tone="warn">The limit was frozen automatically by this review on {dateTime(r.autoAction.at)}. Decide whether to keep it frozen, unfreeze or cancel it.</Alert>
      )}

      <div className="grid cols-2">
        <div>
          <h3 style={{ marginTop: 0 }}>Recommendation</h3>
          <KV rows={[
            ['Action', <Badge value={r.recommendation.action} tone={r.recommendation.action === 'NO_CHANGE' ? '' : 'info'} />],
            ...(r.recommendation.action === 'DECREASE' || r.recommendation.action === 'INCREASE'
              ? [['Proposed limit', mmk(r.recommendation.proposedLimit)] as [string, string]] : []),
            ['Most an increase may be', mmk(r.recommendation.maxEligibleLimit)],
          ]} />
          {r.recommendation.reasons.length > 0 && (
            <ul className="small">{r.recommendation.reasons.map((x) => <li key={x.code}><span className="mono">{x.code}</span> — {x.message}</li>)}</ul>
          )}
        </div>
        <div>
          <h3 style={{ marginTop: 0 }}>Limit then and now</h3>
          <KV rows={[
            ['Customer', `${r.customer.fullName} (${r.customer.nrc})`],
            ['Status at review', <Badge value={r.before.status} />],
            ['Approved / available', `${mmk(r.before.approvedLimit)} / ${mmk(r.before.availableLimit)}`],
            ['Grade at approval → now', s ? <><Grade g={s.origin.grade} /> → <Grade g={s.score.grade} /> <span className="small muted">({s.score.total} pts)</span></> : '—'],
            ['Assessed income then → now', s ? `${mmk(s.origin.assessedIncome)} → ${mmk(s.income.assessed)}` : '—'],
            ['Recalculated limit', s ? mmk(s.limit.finalLimit) : '—'],
          ]} />
        </div>
      </div>

      {s && (
        <>
          <h3>Review rules</h3>
          <table>
            <thead><tr><th>Rule</th><th>Type</th><th>Actual</th><th>Result</th></tr></thead>
            <tbody>
              {s.ruleResults.map((x) => (
                <tr key={x.code} style={!x.applicable ? { opacity: 0.5 } : undefined}>
                  <td>{x.description}<div className="small muted mono">{x.fact} {x.operator} {fact(x.expected)}</div></td>
                  <td><Badge value={x.severity} tone={x.severity === 'FREEZE' ? 'bad' : 'warn'} /></td>
                  <td className="mono small">{fact(x.actual)}</td>
                  <td>{!x.applicable ? <span className="small muted">n/a</span> : x.passed ? <span className="pass">Pass</span> : <span className="fail">Fail</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {r.rejectedProposals.length > 0 && (
        <>
          <h3>Rejected proposals</h3>
          <ul className="small">
            {r.rejectedProposals.map((p, i) => (
              <li key={i}>{label(p.action)}{p.newLimit ? ` to ${mmk(p.newLimit)}` : ''} by {p.by?.name}: “{p.comment}” — rejected by {p.rejectedBy?.name}</li>
            ))}
          </ul>
        </>
      )}

      {r.proposal && (
        <Alert tone={r.status === 'APPLIED' ? 'ok' : 'info'}>
          <b>{r.status === 'APPLIED' ? 'Applied' : 'Proposed'}:</b> {label(r.proposal.action)}
          {r.proposal.newLimit ? ` to ${mmk(r.proposal.newLimit)}` : ''} by {r.proposal.by?.name} — “{r.proposal.comment}”
          {r.decision && <> · approved by {r.decision.by?.name}{r.decision.comment ? ` (“${r.decision.comment}”)` : ''}</>}
        </Alert>
      )}
      {r.closedNote && <p className="small muted">{r.closedNote}</p>}

      {r.status === 'PENDING_DECISION' && (
        isMaker ? (
          <div className="card" style={{ marginTop: 12 }}>
            <h3 style={{ marginTop: 0 }}>Propose a decision</h3>
            <div className="form-grid">
              <label className="field">
                Action
                <select value={chosen} onChange={(e) => { setAction(e.target.value as ReviewAction); setNewLimit(''); }}>
                  {ACTIONS.map((a) => <option key={a} value={a}>{label(a)}</option>)}
                </select>
                <span className="small">{ACTION_HELP[chosen]}</span>
              </label>
              {needsAmount && (
                <label className="field">
                  New limit (MMK)
                  <input type="number" step={100000} value={amount ?? ''} onChange={(e) => setNewLimit(e.target.value === '' ? '' : Number(e.target.value))} />
                </label>
              )}
              <label className="field span-3">
                Comment (required)
                <textarea value={comment} onChange={(e) => setComment(e.target.value)} />
              </label>
            </div>
            <div className="actions" style={{ marginTop: 10 }}>
              <button className="primary" disabled={busy || comment.trim().length < 3}
                onClick={() => call('propose', { action: chosen, newLimit: needsAmount ? amount : undefined, comment })}>
                Send to checker
              </button>
            </div>
          </div>
        ) : <Alert tone="info">Waiting for a credit analyst to propose a decision.</Alert>
      )}

      {r.status === 'PROPOSED' && (
        isChecker && !ownProposal ? (
          <div className="card" style={{ marginTop: 12 }}>
            <h3 style={{ marginTop: 0 }}>Check the proposal</h3>
            <label className="field">
              Comment {`(required to reject)`}
              <input value={comment} onChange={(e) => setComment(e.target.value)} />
            </label>
            <div className="actions" style={{ marginTop: 10 }}>
              <button className="ok" disabled={busy} onClick={() => call('approve', { comment: comment || undefined })}>Approve and apply</button>
              <button className="danger" disabled={busy || !comment.trim()} onClick={() => call('reject', { comment })}>Reject back to analyst</button>
            </div>
            {r.proposal?.action === 'INCREASE' && (
              <p className="small muted">Increases must be approved by the final approver of the approval tier for the new amount.</p>
            )}
          </div>
        ) : <Alert tone="info">{ownProposal ? 'You proposed this, so a different checker must approve it.' : 'Waiting for a credit manager or head of credit to approve.'}</Alert>
      )}
    </Modal>
  );
}
