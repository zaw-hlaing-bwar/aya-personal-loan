import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, mmk } from '../lib/format';
import { useLang, useT } from '../lib/i18n';
import { useAsync } from '../lib/useAsync';
import type { PreAssessment } from '../lib/types';
import { Alert, Card, Loading } from '../components/ui';
import { NrcHint, NrcInput } from '../components/NrcField';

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

/** What the eligibility rules need before documents and guarantors: the customer's own answers. */
const emptyForm = () => ({
  fullName: '', nrc: '', dateOfBirth: '', phone: '', mobileRegisteredOwnName: false, residenceYears: 0,
  employmentType: 'SALARIED', joinDate: '', previousJobStart: '', previousJobEnd: '', contractEndDate: '',
  payrollAccountNo: '', declaredMonthlyIncome: 0, declaredMonthlyObligations: 0, tenorMonths: 24,
});
type FormValue = ReturnType<typeof emptyForm>;

const isSalaried = (v: FormValue) => v.employmentType === 'SALARIED' || v.employmentType === 'GOVERNMENT';
const isContract = (v: FormValue) => v.employmentType === 'PART_TIME' || v.employmentType === 'PAID_VOLUNTEER';
/** Salaried staff under two years in the job also give their previous job's dates. */
function needsPreviousJob(v: FormValue) {
  if (!isSalaried(v) || !v.joinDate) return false;
  const twoYearsAgo = new Date();
  twoYearsAgo.setFullYear(twoYearsAgo.getFullYear() - 2);
  return new Date(v.joinDate) > twoYearsAgo;
}

const toRequest = (v: FormValue, consent: boolean) => ({
  consent,
  tenorMonths: v.tenorMonths,
  applicant: {
    fullName: v.fullName, nrc: v.nrc, dateOfBirth: v.dateOfBirth, phone: v.phone, residenceYears: v.residenceYears,
    payrollAccountNo: v.payrollAccountNo, mobileRegisteredOwnName: v.mobileRegisteredOwnName,
    employment: {
      employmentType: v.employmentType,
      joinDate: v.joinDate || null,
      previousJobStart: (needsPreviousJob(v) && v.previousJobStart) || null,
      previousJobEnd: (needsPreviousJob(v) && v.previousJobEnd) || null,
      contractEndDate: (isContract(v) && v.contractEndDate) || null,
    },
    declaredMonthlyIncome: v.declaredMonthlyIncome, declaredMonthlyObligations: v.declaredMonthlyObligations,
  },
});

function PreAssessmentForm({ value, onChange }: { value: FormValue; onChange: (v: FormValue) => void }) {
  const t = useT();
  const set = (patch: Partial<FormValue>) => onChange({ ...value, ...patch });
  const num = (s: string) => (s === '' ? 0 : Number(s));
  return (
    <>
      <h3>{t('Customer')}</h3>
      <div className="form-grid">
        <label className="field">
          {t('NRC')}
          <NrcInput value={value.nrc} onChange={(nrc) => set({ nrc })} />
          <NrcHint value={value.nrc} />
        </label>
        <label className="field span-2">
          {t('Full name')}
          <input required value={value.fullName} onChange={(e) => set({ fullName: e.target.value })} />
        </label>
        <label className="field">
          {t('Date of birth')}
          <input required type="date" value={value.dateOfBirth} onChange={(e) => set({ dateOfBirth: e.target.value })} />
        </label>
        <label className="field">
          {t('Mobile phone')}
          <input required value={value.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="09xxxxxxxxx" />
        </label>
        <label className="field">
          {t('Years at address')}
          <input type="number" min={0} value={value.residenceYears} onChange={(e) => set({ residenceYears: num(e.target.value) })} />
        </label>
        <label className="actions span-3" style={{ flexWrap: 'nowrap' }}>
          <input type="checkbox" checked={value.mobileRegisteredOwnName} onChange={(e) => set({ mobileRegisteredOwnName: e.target.checked })} />
          <span>{t('The mobile number is registered in the customer’s own name')}</span>
        </label>
      </div>

      <h3>{t('Employment and income')}</h3>
      <div className="form-grid">
        <label className="field">
          {t('Employment type')}
          <select value={value.employmentType} onChange={(e) => set({ employmentType: e.target.value })}>
            <option value="SALARIED">{t('Salaried')}</option>
            <option value="GOVERNMENT">{t('Government')}</option>
            <option value="SELF_EMPLOYED">{t('Self-employed')}</option>
            <option value="PART_TIME">{t('Part-time')}</option>
            <option value="PAID_VOLUNTEER">{t('Paid volunteer')}</option>
          </select>
        </label>
        <label className="field">
          {t('Date joined current job')}
          <input type="date" value={value.joinDate} onChange={(e) => set({ joinDate: e.target.value })} />
        </label>
        {isContract(value) ? (
          <label className="field">
            {t('Contract end date')}
            <input type="date" value={value.contractEndDate} onChange={(e) => set({ contractEndDate: e.target.value })} />
          </label>
        ) : (
          <span />
        )}
        {needsPreviousJob(value) && (
          <>
            <label className="field">
              {t('Previous job: start date')}
              <input type="date" value={value.previousJobStart} onChange={(e) => set({ previousJobStart: e.target.value })} />
            </label>
            <label className="field">
              {t('Previous job: end date')}
              <input type="date" value={value.previousJobEnd} onChange={(e) => set({ previousJobEnd: e.target.value })} />
            </label>
            <span />
          </>
        )}
        <label className="field">
          {t('Payroll account number (11 digits)')}
          <input
            inputMode="numeric" className="mono" value={value.payrollAccountNo}
            onChange={(e) => set({ payrollAccountNo: e.target.value.replace(/\D/g, '').slice(0, 20) })}
          />
        </label>
        <label className="field">
          {t('Declared monthly income (MMK)')}
          <input type="number" min={0} value={value.declaredMonthlyIncome} onChange={(e) => set({ declaredMonthlyIncome: num(e.target.value) })} />
        </label>
        <label className="field">
          {t('Monthly payments to other lenders (MMK)')}
          <input type="number" min={0} value={value.declaredMonthlyObligations} onChange={(e) => set({ declaredMonthlyObligations: num(e.target.value) })} />
        </label>
        <label className="field">
          {t('Loan tenor (months)')}
          <input type="number" min={1} max={120} value={value.tenorMonths} onChange={(e) => set({ tenorMonths: num(e.target.value) })} />
        </label>
      </div>
    </>
  );
}

export function PreAssessmentPage() {
  const t = useT();
  const { lang } = useLang();
  const nav = useNavigate();
  const { hasRole } = useAuth();
  const isOfficer = hasRole('BRANCH_OFFICER');
  const recent = useAsync(() => api.get<PreAssessment[]>('/pre-assessments'), []);
  const [value, setValue] = useState(emptyForm);
  const [consent, setConsent] = useState(false);
  const [result, setResult] = useState<PreAssessment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setResult(await api.post<PreAssessment>('/pre-assessments', toRequest(value, consent)));
      void recent.reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const startOver = () => {
    setResult(null);
    setValue(emptyForm());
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
            <PreAssessmentForm value={value} onChange={setValue} />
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
              <ul>
                {result.reasons.map((r) => (
                  <li key={r.code}><span className="mono muted">{r.code}</span> {(lang === 'my' && r.messageMy) || r.message}</li>
                ))}
              </ul>
            </>
          )}
          {result.deferredChecks.length > 0 && (
            <>
              <h3>{t('Still to be checked at the formal application')}</h3>
              <ul className="muted">{result.deferredChecks.map((c) => <li key={c}>{c}</li>)}</ul>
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
