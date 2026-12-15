import { useState } from 'react';
import { api, errorText } from '../../lib/api';
import { dateTime, fact, label, mmk } from '../../lib/format';
import type { Application, Assessment } from '../../lib/types';
import { Alert, Badge, Card, Grade, KV } from '../ui';

export function AssessmentTab({ app }: { app: Application }) {
  const [preview, setPreview] = useState<Assessment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const a = preview ?? app.assessment;
  const canPreview = ['DRAFT', 'RETURNED'].includes(app.status);

  const runPreview = async () => {
    setBusy(true);
    setError(null);
    try {
      setPreview(await api.post<Assessment>(`/applications/${app._id}/assessment/preview`));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Alert>{error}</Alert>
      {canPreview && (
        <Alert tone="info">
          <div className="actions" style={{ justifyContent: 'space-between' }}>
            <span>Run a trial assessment with the current data. Nothing is saved and nothing is submitted.</span>
            <button onClick={runPreview} disabled={busy}>{busy ? 'Running…' : 'Run trial assessment'}</button>
          </div>
        </Alert>
      )}
      {!a ? (
        <Card><div className="empty">Not assessed yet. The assessment runs when the application is submitted.</div></Card>
      ) : (
        <AssessmentView a={a} isPreview={!!preview} route={preview ? undefined : app.approval} />
      )}
      {!preview && app.assessmentHistory.length > 0 && (
        <p className="small muted">{app.assessmentHistory.length} earlier assessment(s) kept in history (before resubmission).</p>
      )}
    </>
  );
}

/** `route`: the approval route chosen when the application was submitted (a trial assessment has none yet). */
function AssessmentView({ a, isPreview, route }: { a: Assessment; isPreview: boolean; route?: Application['approval'] }) {
  const maxConstraint = Math.max(...a.limit.constraints.map((c) => c.amount ?? 0), 1);
  const scoreMax = 1000;
  return (
    <>
      <Card
        title={isPreview ? 'Trial assessment (not saved)' : 'Assessment'}
        actions={<span className="small muted">{dateTime(a.runAt)} · config v{a.configVersion} · scorecard {a.scorecardVersion}</span>}
      >
        <div className="grid cols-4">
          <div className="stat"><div className="k">Segment</div><div className="v">{a.segment}</div></div>
          <div className="stat"><div className="k">Score</div><div className="v">{a.score.total} <Grade g={a.score.grade} /></div></div>
          <div className="stat"><div className="k">Recommendation</div><div className="v"><Badge value={a.recommendation} /></div>
            {a.autoDecline && <div className="small" style={{ color: 'var(--bad)' }}>Automatic decline</div>}</div>
          <div className="stat"><div className="k">Calculated limit</div><div className="v" style={{ fontSize: 20 }}>{mmk(a.limit.finalLimit)}</div>
            <div className="small muted">binding: {label(a.limit.bindingConstraint)}</div></div>
        </div>
        {a.reasons.length > 0 && (
          <>
            <h3>Reasons</h3>
            <ul>{a.reasons.map((r) => <li key={r.code}><span className="mono">{r.code}</span> — {r.message}</li>)}</ul>
          </>
        )}
        {route && (
          <p className="small muted">
            Approval route: <b>{route.tierName}</b> — {route.steps.map((s) => s.name).join(' → ')}
          </p>
        )}
      </Card>

      <div className="grid cols-2">
        <Card title="Income">
          <KV rows={[
            ['Declared', mmk(a.income.declared)],
            [a.segment === 'PAYROLL' ? 'Payroll salary (6m avg)' : 'Account inflow (6m avg)', mmk(a.income.observed)],
            ['Confirmed from documents', mmk(a.income.documented)],
            ['Base income used', <>{mmk(a.income.base)} <span className="small muted">({a.income.baseSource})</span></>],
            ['Haircut', `${a.income.haircutPct}%`],
            ['Assessed income', <b>{mmk(a.income.assessed)}</b>],
          ]} />
        </Card>
        <Card title="Affordability">
          <KV rows={[
            ['Known monthly obligations', mmk(a.limit.monthlyObligations)],
            ['With safety buffer', <>{mmk(a.limit.bufferedObligations)} <span className="small muted">(other lenders not visible)</span></>],
            ['Instalment ceiling', `${a.limit.maxInstalmentPct}% of assessed income`],
            ['Room for new instalment', mmk(a.limit.maxInstalment)],
            ['Instalment if fully drawn', `${mmk(a.limit.instalmentAtFullDraw)} over ${a.limit.tenorMonths} months at ${a.pricing.annualRatePct}%`],
            ['All instalments to income if fully drawn', a.limit.instalmentsToIncomePct === null ? '—' : `${a.limit.instalmentsToIncomePct}%`],
          ]} />
        </Card>
      </div>

      <Card title="Limit calculation: the lowest constraint wins">
        <table>
          <tbody>
            {a.limit.constraints.map((c) => (
              <tr key={c.code} style={c.code === a.limit.bindingConstraint ? { fontWeight: 600 } : undefined}>
                <td style={{ width: '40%' }}>{c.label}{c.code === a.limit.bindingConstraint && <Badge value="BINDING" tone="info" />}</td>
                <td><div className="bar"><span style={{ width: `${((c.amount ?? 0) / maxConstraint) * 100}%`, background: c.code === a.limit.bindingConstraint ? 'var(--warn)' : undefined }} /></div></td>
                <td className="num" style={{ width: 180 }}>{mmk(c.amount)}</td>
              </tr>
            ))}
            <tr>
              <td colSpan={2}><b>Final limit</b> <span className="small muted">(rounded down; zero if below product minimum)</span></td>
              <td className="num"><b>{mmk(a.limit.finalLimit)}</b></td>
            </tr>
          </tbody>
        </table>
      </Card>

      <Card title="Policy rules">
        {a.ruleResults.some((r) => r.manual) && (
          <Alert tone="warn">
            Not checked by the system, staff to confirm before approval: {a.ruleResults.filter((r) => r.manual).map((r) => r.description).join('; ')}. AYA Pay holds no loan records.
          </Alert>
        )}
        <table>
          <thead><tr><th>Rule</th><th>Type</th><th>Check</th><th>Actual</th><th>Result</th></tr></thead>
          <tbody>
            {a.ruleResults.map((r) => (
              <tr key={r.code} style={!r.applicable && !r.manual ? { opacity: 0.5 } : undefined}>
                <td>{r.description}<div className="small muted mono">{r.code}</div></td>
                <td><Badge value={r.severity} tone={r.severity === 'KNOCKOUT' ? 'bad' : 'warn'} /></td>
                <td className="mono small">{r.fact} {r.operator} {fact(r.expected)}</td>
                <td className="mono small">{fact(r.actual)}</td>
                <td>{r.manual ? <span className="badge warn">Staff to confirm</span> : !r.applicable ? <span className="muted small">n/a</span> : r.passed ? <span className="pass">Pass</span> : <span className="fail">Fail</span>}
                  {r.note && (r.applicable || r.manual) && <div className="small muted">{r.note}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <div className="grid cols-2">
        <Card title={`Scorecard (${a.score.total} points)`}>
          <table>
            <tbody>
              {a.score.breakdown.map((l) => (
                <tr key={l.code}>
                  <td>{l.label}<div className="small muted">{fact(l.value)} → {l.bin}</div></td>
                  <td style={{ width: 120 }}><div className="bar"><span style={{ width: `${(l.points / 150) * 100}%` }} /></div></td>
                  <td className="num" style={{ width: 50 }}>{l.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted">Score out of about {scoreMax}. Expert scorecard; it will be recalibrated once repayment data builds up.</p>
        </Card>
        <div>
          <Card title="Screening">
            <KV rows={[
              ['Negative list', a.screening.negativeListHit
                ? <span className="fail">Match: {a.screening.negativeListMatches.map((m) => `${m.category} – ${m.reason}`).join('; ')}</span>
                : <span className="pass">No match</span>],
              ['Sanctions / watchlist', a.screening.sanctionsHit
                ? <span className="fail">Match: {a.screening.sanctionsMatches.map((m) => m.list).join(', ')}</span>
                : <span className="pass">No match</span>],
              ['Employer', a.employer ? `${a.employer.name} (${a.employer.tier.toLowerCase()})` : 'Not in employer master'],
              ...(a.employer?.exposureCap ? [['Employer exposure', `${mmk(a.employer.currentExposure)} of ${mmk(a.employer.exposureCap)}`] as [string, string]] : []),
            ]} />
          </Card>
          <Card title="Guarantor checks">
            {a.guarantors.map((g) => (
              <div key={g.guarantorId} style={{ marginBottom: 8 }}>
                <b>{g.fullName}</b> <span className="mono small">{g.nrc}</span>{' '}
                {g.eligible ? <Badge value="ELIGIBLE" tone="ok" /> : <Badge value="NOT_ELIGIBLE" tone="bad" />}
                <div className="small muted">Age {g.age} · income {mmk(g.monthlyIncome)} · guaranteeing {g.activeGuarantees} other</div>
                {g.reasons.length > 0 && <div className="small fail">{g.reasons.join('; ')}</div>}
              </div>
            ))}
          </Card>
        </div>
      </div>

      <Card title="Core banking behaviour (internal data used instead of a credit bureau)">
        {!a.cbs.isExistingCustomer ? (
          <p className="muted">Not an existing customer: no internal history available.</p>
        ) : (
          <div className="grid cols-3">
            {Object.entries(a.cbs).filter(([k]) => k !== 'isExistingCustomer').map(([k, v]) => (
              <div key={k}><div className="small muted">{label(k.replace(/([A-Z])/g, '_$1'))}</div><div>{typeof v === 'number' && k.match(/Inflow|Salary|Balance|Outstanding|Obligations/) ? mmk(v) : fact(v)}</div></div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
