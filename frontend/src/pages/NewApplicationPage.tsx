import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorText } from '../lib/api';
import { Alert, Card } from '../components/ui';
import { ApplicantForm, emptyApplicant, toPayload } from '../components/ApplicantForm';
import type { Application } from '../lib/types';

export function NewApplicationPage() {
  const nav = useNavigate();
  const [value, setValue] = useState(emptyApplicant);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const app = await api.post<Application>('/applications', toPayload(value));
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
          <h1>New application</h1>
          <div className="muted">Start with the NRC and use “Look up” to pull details from core banking.</div>
        </div>
      </div>
      <form onSubmit={submit}>
        <Card>
          <Alert>{error}</Alert>
          <ApplicantForm value={value} onChange={setValue} />
          <div className="actions" style={{ marginTop: 18 }}>
            <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Create draft'}</button>
            <span className="muted small">Next: add guarantor(s) and upload documents, then submit.</span>
          </div>
        </Card>
      </form>
    </>
  );
}
