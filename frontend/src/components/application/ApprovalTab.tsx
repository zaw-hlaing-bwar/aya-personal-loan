import { useState } from 'react';
import { api } from '../../lib/api';
import { dateTime, label, mmk } from '../../lib/format';
import { useAsync } from '../../lib/useAsync';
import type { Application, ApprovalRound } from '../../lib/types';
import type { RunAction } from '../../pages/ApplicationDetailPage';
import { Alert, Badge, Card } from '../ui';

export function ApprovalTab({ app, busy, run }: { app: Application; busy: boolean; run: RunAction }) {
  const round = app.approval;
  return (
    <>
      {!round ? (
        <Card>
          <div className="empty">
            {app.status === 'DECLINED' && app.finalDecision?.auto
              ? 'Declined automatically by policy rules: no approval chain was started.'
              : 'The approval chain starts when the application is submitted.'}
          </div>
        </Card>
      ) : (
        <>
          <RoundView round={round} title={`Approval round ${round.round}: ${round.tierName}`} />
          {app.permissions.canAct && <ActionPanel app={app} busy={busy} run={run} />}
          {app.status === 'PENDING_APPROVAL' && !app.permissions.canAct && app.permissions.cannotActReason && (
            <Alert tone="info">You cannot act on this step: {app.permissions.cannotActReason}.</Alert>
          )}
        </>
      )}
      {[...app.approvalHistory].reverse().map((r) => (
        <RoundView key={r.round} round={r} title={`Earlier round ${r.round}: ${r.tierName} (${label(r.outcome)})`} />
      ))}
    </>
  );
}

function RoundView({ round, title }: { round: ApprovalRound; title: string }) {
  return (
    <Card title={title} actions={<span className="small muted">System proposed {mmk(round.proposedLimit)} · started {dateTime(round.startedAt)}</span>}>
      <div className="stepper">
        {round.steps.map((s) => (
          <div key={s.seq} className={`step ${s.status}`}>
            <div className="dot">{s.status === 'APPROVED' ? '✓' : s.status === 'REJECTED' ? '✕' : s.status === 'RETURNED' ? '↩' : s.seq}</div>
            <div className="t">{s.name}</div>
            <div className="s">{label(s.role)}</div>
            <div className="s"><Badge value={s.status} tone={s.status === 'WAITING' ? '' : undefined} /></div>
          </div>
        ))}
      </div>
      <table>
        <thead><tr><th>Step</th><th>Decision</th><th>By</th><th>When</th><th className="num">Limit signed off</th><th>Comment</th></tr></thead>
        <tbody>
          {round.steps.filter((s) => s.actedBy).map((s) => (
            <tr key={s.seq}>
              <td>{s.name}</td>
              <td><Badge value={s.status} /></td>
              <td>{s.actedBy?.name}</td>
              <td className="small">{dateTime(s.actedAt)}</td>
              <td className="num">{s.approvedLimit ? mmk(s.approvedLimit) : '—'}</td>
              <td className="small">{s.reasonCode && <span className="mono">{s.reasonCode} </span>}{s.comment}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function ActionPanel({ app, busy, run }: { app: Application; busy: boolean; run: RunAction }) {
  const round = app.approval!;
  const step = round.steps[round.currentStep];
  const approvedSoFar = round.steps.filter((s) => s.status === 'APPROVED' && s.approvedLimit);
  const proposed = approvedSoFar.length ? approvedSoFar[approvedSoFar.length - 1].approvedLimit! : round.proposedLimit;
  const [limit, setLimit] = useState(proposed);
  const [comment, setComment] = useState('');
  const [reasonCode, setReasonCode] = useState('OTHER');
  const reasons = useAsync(() => api.get<string[]>('/applications/meta/decline-reasons'), []);
  const isLast = round.currentStep === round.steps.length - 1;

  const act = (action: 'APPROVE' | 'RETURN' | 'REJECT') => {
    if (action !== 'APPROVE' && !window.confirm(action === 'RETURN' ? 'Return this application to the maker?' : 'Reject (decline) this application? This is final.')) return;
    const body: Record<string, unknown> = { action, comment: comment || undefined };
    if (action === 'APPROVE' && limit !== proposed) body.approvedLimit = limit;
    if (action === 'REJECT') body.reasonCode = reasonCode;
    void run(
      () => api.post<Application>(`/applications/${app._id}/approval`, body),
      action === 'APPROVE' ? (isLast ? 'Final approval given. The offer has been issued.' : 'Approved. Sent to the next step.') : action === 'RETURN' ? 'Returned to maker.' : 'Application rejected.',
    );
  };

  return (
    <Card title={`Your decision: ${step.name}`}>
      {app.assessment?.recommendation !== 'APPROVE' && (
        <Alert tone="warn">
          The system recommendation is <b>{app.assessment?.recommendation}</b>. Check the reasons on the Assessment tab before approving.
        </Alert>
      )}
      <div className="form-grid">
        <label className="field">
          Limit to approve (MMK)
          <input type="number" step={100000} max={proposed} value={limit} onChange={(e) => setLimit(Number(e.target.value))} />
          <span className="small">Proposed so far: {mmk(proposed)}. You can lower it, but not raise it.</span>
        </label>
        <label className="field span-2">
          Comment {limit !== proposed ? '(required: limit changed)' : '(required to return or reject)'}
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} />
        </label>
        <label className="field">
          Decline reason (if rejecting)
          <select value={reasonCode} onChange={(e) => setReasonCode(e.target.value)}>
            {reasons.data?.map((r) => <option key={r} value={r}>{label(r)}</option>)}
          </select>
        </label>
      </div>
      <div className="actions" style={{ marginTop: 14 }}>
        <button className="ok" disabled={busy} onClick={() => act('APPROVE')}>{isLast ? 'Give final approval' : 'Approve and send to next step'}</button>
        <button disabled={busy} onClick={() => act('RETURN')}>Return to maker</button>
        <button className="danger" disabled={busy} onClick={() => act('REJECT')}>Reject</button>
      </div>
    </Card>
  );
}
