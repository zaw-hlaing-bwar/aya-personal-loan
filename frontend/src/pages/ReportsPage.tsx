import { useState } from 'react';
import { api, downloadFile, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { label as nice, mmk, num } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Card, Grade, Loading } from '../components/ui';
import { BarChart, CellBar, LineChart, compact } from '../components/charts';

interface Bucket { key: string; count: number; approved: number; drawn: number }
interface Portfolio {
  branch: string | null;
  asOf: string;
  total: { count: number; approved: number; drawn: number; utilisationPct: number | null };
  byStatus: Bucket[]; bySegment: Bucket[]; byGrade: Bucket[]; byBranch: Bucket[]; byEmployerTier: Bucket[]; topEmployers: Bucket[];
  utilisation: Bucket[];
  expiring: { in30: number; in60: number; in90: number };
  reviewOverdue: number;
}
interface FlowMonth {
  month: string; submitted: number; approved: number; declined: number; autoDeclined: number; approvalRatePct: number | null;
  requestedAmount: number; approvedAmount: number; avgTurnaroundHours: number | null; offersAccepted: number; offersRejected: number; offersExpired: number;
}
interface Flow {
  months: FlowMonth[];
  bySegment: { segment: string; approved: number; declined: number; approvedAmount: number; approvalRatePct: number | null }[];
  declineReasons: { code: string; count: number }[];
}
interface Reviews {
  reviews: number; needingDecision: number; autoFrozen: number;
  recommended: { action: string; count: number }[];
  applied: { action: string; count: number; limitChange: number }[];
  rulesTriggered: { code: string; count: number }[];
}
type TrendPoint = { date: string; count: number; approved: number; drawn: number };

