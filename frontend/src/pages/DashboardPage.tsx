import { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, CalendarClock, ChevronRight, CircleCheck, FileClock, Inbox, LucideIcon, RefreshCcw, Send } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, hoursSince, label, mmk, num } from '../lib/format';
import { useT } from '../lib/i18n';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Grade, Loading } from '../components/ui';
import { APPROVER_ROLES, REVIEW_ROLES } from '../components/Layout';
import type { ApplicationSummary } from '../lib/types';

interface Summary {
  applicationsByStatus: Record<string, number>;
  pendingApprovalsByRole: Record<string, number>;
  last30Days: {
    approved: number; declined: number; autoDeclined: number; approvalRatePct: number | null;
    avgTurnaroundHours: number | null; topDeclineReasons: { code: string; description?: string; count: number }[];
  };
  limits: Record<string, { count: number; total: number }>;
  activeLimitsByGrade: { grade: string; count: number; total: number }[];
  activeLimitsBySegment: { segment: string; count: number; total: number }[];
  lifecycle: {
    reviewsPendingDecision: number;
    reviewsAwaitingApproval: number;
    renewalsDue: number;
    autoFrozenLast30Days: number;
    reviewActionsLast30Days: Record<string, number>;
  };
}

/** A case waiting longer than this at one step is shown as late. */
const LATE_AFTER_HOURS = 24;

