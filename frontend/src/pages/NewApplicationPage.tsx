import { FormEvent, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, errorText } from '../lib/api';
import { Alert, Card } from '../components/ui';
import { ApplicantForm, ApplicantFormValue, emptyApplicant, toPayload } from '../components/ApplicantForm';
import type { Application, PreAssessment } from '../lib/types';
import { mmk } from '../lib/format';
import { useT } from '../lib/i18n';

/** The form prefilled from a pre-assessment, asking for the top of its indicative range. */
function fromPreAssessment(pre: PreAssessment): ApplicantFormValue {
  const empty = emptyApplicant();
  return {
    ...empty,
    applicant: { ...empty.applicant, ...pre.applicant, employment: { ...empty.applicant.employment, ...pre.applicant.employment } },
    requestedLimit: pre.indicativeRange?.max ?? 0,
    tenorMonths: pre.tenorMonths,
  };
}

export function NewApplicationPage() {
  const nav = useNavigate();
  const t = useT();
  // Set when the officer arrives from a pre-assessment result.
  const pre = (useLocation().state as { preAssessment?: PreAssessment } | null)?.preAssessment;
  const [value, setValue] = useState(() => (pre ? fromPreAssessment(pre) : emptyApplicant()));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const app = await api.post<Application>('/applications', { ...toPayload(value), preAssessmentId: pre?._id });
      nav(`/applications/${app._id}`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('New application')}</h1>
          <div className="muted">{t('Enter the mobile number: details of an AYA Pay customer fill in automatically.')}</div>
        </div>
      </div>
      <form onSubmit={submit}>
        <Card>
          <Alert>{error}</Alert>
          {pre && (
            <Alert tone="info">
              {t('Prefilled from pre-assessment {number} (indicative amount up to {amount}). Complete the remaining details.', {
                number: pre.number, amount: mmk(pre.indicativeRange?.max),
              })}
            </Alert>
          )}
          <ApplicantForm value={value} onChange={setValue} nrcLocked={!!pre} />
          <div className="actions" style={{ marginTop: 18 }}>
            <button className="primary" disabled={busy}>{busy ? t('Saving…') : t('Create draft')}</button>
            <span className="muted small">{t('Next: add guarantor(s) and upload documents, then submit.')}</span>
          </div>
        </Card>
      </form>
    </>
  );
}
