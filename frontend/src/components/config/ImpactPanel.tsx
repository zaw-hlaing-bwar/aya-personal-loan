import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText } from '../../lib/api';
import { date, label as nice, mmk, num } from '../../lib/format';
import { Alert, Badge, Grade } from '../ui';

interface Outcome { recommendation: string; autoDecline: boolean; grade: string; score: number; limit: number; tier: string | null; failedRules: string[] }
interface Row {
  applicationId: string; applicationNumber: string; name: string; status: string; segment: string; assessedAt: string;
  before: Outcome; after: Outcome; changes: string[];
}
export interface Impact {
  baseVersion: number; days: number; population: number; skipped: number; changed: number;
  decisions: { from: string; to: string; count: number }[];
  approvable: { before: number; after: number };
  gradeChanged: number; limitUp: number; limitDown: number; tierChanged: number;
  totalLimit: { before: number; after: number };
  rows: Row[];
}

const signed = (n: number, f: (x: number) => string) => (n > 0 ? `+${f(n)}` : n < 0 ? `−${f(-n)}` : f(0));

/**
 * Replays recent applications through the active and the given settings and shows what would change.
 * `params` is the whole proposed configuration.
 */
export function ImpactPanel({ params, compact }: { params: unknown; compact?: boolean }) {
  const [days, setDays] = useState(180);
  const [data, setData] = useState<Impact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState<unknown>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setData(await api.post<Impact>('/config/product/impact', { params, days }));
      setStale(params);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const outdated = data && stale !== params;
  const limitDelta = data ? data.totalLimit.after - data.totalLimit.before : 0;

  return (
    <div>
      <p className="small muted">
        Replays applications assessed in the chosen period through the current settings and through these settings, using the customer data stored with
        each assessment. Only the settings differ, so every difference below comes from the change. Nothing is saved, and existing decisions and limits do not change.
      </p>
      <div className="actions" style={{ marginBottom: 12 }}>
        <label className="field inline">
          Applications assessed in the last
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
            <option value={30}>30 days</option><option value={90}>90 days</option><option value={180}>180 days</option><option value={365}>12 months</option><option value={730}>24 months</option>
          </select>
        </label>
        <button className="primary" type="button" onClick={run} disabled={busy}>{busy ? 'Running…' : data ? 'Run again' : 'Run impact preview'}</button>
        {outdated && <span className="small" style={{ color: 'var(--warn)' }}>The settings changed since this run.</span>}
      </div>
      <Alert>{error}</Alert>

      {data && (
        <>
          {data.population === 0 ? (
            <div className="empty">No applications were assessed in this period.</div>
          ) : (
            <>
              <div className={`grid ${compact ? 'cols-2' : 'cols-4'}`} style={{ marginBottom: 14 }}>
                <div className="stat"><div className="k">Applications replayed</div><div className="v">{num(data.population)}</div>
                  <div className="small muted">{data.changed} affected{data.skipped ? ` · ${data.skipped} could not be replayed` : ''}</div></div>
                <div className="stat"><div className="k">Not declined</div><div className="v">{num(data.approvable.after)}</div>
                  <div className="small muted">was {num(data.approvable.before)} ({signed(data.approvable.after - data.approvable.before, num)})</div></div>
                <div className="stat"><div className="k">Total recommended limits</div><div className="v" style={{ fontSize: 18 }}>{mmk(data.totalLimit.after)}</div>
                  <div className="small muted">{signed(limitDelta, mmk)}{data.totalLimit.before ? ` (${signed(Math.round((limitDelta / data.totalLimit.before) * 1000) / 10, (x) => `${x}%`)})` : ''}</div></div>
                <div className="stat"><div className="k">Other changes</div>
                  <div className="small" style={{ marginTop: 6 }}>
                    {data.limitUp} limit(s) up · {data.limitDown} down<br />{data.gradeChanged} grade change(s) · {data.tierChanged} approval tier change(s)
                  </div></div>
              </div>

              {data.decisions.some((d) => d.from !== d.to) && (
                <>
                  <h3>Recommendation changes</h3>
                  <table style={{ maxWidth: 420, marginBottom: 12 }}>
                    <thead><tr><th>From</th><th>To</th><th className="num">Applications</th></tr></thead>
                    <tbody>{data.decisions.filter((d) => d.from !== d.to).map((d) => (
                      <tr key={`${d.from}${d.to}`}><td><Badge value={d.from} /></td><td><Badge value={d.to} /></td><td className="num">{d.count}</td></tr>
                    ))}</tbody>
                  </table>
                </>
              )}

              {data.rows.length === 0 ? (
                <Alert tone="info">No application in this period would get a different result. The change may still matter for new customers who differ from recent ones.</Alert>
              ) : (
                <>
                  <h3>Affected applications{data.changed > data.rows.length ? ` (largest ${data.rows.length} of ${data.changed})` : ` (${data.changed})`}</h3>
                  <div style={{ overflowX: 'auto' }}>
                    <table>
                      <thead><tr><th>Application</th><th>Segment</th><th>Recommendation</th><th>Grade</th><th className="num">Limit</th><th>What changes</th></tr></thead>
                      <tbody>
                        {data.rows.map((r) => {
                          const newRules = r.after.failedRules.filter((c) => !r.before.failedRules.includes(c));
                          const clearedRules = r.before.failedRules.filter((c) => !r.after.failedRules.includes(c));
                          return (
                            <tr key={r.applicationId}>
                              <td>
                                <Link to={`/applications/${r.applicationId}`} className="mono">{r.applicationNumber}</Link>
                                <div className="small">{r.name}</div>
                                <div className="small muted">{nice(r.status)} · assessed {date(r.assessedAt)}</div>
                              </td>
                              <td className="small">{r.segment}</td>
                              <td>
                                {r.before.recommendation === r.after.recommendation ? <Badge value={r.after.recommendation} /> : <><Badge value={r.before.recommendation} /> → <Badge value={r.after.recommendation} /></>}
                              </td>
                              <td>{r.before.grade === r.after.grade ? <Grade g={r.after.grade} /> : <><Grade g={r.before.grade} /> → <Grade g={r.after.grade} /></>}</td>
                              <td className="num">
                                {r.before.limit === r.after.limit ? mmk(r.after.limit) : (
                                  <>
                                    <span className="muted">{mmk(r.before.limit)}</span><br />
                                    <b style={{ color: r.after.limit > r.before.limit ? 'var(--ok)' : 'var(--bad)' }}>{mmk(r.after.limit)}</b>
                                  </>
                                )}
                              </td>
                              <td className="small">
                                {newRules.length > 0 && <div>Now fails: <span className="mono">{newRules.join(', ')}</span></div>}
                                {clearedRules.length > 0 && <div>Now passes: <span className="mono">{clearedRules.join(', ')}</span></div>}
                                {r.changes.includes('TIER') && <div>Approval: {r.before.tier ?? 'none'} → {r.after.tier ?? 'none'}</div>}
                                {r.before.score !== r.after.score && <div className="muted">Score {num(r.before.score)} → {num(r.after.score)}</div>}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
