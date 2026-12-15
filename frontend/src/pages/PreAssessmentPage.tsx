import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, mmk } from '../lib/format';
import { useT } from '../lib/i18n';
import { useAsync } from '../lib/useAsync';
import type { PreAssessment } from '../lib/types';
import { Alert, Card, Loading } from '../components/ui';
import { ApplicantForm, emptyApplicant, toPayload } from '../components/ApplicantForm';

const OUTCOME: Record<PreAssessment['outcome'], { text: string; tone: string }> = {
  ELIGIBLE: { text: 'Eligible to proceed', tone: 'ok' },
  REFER: { text: 'Refer for review', tone: 'warn' },
  NOT_ELIGIBLE: { text: 'Not eligible at this stage', tone: 'bad' },
};

function Outcome({ value }: { value: PreAssessment['outcome'] }) {
  const t = useT();
  return <span className={`badge ${OUTCOME[value].tone}`}>{t(OUTCOME[value].text)}</span>;
}

const range = (p: PreAssessment) => (p.indicativeRange ? `${mmk(p.indicativeRange.min)} – ${mmk(p.indicativeRange.max)}` : '—');
const canApply = (p: PreAssessment) => p.outcome !== 'NOT_ELIGIBLE' && !p.applicationId;

export function PreAssessmentPage() {
  const t = useT();
  const nav = useNavigate();
  const { hasRole } = useAuth();
  const isOfficer = hasRole('BRANCH_OFFICER');
  const recent = useAsync(() => api.get<PreAssessment[]>('/pre-assessments'), []);
  const [value, setValue] = useState(emptyApplicant);
  const [consent, setConsent] = useState(false);
  const [result, setResult] = useState<PreAssessment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setResult(await api.post<PreAssessment>('/pre-assessments', { consent, applicant: toPayload(value).applicant }));
      void recent.reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const startOver = () => {
    setResult(null);
    setValue(emptyApplicant());
    setConsent(false);
  };

  const startApplication = (p: PreAssessment) => nav('/applications/new', { state: { preAssessment: p } });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('Pre-assessment')}</h1>
          <div className="muted">{t('A quick, indicative check before a formal application. Nothing is sent for approval.')}</div>
        </div>
      </div>

      {isOfficer && !result && (
        <form onSubmit={run}>
          <Card>
            <Alert>{error}</Alert>
            <ApplicantForm value={value} onChange={setValue} essentialOnly />
            <label className="actions" style={{ marginTop: 18, flexWrap: 'nowrap', alignItems: 'flex-start' }}>
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>{t('The customer agrees that the bank may check their account and loan records at the bank for this pre-assessment.')}</span>
            </label>
            <div className="actions" style={{ marginTop: 14 }}>
              <button className="primary" disabled={busy || !consent}>{busy ? t('Checking…') : t('Run pre-assessment')}</button>
            </div>
          </Card>
        </form>
      )}

      {result && (
        <Card
          title={<>{result.applicant.fullName} <span className="muted small mono">{result.applicant.nrc} · {result.number}</span></>}
          actions={<Outcome value={result.outcome} />}
        >
          {result.indicativeRange && (
            <div className="stat" style={{ marginBottom: 14 }}>
              <div className="k">{t('Indicative amount')}</div>
              <div className="v">{range(result)}</div>
              {result.limitedBy && <div className="muted small">{t('Upper end limited by: {what}', { what: result.limitedBy })}</div>}
            </div>
          )}
          {result.reasons.length > 0 && (
            <>
              <h3>{t('Key reasons')}</h3>
              <ul>{result.reasons.map((r) => <li key={r.code}>{r.message}</li>)}</ul>
            </>
          )}
          {result.assumptions.length > 0 && (
            <>
              <h3>{t('Based on')}</h3>
              <ul className="muted">{result.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
            </>
          )}
          <Alert tone="warn">
            {t('Indicative only: this is not a credit offer, commitment or final approval. Full KYC, document verification and credit approval still apply.')}
          </Alert>
          <div className="actions">
            {canApply(result) && (
              <button className="primary" onClick={() => startApplication(result)}>{t('Start formal application')}</button>
            )}
            <button onClick={startOver}>{t('New pre-assessment')}</button>
          </div>
        </Card>
      )}

      <Card title={t('Recent pre-assessments')}>
        <Alert>{recent.error}</Alert>
        {recent.loading && !recent.data ? (
          <Loading />
        ) : !recent.data?.length ? (
          <div className="empty">{t('No pre-assessments yet.')}</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>{t('Number')}</th><th>{t('Customer')}</th><th>{t('Result')}</th>
                <th className="num">{t('Indicative amount')}</th><th>{t('Run by')}</th><th>{t('Formal application')}</th>
              </tr>
            </thead>
            <tbody>
              {recent.data.map((p) => (
                <tr key={p._id}>
                  <td className="mono">{p.number}<div className="small muted">{dateTime(p.createdAt)}</div></td>
                  <td>{p.applicant.fullName}<div className="small muted mono">{p.applicant.nrc}</div></td>
                  <td><Outcome value={p.outcome} /></td>
                  <td className="num">{range(p)}</td>
                  <td className="small">{p.createdBy.name}</td>
                  <td>
                    {p.applicationId ? (
                      <Link to={`/applications/${p.applicationId}`}>{t('View application')}</Link>
                    ) : isOfficer && canApply(p) ? (
                      <button className="small" onClick={() => startApplication(p)}>{t('Start')}</button>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
