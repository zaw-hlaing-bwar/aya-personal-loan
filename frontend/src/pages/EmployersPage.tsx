import { useState } from 'react';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { label, mmk } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Card, Loading, Modal } from '../components/ui';
import type { Employer } from '../lib/types';

const TIERS = ['GOVERNMENT', 'LISTED', 'MOU_PARTNER', 'SME', 'OTHER'];
type Draft = { _id?: string; code: string; name: string; tier: string; isPayrollPartner: boolean; exposureCap: number | null; comment: string };

export function EmployersPage() {
  const { hasRole } = useAuth();
  const list = useAsync(() => api.get<Employer[]>('/employers?includeInactive=true'), []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const isMaker = hasRole('RISK_ADMIN');

  const save = async () => {
    if (!draft) return;
    setError(null);
    const { _id, comment, code, ...fields } = draft;
    try {
      const cr = await api.post<{ requestNumber: string }>('/change-requests', _id
        ? { entityType: 'EMPLOYER', action: 'UPDATE', targetId: _id, payload: fields, comment }
        : { entityType: 'EMPLOYER', action: 'CREATE', payload: { code, ...fields }, comment });
      setDone(`Change request ${cr.requestNumber} created; it applies once a checker approves it.`);
      setDraft(null);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const deactivate = async (e: Employer) => {
    const comment = window.prompt(`Reason to deactivate ${e.name}?`);
    if (!comment) return;
    try {
      const cr = await api.post<{ requestNumber: string }>('/change-requests', { entityType: 'EMPLOYER', action: 'DELETE', targetId: e._id, payload: {}, comment });
      setDone(`Change request ${cr.requestNumber} created.`);
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Employer master</h1>
          <div className="muted">Employer tier feeds the scorecard. Payroll partners qualify staff for the PAYROLL segment. Exposure caps limit total approved limits per employer.</div>
        </div>
        {isMaker && <button className="primary" onClick={() => { setDraft({ code: '', name: '', tier: 'SME', isPayrollPartner: false, exposureCap: null, comment: '' }); setDone(null); }}>Propose new employer</button>}
      </div>
      <Alert>{error}</Alert>
      <Alert tone="ok">{done}</Alert>
      <Card>
        {list.loading && !list.data ? <Loading /> : (
          <table>
            <thead><tr><th>Code</th><th>Name</th><th>Tier</th><th>Payroll partner</th><th className="num">Exposure cap</th><th className="num">Current exposure</th><th className="num">Active limits</th><th>Status</th><th /></tr></thead>
            <tbody>
              {list.data?.map((e) => (
                <tr key={e._id}>
                  <td className="mono">{e.code}</td>
                  <td>{e.name}</td>
                  <td>{label(e.tier)}</td>
                  <td>{e.isPayrollPartner ? 'Yes' : 'No'}</td>
                  <td className="num">{e.exposureCap ? mmk(e.exposureCap) : 'No cap'}</td>
                  <td className="num">{mmk(e.currentExposure)}{e.exposureCap ? <div className="bar"><span style={{ width: `${Math.min(100, (e.currentExposure / e.exposureCap) * 100)}%` }} /></div> : null}</td>
                  <td className="num">{e.activeLimits}</td>
                  <td><Badge value={e.active ? 'ACTIVE' : 'INACTIVE'} tone={e.active ? 'ok' : ''} /></td>
                  <td className="right">
                    {isMaker && e.active && (
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        <button className="small" onClick={() => setDraft({ ...e, comment: '' })}>Edit</button>
                        <button className="small danger" onClick={() => deactivate(e)}>Deactivate</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {draft && (
        <Modal title={draft._id ? `Propose change: ${draft.name}` : 'Propose new employer'} onClose={() => setDraft(null)}>
          <Alert>{error}</Alert>
          <div className="form-grid">
            <label className="field">Code<input value={draft.code} disabled={!!draft._id} onChange={(e) => setDraft({ ...draft, code: e.target.value.toUpperCase() })} /></label>
            <label className="field span-2">Name<input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
            <label className="field">Tier<select value={draft.tier} onChange={(e) => setDraft({ ...draft, tier: e.target.value })}>{TIERS.map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></label>
            <label className="field">Exposure cap (MMK, blank = none)<input type="number" value={draft.exposureCap ?? ''} onChange={(e) => setDraft({ ...draft, exposureCap: e.target.value ? Number(e.target.value) : null })} /></label>
            <label className="field inline" style={{ marginTop: 22 }}><input type="checkbox" checked={draft.isPayrollPartner} onChange={(e) => setDraft({ ...draft, isPayrollPartner: e.target.checked })} /> Payroll partner</label>
            <label className="field span-3">Reason<input value={draft.comment} onChange={(e) => setDraft({ ...draft, comment: e.target.value })} /></label>
          </div>
          <div className="actions" style={{ marginTop: 14 }}>
            <button className="primary" onClick={save}>Submit for approval</button>
            <button onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </Modal>
      )}
    </>
  );
}