export function DashboardPage() {
  const { user, hasRole } = useAuth();
  const t = useT();
  const nav = useNavigate();
  const approver = hasRole(...APPROVER_ROLES);
  const officer = hasRole('BRANCH_OFFICER');
  // The list shows the work that belongs to this person: their queue, their own cases, or the latest cases.
  const scope = approver ? 'queue' : officer ? 'mine' : 'all';
  const { data, error, loading } = useAsync(() => api.get<Summary>('/reports/summary'), []);
  const work = useAsync(() => api.get<{ items: ApplicationSummary[]; total: number }>(`/applications?scope=${scope}&pageSize=5`), [scope]);

  if (loading) return <Loading />;
  if (error || !data) return <Alert>{error}</Alert>;

  const s = data.applicationsByStatus;
  const d30 = data.last30Days;
  const items = work.data?.items ?? [];
  const total = work.data?.total ?? 0;
  const drafts = (s.DRAFT ?? 0) + (s.RETURNED ?? 0);

  const attention: { icon: LucideIcon; n: number; text: string; to: string; mine: boolean }[] = [];
  if (approver) attention.push({ icon: Inbox, n: total, text: 'Waiting for your approval', to: '/queue', mine: true });
  if (officer) {
    attention.push({ icon: FileClock, n: drafts, text: 'Drafts / returned', to: '/applications', mine: true });
    attention.push({ icon: Send, n: s.OFFERED ?? 0, text: 'Offers open', to: '/applications', mine: true });
  }
  if (hasRole(...REVIEW_ROLES)) {
    attention.push({ icon: RefreshCcw, n: data.lifecycle.reviewsPendingDecision, text: 'Reviews waiting for a proposal', to: '/reviews', mine: true });
    attention.push({ icon: CircleCheck, n: data.lifecycle.reviewsAwaitingApproval, text: 'Review proposals to approve', to: '/reviews', mine: true });
  }
  attention.push({ icon: CalendarClock, n: data.lifecycle.renewalsDue, text: 'Limits due for renewal', to: '/limits?filter=renewal', mine: false });

  const pipeline: [string, number, string?][] = [
    ['Drafts / returned', drafts],
    ['Pending approval', s.PENDING_APPROVAL ?? 0],
    ['Offers open', s.OFFERED ?? 0],
    ['Active limits', data.limits.ACTIVE?.count ?? 0, mmk(data.limits.ACTIVE?.total ?? 0)],
  ];
  const maxPipe = Math.max(1, ...pipeline.map(([, n]) => n));
  const steps = Object.entries(data.pendingApprovalsByRole);
  const maxGrade = Math.max(1, ...data.activeLimitsByGrade.map((g) => g.total));
  const maxReason = Math.max(1, ...d30.topDeclineReasons.map((r) => r.count));
  const decided = d30.approved + d30.declined;
  const listTitle = approver ? 'Waiting for your decision' : officer ? 'Your recent applications' : 'Recent applications';

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('Welcome, {name}', { name: user?.fullName })}</h1>
          <div className="muted">
            {user?.roles.map((r) => t(label(r))).join(', ')}{user?.branchCode ? ` · ${user.branchCode}` : ''}
          </div>
        </div>
        {approver && items[0] && (
          <Link to={`/applications/${items[0]._id}`} className="btn primary btn-icon">
            {t('Review next case')}<ArrowRight aria-hidden />
          </Link>
        )}
      </div>

      <div className="attn">
        {attention.map(({ icon: Icon, n, text, to, mine }) => (
          <Link key={text} to={to} className={n === 0 ? 'zero' : mine ? 'hot' : ''}>
            <span className="ico"><Icon aria-hidden /></span>
            <span>
              <div className="n">{num(n)}</div>
              <div className="l">{t(text)}</div>
            </span>
            <ChevronRight className="go" aria-hidden />
          </Link>
        ))}
      </div>

      <div className="dash">
        <Panel title={t(listTitle)} action={total > items.length && <Link to={approver ? '/queue' : '/applications'}>{t('View all {n}', { n: total })}<ChevronRight aria-hidden /></Link>}>
          {work.loading && !work.data ? (
            <Loading />
          ) : !items.length ? (
            <div className="empty-state">
              <CircleCheck aria-hidden />
              {approver ? t('Nothing is waiting for you.') : t('No applications found.')}
            </div>
          ) : (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>{t('Applicant')}</th><th>{t('Recommendation')}</th>
                    <th className="num">{t('Proposed / approved')}</th>
                    <th>{approver ? t('Current step') : t('Status')}</th>
                    <th className="num">{approver ? t('Waiting') : t('Updated')}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((a) => {
                    const step = a.approval?.steps?.[a.approval.currentStep ?? 0];
                    const late = approver && hoursSince(a.updatedAt) > LATE_AFTER_HOURS;
                    return (
                      <tr key={a._id} className="clickable" onClick={() => nav(`/applications/${a._id}`)}>
                        <td className="who-cell">
                          <b><Link to={`/applications/${a._id}`} style={{ color: 'inherit' }} onClick={(e) => e.stopPropagation()}>{a.applicant.fullName}</Link></b>
                          <span className="mono muted">{a.applicationNumber}</span>
                        </td>
                        <td>{a.assessment ? <span className="pair"><Grade g={a.assessment.score?.grade} /><Badge value={a.assessment.recommendation} /></span> : <span className="muted">—</span>}</td>
                        <td className="num">{mmk(a.offer?.limit ?? a.finalDecision?.approvedLimit ?? a.assessment?.limit?.finalLimit ?? a.requestedLimit)}</td>
                        <td>{approver && step ? step.name : <Badge value={a.status} />}</td>
                        <td className={`num${late ? ' late' : ''}`}>{ago(a.updatedAt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel title={t('Pipeline')} action={<Link to="/applications">{t('Applications')}<ChevronRight aria-hidden /></Link>}>
          <div className="panel-body">
            <div className="rows">
              {pipeline.map(([k, n, sub]) => (
                <div className="row" key={k}>
                  <span className="k">{t(k)}</span>
                  <span className="v">{num(n)}{sub && <small>{sub}</small>}</span>
                  <div className="bar"><span style={{ width: `${(n / maxPipe) * 100}%` }} /></div>
                </div>
              ))}
            </div>
            <dl className="kv-lines">
              <div style={{ color: 'var(--faint)', fontSize: 12, fontWeight: 600 }}>{t('Pending approvals by step')}</div>
              {steps.length === 0 ? (
                <div>{t('Nothing waiting.')}</div>
              ) : (
                steps.map(([role, n]) => <div key={role}><span>{t(label(role))}</span><b>{n}</b></div>)
              )}
            </dl>
          </div>
        </Panel>
      </div>

      <div className="dash-3">
        <Panel title={t('Last 30 days')} action={<Link to="/reports">{t('Reports')}<ChevronRight aria-hidden /></Link>}>
          <div className="panel-body">
            <div className="muted small">{t('Approval rate')}</div>
            <div className="big">{d30.approvalRatePct === null ? '—' : `${d30.approvalRatePct}%`}</div>
            <div className="split-bar" role="img" aria-label={`${t('Approved')} ${d30.approved}, ${t('Declined')} ${d30.declined}`}>
              {decided > 0 && <span className="a" style={{ width: `${(d30.approved / decided) * 100}%` }} />}
              {d30.declined > 0 && <span className="b" style={{ flex: 1 }} />}
            </div>
            <div className="legend">
              <span><i style={{ background: 'var(--ok)' }} />{t('Approved')} <b>{num(d30.approved)}</b></span>
              <span><i style={{ background: 'var(--bad)' }} />{t('Declined')} <b>{num(d30.declined)}</b></span>
            </div>
            <dl className="kv-lines">
              <div><span>{t('Declined automatically')}</span><b>{num(d30.autoDeclined)}</b></div>
              <div>
                <span>{t('Average turnaround (submission to decision)')}</span>
                <b>{d30.avgTurnaroundHours === null ? '—' : d30.avgTurnaroundHours < 1 ? '< 1 h' : `${d30.avgTurnaroundHours} h`}</b>
              </div>
            </dl>
          </div>
        </Panel>

        <Panel title={t('Top decline reasons')}>
          <div className="panel-body">
            {d30.topDeclineReasons.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>{t('None')}</p>
            ) : (
              <div className="rows">
                {d30.topDeclineReasons.slice(0, 5).map((r) => (
                  <div className="row" key={r.code}>
                    <span className="k"><span className="code">{r.code}</span><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.description}>{r.description ?? label(r.code)}</span></span>
                    <span className="v">{num(r.count)}</span>
                    <div className="bar"><span style={{ width: `${(r.count / maxReason) * 100}%` }} /></div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Panel>

        <Panel title={t('Active limits by grade')} action={<Link to="/limits">{t('Credit limits')}<ChevronRight aria-hidden /></Link>}>
          <div className="panel-body">
            {data.activeLimitsByGrade.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>{t('No active limits yet.')}</p>
            ) : (
              <div className="rows">
                {data.activeLimitsByGrade.map((g) => (
                  <div className="row" key={g.grade}>
                    <span className="k"><Grade g={g.grade} />{t('{n} limits', { n: g.count })}</span>
                    <span className="v">{mmk(g.total)}</span>
                    <div className="bar"><span style={{ width: `${(g.total / maxGrade) * 100}%` }} /></div>
                  </div>
                ))}
              </div>
            )}
            <dl className="kv-lines">
              <div><span>{t('Frozen limits')}</span><b>{num(data.limits.FROZEN?.count ?? 0)}</b></div>
              <div><span>{t('Auto-frozen by review (30 days)')}</span><b>{num(data.lifecycle.autoFrozenLast30Days)}</b></div>
            </dl>
          </div>
        </Panel>
      </div>
    </>
  );
}

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{title}</h2>
        {action && <span className="r">{action}</span>}
      </div>
      {children}
    </section>
  );
}
