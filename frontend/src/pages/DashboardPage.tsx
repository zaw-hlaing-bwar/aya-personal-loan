import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { label, mmk, num } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Alert, Card, Grade, Loading } from '../components/ui';

interface Summary {
  applicationsByStatus: Record<string, number>;
  pendingApprovalsByRole: Record<string, number>;
  last30Days: {
    approved: number; declined: number; autoDeclined: number; approvalRatePct: number | null;
    avgTurnaroundHours: number | null; topDeclineReasons: { code: string; count: number }[];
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

export function DashboardPage() {
  const { user } = useAuth();
  const { data, error, loading } = useAsync(() => api.get<Summary>('/reports/summary'), []);
  const queue = useAsync(() => api.get<{ total: number }>('/applications?scope=queue&pageSize=1'), []);

  if (loading) return <Loading />;
  if (error || !data) return <Alert>{error}</Alert>;
  const s = data.applicationsByStatus;
  const myQueue = queue.data?.total ?? 0;
  const maxGrade = Math.max(1, ...data.activeLimitsByGrade.map((g) => g.total));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Welcome, {user?.fullName}</h1>
          <div className="muted">Pipeline overview{user?.branchCode ? ` · ${user.branchCode}` : ''}</div>
        </div>
        {myQueue > 0 && (
          <Link to="/queue" className="btn primary" style={{ background: 'var(--primary)', color: '#fff' }}>
            {myQueue} waiting for your approval →
          </Link>
        )}
      </div>

      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <Stat k="Drafts / returned" v={num((s.DRAFT ?? 0) + (s.RETURNED ?? 0))} />
        <Stat k="Pending approval" v={num(s.PENDING_APPROVAL ?? 0)} />
        <Stat k="Offers open" v={num(s.OFFERED ?? 0)} />
        <Stat k="Active limits" v={num(data.limits.ACTIVE?.count ?? 0)} sub={mmk(data.limits.ACTIVE?.total ?? 0)} />
      </div>

      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <Link to="/reviews" className="stat" style={{ color: 'inherit' }}>
          <div className="k">Reviews waiting for a proposal</div><div className="v">{num(data.lifecycle.reviewsPendingDecision)}</div>
        </Link>
        <Link to="/reviews" className="stat" style={{ color: 'inherit' }}>
          <div className="k">Review proposals to approve</div><div className="v">{num(data.lifecycle.reviewsAwaitingApproval)}</div>
        </Link>
        <Link to="/limits?filter=renewal" className="stat" style={{ color: 'inherit' }}>
          <div className="k">Limits due for renewal</div><div className="v">{num(data.lifecycle.renewalsDue)}</div>
        </Link>
        <Stat
          k="Auto-frozen by review (30 days)"
          v={num(data.lifecycle.autoFrozenLast30Days)}
          sub={Object.entries(data.lifecycle.reviewActionsLast30Days).map(([a, n]) => `${label(a)}: ${n}`).join(' · ') || undefined}
        />
      </div>

      <div className="grid cols-2">
        <Card title="Last 30 days">
          <div className="grid cols-3">
            <Stat k="Approved" v={num(data.last30Days.approved)} />
            <Stat k="Declined" v={num(data.last30Days.declined)} sub={`${data.last30Days.autoDeclined} automatic`} />
            <Stat k="Approval rate" v={data.last30Days.approvalRatePct === null ? '—' : `${data.last30Days.approvalRatePct}%`} />
          </div>
          <p className="muted small">
            Average turnaround (submission to decision):{' '}
            {data.last30Days.avgTurnaroundHours === null ? '—' : `${data.last30Days.avgTurnaroundHours} h`}
          </p>
          <h3>Top decline reasons</h3>
          {data.last30Days.topDeclineReasons.length === 0 ? (
            <p className="muted">None</p>
          ) : (
            <table>
              <tbody>
                {data.last30Days.topDeclineReasons.map((r) => (
                  <tr key={r.code}>
                    <td>{label(r.code)}</td>
                    <td className="num">{r.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card title="Pending approvals by step">
          {Object.keys(data.pendingApprovalsByRole).length === 0 ? (
            <p className="muted">Nothing waiting.</p>
          ) : (
            <table>
              <tbody>
                {Object.entries(data.pendingApprovalsByRole).map(([role, n]) => (
                  <tr key={role}>
                    <td>{label(role)}</td>
                    <td className="num">{n}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <h3>Active limits by grade</h3>
          {data.activeLimitsByGrade.length === 0 ? (
            <p className="muted">No active limits yet.</p>
          ) : (
            <table>
              <tbody>
                {data.activeLimitsByGrade.map((g) => (
                  <tr key={g.grade}>
                    <td style={{ width: 40 }}><Grade g={g.grade} /></td>
                    <td>
                      <div className="bar"><span style={{ width: `${(g.total / maxGrade) * 100}%` }} /></div>
                    </td>
                    <td className="num">{g.count}</td>
                    <td className="num">{mmk(g.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}

function Stat({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div className="stat">
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      {sub && <div className="small muted">{sub}</div>}
    </div>
  );
}
