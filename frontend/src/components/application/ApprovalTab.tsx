import { dateTime, label, mmk } from '../../lib/format';
import type { Application, ApprovalRound } from '../../lib/types';
import { Badge, Card } from '../ui';

/** The approval chain and its history. Decisions are taken in the DecisionBar at the bottom of the page. */
export function ApprovalTab({ app }: { app: Application }) {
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