const pct = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${num(n, 1)}%`);
const util = (b: Bucket) => (b.approved ? (b.drawn / b.approved) * 100 : null);
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const todayMmt = () => new Date(Date.now() + 390 * 60_000).toISOString().slice(0, 10);

function BookTable({ rows, keyLabel, render }: { rows: Bucket[]; keyLabel: string; render?: (k: string) => React.ReactNode }) {
  if (!rows.length) return <div className="empty">No live limits.</div>;
  const max = Math.max(...rows.map((r) => r.approved));
  return (
    <table>
      <thead><tr><th>{keyLabel}</th><th className="num">Limits</th><th className="num">Approved</th><th style={{ width: '22%' }} /><th className="num">Drawn</th><th className="num">Used</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td>{render ? render(r.key) : nice(r.key)}</td>
            <td className="num">{num(r.count)}</td>
            <td className="num">{compact(r.approved)}</td>
            <td><CellBar value={r.approved} max={max} /></td>
            <td className="num">{compact(r.drawn)}</td>
            <td className="num">{pct(util(r))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ReportsPage() {
  const { hasRole } = useAuth();
  const [months, setMonths] = useState(12);
  const [trendDays, setTrendDays] = useState(365);
  const [showFlowTable, setShowFlowTable] = useState(false);
  const [showTrendTable, setShowTrendTable] = useState(false);
  const portfolio = useAsync(() => api.get<Portfolio>('/reports/portfolio'), []);
  const flow = useAsync(() => api.get<Flow>(`/reports/flow?months=${months}`), [months]);
  const reviews = useAsync(() => api.get<Reviews>(`/reports/reviews?months=${months}`), [months]);
  const trend = useAsync(() => api.get<TrendPoint[]>(`/reports/trend?days=${trendDays}`), [trendDays]);
  const canExport = hasRole('BRANCH_MANAGER', 'CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE', 'RISK_ADMIN', 'ADMIN');

  if (portfolio.loading && !portfolio.data) return <Loading />;
  if (!portfolio.data) return <Alert>{portfolio.error}</Alert>;
  const p = portfolio.data;
  const frozen = p.byStatus.find((s) => s.key === 'FROZEN')?.count ?? 0;
  const fm = flow.data?.months ?? [];
  const totals = fm.reduce((a, m) => ({ submitted: a.submitted + m.submitted, approved: a.approved + m.approved, declined: a.declined + m.declined, approvedAmount: a.approvedAmount + m.approvedAmount }), { submitted: 0, approved: 0, declined: 0, approvedAmount: 0 });
  const utilMax = Math.max(...p.utilisation.map((u) => u.count));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Portfolio reports</h1>
          <div className="muted">{p.branch ? `Branch ${p.branch} only.` : 'All branches.'} Live limits are those active or frozen. Months are Myanmar time.</div>
        </div>
        <label className="field inline">
          Period
          <select value={months} onChange={(e) => setMonths(Number(e.target.value))} aria-label="Period">
            <option value={3}>Last 3 months</option><option value={6}>Last 6 months</option><option value={12}>Last 12 months</option><option value={24}>Last 24 months</option>
          </select>
        </label>
      </div>

      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <div className="stat"><div className="k">Live limits</div><div className="v">{num(p.total.count)}</div><div className="small muted">{frozen} frozen</div></div>
        <div className="stat"><div className="k">Approved limits</div><div className="v">{compact(p.total.approved)}</div><div className="small muted">{mmk(p.total.approved)}</div></div>
        <div className="stat"><div className="k">Drawn</div><div className="v">{compact(p.total.drawn)}</div><div className="small muted">{pct(p.total.utilisationPct)} of approved</div></div>
        <div className="stat"><div className="k">Coming up</div>
          <div className="small" style={{ marginTop: 6 }}>{p.expiring.in30} expire within 30 days · {p.expiring.in90} within 90<br />{p.reviewOverdue} review(s) overdue</div></div>
      </div>

      <Card title="Limits over time" actions={
        <span className="actions">
          <select value={trendDays} onChange={(e) => setTrendDays(Number(e.target.value))} aria-label="Trend period">
            <option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>12 months</option><option value={1095}>3 years</option>
          </select>
          <button className="small" onClick={() => setShowTrendTable((v) => !v)}>{showTrendTable ? 'Show chart' : 'Show table'}</button>
        </span>
      }>
        <Alert>{trend.error}</Alert>
        {!trend.data ? <Loading /> : trend.data.length < 2 ? (
          <div className="empty">
            The trend builds up from a daily snapshot taken by the hourly job.
            {trend.data.length === 1 ? ` The first was taken on ${dayLabel(trend.data[0].date)}; the line appears from tomorrow.` : ' No snapshot has been taken yet.'}
          </div>
        ) : showTrendTable ? (
          <table>
            <thead><tr><th>Date</th><th className="num">Live limits</th><th className="num">Approved</th><th className="num">Drawn</th><th className="num">Used</th></tr></thead>
            <tbody>{[...trend.data].reverse().map((t) => (
              <tr key={t.date}><td>{t.date}</td><td className="num">{num(t.count)}</td><td className="num">{mmk(t.approved)}</td><td className="num">{mmk(t.drawn)}</td><td className="num">{pct(t.approved ? (t.drawn / t.approved) * 100 : null)}</td></tr>
            ))}</tbody>
          </table>
        ) : (
          <LineChart
            ariaLabel="Approved and drawn limits over time"
            labels={trend.data.map((t) => dayLabel(t.date))}
            series={[{ name: 'Approved', values: trend.data.map((t) => t.approved) }, { name: 'Drawn', values: trend.data.map((t) => t.drawn) }]}
            format={mmk}
          />
        )}
      </Card>

      <Card title="Applications by month" actions={<button className="small" onClick={() => setShowFlowTable((v) => !v)}>{showFlowTable ? 'Show chart' : 'Show table'}</button>}>
        <Alert>{flow.error}</Alert>
        {!flow.data ? <Loading /> : (
          <>
            <div className="small muted" style={{ marginBottom: 8 }}>
              {num(totals.submitted)} submitted · {num(totals.approved)} approved · {num(totals.declined)} declined
              {totals.approved + totals.declined > 0 && ` · approval rate ${pct((totals.approved / (totals.approved + totals.declined)) * 100)}`} · {mmk(totals.approvedAmount)} approved in the period.
              Decisions are counted in the month they were made.
            </div>
            {showFlowTable ? (
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead><tr><th>Month</th><th className="num">Submitted</th><th className="num">Approved</th><th className="num">Declined</th><th className="num">of which automatic</th><th className="num">Approval rate</th><th className="num">Requested</th><th className="num">Approved amount</th><th className="num">Avg. decision time</th><th className="num">Offers accepted / rejected / expired</th></tr></thead>
                  <tbody>{fm.map((m) => (
                    <tr key={m.month}>
                      <td>{monthLabel(m.month)}</td><td className="num">{m.submitted}</td><td className="num">{m.approved}</td><td className="num">{m.declined}</td><td className="num">{m.autoDeclined}</td>
                      <td className="num">{pct(m.approvalRatePct)}</td><td className="num">{compact(m.requestedAmount)}</td><td className="num">{compact(m.approvedAmount)}</td>
                      <td className="num">{m.avgTurnaroundHours === null ? '—' : `${num(m.avgTurnaroundHours, 1)} h`}</td>
                      <td className="num">{m.offersAccepted} / {m.offersRejected} / {m.offersExpired}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : (
              <BarChart
                ariaLabel="Applications approved and declined by month"
                labels={fm.map((m) => monthLabel(m.month))}
                series={[{ name: 'Approved', values: fm.map((m) => m.approved) }, { name: 'Declined', values: fm.map((m) => m.declined) }]}
                format={(n) => `${num(n)} application${n === 1 ? '' : 's'}`}
              />
            )}
          </>
        )}
      </Card>

      <div className="grid cols-2">
        <Card title="Decisions by segment">
          {!flow.data?.bySegment.length ? <div className="empty">No decisions in the period.</div> : (
            <table>
              <thead><tr><th>Segment</th><th className="num">Approved</th><th className="num">Declined</th><th className="num">Approval rate</th><th className="num">Approved amount</th></tr></thead>
              <tbody>{flow.data.bySegment.map((s) => (
                <tr key={s.segment}><td>{s.segment}</td><td className="num">{s.approved}</td><td className="num">{s.declined}</td><td className="num">{pct(s.approvalRatePct)}</td><td className="num">{compact(s.approvedAmount)}</td></tr>
              ))}</tbody>
            </table>
          )}
        </Card>
        <Card title="Top decline reasons">
          {!flow.data?.declineReasons.length ? <div className="empty">No declines in the period.</div> : (
            <table>
              <thead><tr><th>Reason</th><th className="num">Applications</th><th style={{ width: '35%' }} /></tr></thead>
              <tbody>{flow.data.declineReasons.map((r) => (
                <tr key={r.code}><td className="mono small">{r.code}</td><td className="num">{r.count}</td><td><CellBar value={r.count} max={flow.data!.declineReasons[0].count} /></td></tr>
              ))}</tbody>
            </table>
          )}
          <p className="small muted">An application can have several reasons.</p>
        </Card>
      </div>

      <div className="grid cols-2">
        <Card title="Live limits by segment"><BookTable rows={p.bySegment} keyLabel="Segment" render={(k) => k} /></Card>
        <Card title="Live limits by grade"><BookTable rows={p.byGrade} keyLabel="Grade" render={(k) => <Grade g={k} />} /></Card>
      </div>
      <div className="grid cols-2">
        <Card title="Live limits by branch"><BookTable rows={p.byBranch} keyLabel="Branch" render={(k) => k} /></Card>
        <Card title="Live limits by employer tier"><BookTable rows={p.byEmployerTier} keyLabel="Employer tier" /></Card>
      </div>
      <div className="grid cols-2">
        <Card title="How much of each limit is used">
          <table>
            <thead><tr><th>Drawn share of limit</th><th className="num">Limits</th><th style={{ width: '35%' }} /><th className="num">Approved</th></tr></thead>
            <tbody>{p.utilisation.map((u) => (
              <tr key={u.key}><td>{u.key}</td><td className="num">{u.count}</td><td><CellBar value={u.count} max={utilMax} /></td><td className="num">{compact(u.approved)}</td></tr>
            ))}</tbody>
          </table>
          <p className="small muted">Drawn amounts come from the servicing system; the LOS does not record drawdowns itself.</p>
        </Card>
        <Card title="Largest employers (live limits)"><BookTable rows={p.topEmployers} keyLabel="Employer" render={(k) => k} /></Card>
      </div>

      <Card title="Periodic reviews in the period">
        <Alert>{reviews.error}</Alert>
        {!reviews.data ? <Loading /> : reviews.data.reviews === 0 ? <div className="empty">No reviews ran in the period.</div> : (
          <div className="grid cols-3">
            <div>
              <div className="small" style={{ lineHeight: 1.8 }}>
                <b>{num(reviews.data.reviews)}</b> reviews run<br />
                <b>{num(reviews.data.needingDecision)}</b> needed a person to decide<br />
                <b>{num(reviews.data.autoFrozen)}</b> limit(s) frozen automatically
              </div>
            </div>
            <div>
              <h3 style={{ marginTop: 0 }}>Recommended</h3>
              <table><tbody>{reviews.data.recommended.map((r) => <tr key={r.action}><td><Badge value={r.action} tone={r.action === 'FREEZE' || r.action === 'CANCEL' ? 'bad' : r.action === 'DECREASE' ? 'warn' : r.action === 'INCREASE' ? 'ok' : ''} /></td><td className="num">{r.count}</td></tr>)}</tbody></table>
              <h3>Approved and applied</h3>
              {reviews.data.applied.length === 0 ? <div className="small muted">None yet.</div> : (
                <table><tbody>{reviews.data.applied.map((r) => <tr key={r.action}><td>{nice(r.action)}</td><td className="num">{r.count}</td><td className="num small">{r.limitChange ? `${r.limitChange > 0 ? '+' : '−'}${compact(Math.abs(r.limitChange))}` : ''}</td></tr>)}</tbody></table>
              )}
            </div>
            <div>
              <h3 style={{ marginTop: 0 }}>Review rules that failed</h3>
              {reviews.data.rulesTriggered.length === 0 ? <div className="small muted">None.</div> : (
                <table><tbody>{reviews.data.rulesTriggered.map((r) => <tr key={r.code}><td className="mono small">{r.code}</td><td className="num">{r.count}</td></tr>)}</tbody></table>
              )}
            </div>
          </div>
        )}
      </Card>

      {canExport && <Downloads branch={p.branch} />}
    </>
  );
}

function Downloads({ branch }: { branch: string | null }) {
  const today = todayMmt();
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const get = async (what: string, url: string, name: string) => {
    setError(null);
    setBusy(what);
    try {
      await downloadFile(url, name);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card title="Downloads (CSV)">
      <Alert>{error}</Alert>
      <p className="small muted">Files contain customer names and NRC numbers{branch ? ` (branch ${branch} only)` : ''}. Every download is recorded in the audit log. Keep them inside the bank.</p>
      <div className="actions" style={{ marginBottom: 12 }}>
        <button onClick={() => get('limits', '/reports/export/limits.csv', `credit-limits-${today}.csv`)} disabled={!!busy}>
          {busy === 'limits' ? 'Preparing…' : 'All credit limits'}
        </button>
        <span className="small muted">Every limit with its status, use, grade, employer and review dates.</span>
      </div>
      <div className="actions">
        <label className="field inline">From <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field inline">To <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        <button onClick={() => get('apps', `/reports/export/applications.csv?from=${from}&to=${to}`, `applications-${from}-to-${to}.csv`)} disabled={!!busy || !from || !to}>
          {busy === 'apps' ? 'Preparing…' : 'Applications created in this period'}
        </button>
      </div>
    </Card>
  );
}
