import { useState } from 'react';
import { api } from '../../lib/api';
import { date, mmk } from '../../lib/format';
import type { Application, Guarantor } from '../../lib/types';
import type { RunAction } from '../../pages/ApplicationDetailPage';
import { Alert, Badge, Card, Modal } from '../ui';
import { useT } from '../../lib/i18n';
import { NrcHint, NrcInput } from '../NrcField';

type Draft = Omit<Guarantor, '_id'> & { _id?: string };
const blank = (): Draft => ({
  fullName: '', nrc: '', dateOfBirth: '', phone: '', relationship: '', employerName: '', occupation: '', monthlyIncome: 0,
  address: { line: '', township: '', region: '' },
});

export function GuarantorsTab({ app, editable, run }: { app: Application; editable: boolean; run: RunAction }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const t = useT();
  const checks = new Map((app.assessment?.guarantors ?? []).map((g) => [g.guarantorId, g]));

  const save = async () => {
    if (!draft) return;
    const { _id, ...body } = draft;
    const payload = { ...body, dateOfBirth: body.dateOfBirth.slice(0, 10), employerName: body.employerName || undefined, occupation: body.occupation || undefined };
    const ok = await run(
      () => (_id
        ? api.put<Application>(`/applications/${app._id}/guarantors/${_id}`, payload)
        : api.post<Application>(`/applications/${app._id}/guarantors`, payload)),
      _id ? t('Guarantor updated.') : t('Guarantor added.'),
    );
    if (ok) setDraft(null);
  };

  return (
    <Card
      title={t('Guarantors')}
      actions={editable && <button className="primary" onClick={() => setDraft(blank())}>{t('Add guarantor')}</button>}
    >
      <Alert tone="info">{t('Every application needs at least one eligible guarantor. Each guarantor is screened against the negative list, sanctions list and core banking when the application is submitted.')}</Alert>
      {app.guarantors.length === 0 ? (
        <div className="empty">{t('No guarantors yet.')}</div>
      ) : (
        <table>
          <thead>
            <tr><th>{t('Name')}</th><th>{t('NRC')}</th><th>{t('Relationship')}</th><th>{t('Date of birth')}</th><th className="num">{t('Monthly income')}</th><th>{t('Eligibility (last assessment)')}</th><th /></tr>
          </thead>
          <tbody>
            {app.guarantors.map((g) => {
              const c = checks.get(g._id);
              return (
                <tr key={g._id}>
                  <td>{g.fullName}<div className="small muted">{g.phone}</div></td>
                  <td className="mono">{g.nrc}</td>
                  <td>{g.relationship}</td>
                  <td>{date(g.dateOfBirth)}</td>
                  <td className="num">{mmk(g.monthlyIncome)}</td>
                  <td>
                    {!c ? <span className="muted">{t('Not assessed yet')}</span> : c.eligible ? <Badge value="ELIGIBLE" tone="ok" /> : (
                      <>
                        <Badge value="NOT_ELIGIBLE" tone="bad" />
                        <div className="small">{c.reasons.join('; ')}</div>
                      </>
                    )}
                  </td>
                  <td className="right">
                    {editable && (
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        <button className="small" onClick={() => setDraft({ ...g })}>{t('Edit')}</button>
                        <button
                          className="small danger"
                          onClick={() => window.confirm(t('Remove {name} and their documents?', { name: g.fullName })) &&
                            void run(() => api.del<Application>(`/applications/${app._id}/guarantors/${g._id}`), t('Guarantor removed.'))}
                        >
                          {t('Remove')}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {draft && (
        <Modal title={draft._id ? t('Edit guarantor') : t('Add guarantor')} onClose={() => setDraft(null)}>
          <div className="form-grid">
            <label className="field span-2">{t('Full name')}<input value={draft.fullName} onChange={(e) => setDraft({ ...draft, fullName: e.target.value })} /></label>
            <label className="field">{t('NRC')}<NrcInput value={draft.nrc} onChange={(v) => setDraft({ ...draft, nrc: v })} /><NrcHint value={draft.nrc} /></label>
            <label className="field">{t('Date of birth')}<input type="date" value={draft.dateOfBirth.slice(0, 10)} onChange={(e) => setDraft({ ...draft, dateOfBirth: e.target.value })} /></label>
            <label className="field">{t('Phone')}<input value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} /></label>
            <label className="field">{t('Relationship to applicant')}<input value={draft.relationship} onChange={(e) => setDraft({ ...draft, relationship: e.target.value })} /></label>
            <label className="field">{t('Occupation')}<input value={draft.occupation ?? ''} onChange={(e) => setDraft({ ...draft, occupation: e.target.value })} /></label>
            <label className="field">{t('Employer')}<input value={draft.employerName ?? ''} onChange={(e) => setDraft({ ...draft, employerName: e.target.value })} /></label>
            <label className="field">{t('Monthly income (MMK)')}<input type="number" min={0} value={draft.monthlyIncome} onChange={(e) => setDraft({ ...draft, monthlyIncome: Number(e.target.value) })} /></label>
            <label className="field span-2">{t('Address')}<input value={draft.address?.line ?? ''} onChange={(e) => setDraft({ ...draft, address: { ...draft.address, line: e.target.value } })} /></label>
            <label className="field">{t('Township')}<input value={draft.address?.township ?? ''} onChange={(e) => setDraft({ ...draft, address: { ...draft.address, township: e.target.value } })} /></label>
          </div>
          <div className="actions" style={{ marginTop: 16 }}>
            <button className="primary" onClick={save}>{t('Save')}</button>
            <button onClick={() => setDraft(null)}>{t('Cancel')}</button>
          </div>
        </Modal>
      )}
    </Card>
  );
}
