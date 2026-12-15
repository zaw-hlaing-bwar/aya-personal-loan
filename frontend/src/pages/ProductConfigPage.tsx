import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, label, mmk } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Card, KV, Loading } from '../components/ui';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Params = any;

export function ProductConfigPage() {
  const { hasRole } = useAuth();
  const active = useAsync(() => api.get<{ version: number; params: Params }>('/config/product/active'), []);
  const versions = useAsync(
    () => api.get<{ version: number; status: string; maker: { name: string }; checker: { name: string }; createdAt: string }[]>('/config/product/versions'),
    [],
  );
  const [editing, setEditing] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (active.loading) return <Loading />;
  if (!active.data) return <Alert>{active.error}</Alert>;
  const p = active.data.params;

  const propose = async () => {
    setError(null);
    let payload: unknown;
    try {
      payload = JSON.parse(editing!);
    } catch (e) {
      setError(`Not valid JSON: ${(e as Error).message}`);
      return;
    }
    try {
      const cr = await api.post<{ requestNumber: string }>('/change-requests', { entityType: 'PRODUCT_CONFIG', action: 'UPDATE', payload, comment });
      setDone(`Change request ${cr.requestNumber} created. It takes effect after another user approves it.`);
      setEditing(null);
      setComment('');
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Product and credit policy</h1>
          <div className="muted">Active version v{active.data.version}. Every change needs a maker and a different checker.</div>
        </div>
        {hasRole('RISK_ADMIN') && !editing && (
          <button className="primary" onClick={() => { setEditing(JSON.stringify(p, null, 2)); setDone(null); }}>Propose a change</button>
        )}
      </div>
      <Alert tone="ok">{done && <>{done} <Link to="/config/change-requests">View change requests →</Link></>}</Alert>

      {editing !== null && (
        <Card title="Propose a change (full configuration as JSON)">
          <Alert>{error}</Alert>
          <p className="small muted">Edit the values and submit. The server checks the whole configuration (for example, tier ordering, at least one guarantor, grade cutoffs) before accepting the request.</p>
          <textarea className="code" value={editing} onChange={(e) => setEditing(e.target.value)} spellCheck={false} />
          <label className="field" style={{ marginTop: 10 }}>
            Reason for change
            <input value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
          <div className="actions" style={{ marginTop: 12 }}>
            <button className="primary" onClick={propose}>Submit for approval</button>
            <button onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </Card>
      )}

      <div className="grid cols-2">
        <Card title="Limits">
          <KV rows={[
            ['Minimum / maximum', `${mmk(p.limits.minLimit)} / ${mmk(p.limits.maxLimit)}`],
            ['Rounding', mmk(p.limits.roundingUnit)],
            ...Object.entries(p.limits.segmentCaps).map(([k, v]) => [`${k} cap`, mmk(v as number)] as [string, string]),
            ['Income multiple by grade', Object.entries(p.incomeMultipleByGrade).map(([g, v]) => `${g}: ${v}×`).join(' · ')],
          ]} />
        </Card>
        <Card title="Affordability and pricing">
          <KV rows={[
            ['DBR cap by grade', Object.entries(p.affordability.dbrCapPctByGrade).map(([g, v]) => `${g}: ${v}%`).join(' · ')],
            ['Income haircut', Object.entries(p.affordability.incomeHaircutPctBySegment).map(([g, v]) => `${g}: ${v}%`).join(' · ')],
            ['Obligation buffer', `${p.affordability.obligationBufferPct}% (other lenders not visible)`],
            ['Assumed tenor', `${p.affordability.assumedTenorMonths} months`],
            ['Rate by grade', Object.entries(p.pricing.annualRatePctByGrade).map(([g, v]) => `${g}: ${v}%`).join(' · ')],
            ['Rate ceiling / fee', `${p.pricing.maxAnnualRatePct}% / ${p.pricing.processingFeePct}%`],
            ['Offer expiry / limit validity', `${p.offer.offerExpiryDays} days / ${p.offer.limitValidityMonths} months`],
          ]} />
        </Card>
        <Card title="Guarantor policy">
          <KV rows={[
            ['Guarantors required', `${p.guarantor.minCount} to ${p.guarantor.maxCount}`],
            ['Age', `${p.guarantor.minAge}–${p.guarantor.maxAge}`],
            ['Minimum income', mmk(p.guarantor.minMonthlyIncome)],
            ['Max live guarantees per person', p.guarantor.maxActiveGuarantees],
          ]} />
        </Card>
        <Card title="Decision">
          <KV rows={[
            ['Auto-decline on knock-out', p.decision.autoDeclineOnKnockout ? 'Yes' : 'No'],
            ['Auto-decline grades', p.decision.autoDeclineGrades.join(', ') || 'None'],
            ['Recommendation by grade', Object.entries(p.decision.recommendationByGrade).map(([g, v]) => `${g}: ${String(v).toLowerCase()}`).join(' · ')],
            ['Grade cutoffs', p.scorecard.gradeCutoffs.map((c: { grade: string; minScore: number }) => `${c.grade} ≥ ${c.minScore < 0 ? '0' : c.minScore}`).join(' · ')],
          ]} />
        </Card>
      </div>

      <div className="grid cols-2">
        <Card title="Periodic review">
          <KV rows={[
            ['Enabled', p.review.enabled ? 'Yes' : 'No'],
            ['Frequency', `Every ${p.review.frequencyDays} days`],
            ['Auto-freeze on FREEZE rules', p.review.autoFreeze ? 'Yes' : 'No'],
            ['Decrease when capacity falls by', `more than ${p.review.decreaseTolerancePct}%`],
            ['Increase when capacity rises by', `at least ${p.review.increaseThresholdPct}% (max +${p.review.maxIncreasePct}% at a time)`],
            ['Increase eligibility', `grades ${p.review.increaseEligibleGrades.join(', ')}, after ${p.review.minMonthsBeforeIncrease} months`],
          ]} />
        </Card>
        <Card title="Renewal">
          <KV rows={[
            ['Renewal window', `${p.renewal.windowDays} days before expiry`],
            ['Copy documents', p.renewal.copyDocuments ? 'Yes (verified again)' : 'No'],
            ['Approval', 'Same assessment and approval chain as a new application'],
          ]} />
        </Card>
      </div>

      <Card title={`Review rules (${p.review.rules.length})`}>
        <table>
          <thead><tr><th>Code</th><th>Description</th><th>Check</th><th>Type</th><th>Segments</th><th>Enabled</th></tr></thead>
          <tbody>
            {p.review.rules.map((r: { code: string; description: string; fact: string; operator: string; value: unknown; severity: string; segments?: string[]; enabled: boolean }) => (
              <tr key={r.code}>
                <td className="mono small">{r.code}</td>
                <td>{r.description}</td>
                <td className="mono small">{r.fact} {r.operator} {JSON.stringify(r.value)}</td>
                <td><Badge value={r.severity} tone={r.severity === 'FREEZE' ? 'bad' : 'warn'} /></td>
                <td className="small">{r.segments?.join(', ') || 'All'}</td>
                <td>{r.enabled ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small muted">FREEZE rules freeze the limit at once (when auto-freeze is on); REVIEW rules send the review to a credit analyst. Segments refer to the segment at approval.</p>
      </Card>

      <Card title="Approval chain (step by step, by limit amount)">
        <table>
          <thead><tr><th>Tier</th><th>Up to</th><th>Steps (in order)</th></tr></thead>
          <tbody>
            {p.approval.tiers.map((t: { name: string; maxAmount: number | null; steps: { name: string; role: string }[] }) => (
              <tr key={t.name}>
                <td>{t.name}</td>
                <td>{t.maxAmount === null ? 'No limit' : mmk(t.maxAmount)}</td>
                <td>{t.steps.map((s, i) => <span key={i}>{i > 0 && ' → '}{s.name} <span className="small muted">({label(s.role)})</span></span>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small muted">The maker can never approve, and one person can act on only one step of an application. Approvers may lower the limit but never raise it{p.approval.approverCanReduceLimit ? '' : ' (currently disabled)'}.</p>
      </Card>

      <Card title={`Policy rules (${p.rules.length})`}>
        <table>
          <thead><tr><th>Code</th><th>Description</th><th>Check</th><th>Type</th><th>Segments</th><th>Enabled</th></tr></thead>
          <tbody>
            {p.rules.map((r: { code: string; description: string; fact: string; operator: string; value: unknown; severity: string; segments?: string[]; enabled: boolean }) => (
              <tr key={r.code}>
                <td className="mono small">{r.code}</td>
                <td>{r.description}</td>
                <td className="mono small">{r.fact} {r.operator} {JSON.stringify(r.value)}</td>
                <td><Badge value={r.severity} tone={r.severity === 'KNOCKOUT' ? 'bad' : 'warn'} /></td>
                <td className="small">{r.segments?.join(', ') || 'All'}</td>
                <td>{r.enabled ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card title="Version history">
        <table>
          <thead><tr><th>Version</th><th>Status</th><th>Maker</th><th>Checker</th><th>Effective</th></tr></thead>
          <tbody>
            {versions.data?.map((v) => (
              <tr key={v.version}>
                <td>v{v.version}</td><td><Badge value={v.status} tone={v.status === 'ACTIVE' ? 'ok' : ''} /></td>
                <td>{v.maker?.name}</td><td>{v.checker?.name}</td><td>{dateTime(v.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
