import { api, openFile } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dateTime, label } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { useAsync } from '../../lib/useAsync';
import type { Application, ChecklistItem } from '../../lib/types';
import type { RunAction } from '../../pages/ApplicationDetailPage';
import { Alert, Badge, Card, Loading } from '../ui';

const VERIFIER_ROLES = ['BRANCH_MANAGER', 'CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD'];

export function DocumentsTab({ app, editable, run }: { app: Application; editable: boolean; run: RunAction }) {
  const { user, hasRole } = useAuth();
  const t = useT();
  // Reload the checklist whenever the application changes.
  const checklist = useAsync(
    () => api.get<{ segment: string; items: ChecklistItem[] }>(`/applications/${app._id}/checklist`),
    [app._id, app.documents.length, app.guarantors.length, app.updatedAt],
  );
  const docsById = new Map(app.documents.map((d) => [d._id, d]));
  const canVerify =
    hasRole(...VERIFIER_ROLES) && !app.permissions.isMaker && ['DRAFT', 'RETURNED', 'PENDING_APPROVAL'].includes(app.status);

  const upload = (item: ChecklistItem, file: File) => {
    const form = new FormData();
    form.append('type', item.type);
    form.append('owner', item.owner);
    if (item.guarantorId) form.append('guarantorId', item.guarantorId);
    form.append('file', file);
    return run(() => api.upload<Application>(`/applications/${app._id}/documents`, form), t('{doc} uploaded.', { doc: item.label }));
  };

  const verify = (docId: string, status: 'VERIFIED' | 'REJECTED') => {
    const remark = status === 'REJECTED' ? window.prompt(t('Why is this document rejected?')) : undefined;
    if (status === 'REJECTED' && !remark) return;
    void run(() => api.post<Application>(`/applications/${app._id}/documents/${docId}/verify`, { status, remark }));
  };

  if (checklist.loading && !checklist.data) return <Loading />;
  const items = checklist.data?.items ?? [];
  const required = items.filter((i) => i.required);
  const missing = required.filter((i) => !i.uploaded).length;
  const unverified = required.filter((i) => !i.verified).length;

  return (
    <Card title={t('Document checklist ({segment} segment)', { segment: checklist.data?.segment ?? '—' })}>
      <Alert>{checklist.error}</Alert>
      {missing > 0 && <Alert tone="warn">{t('{n} required document(s) still to upload.', { n: missing })}</Alert>}
      {missing === 0 && unverified > 0 && (
        <Alert tone="info">{t('All required documents uploaded. {n} still need verification by a checker before approval.', { n: unverified })}</Alert>
      )}
      <table>
        <thead>
          <tr><th>{t('Document')}</th><th>{t('For')}</th><th>{t('Required')}</th><th>{t('Files')}</th><th>{editable ? t('Upload') : ''}</th></tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={`${item.owner}-${item.type}-${item.guarantorId ?? ''}`}>
              <td>{t(item.label)}<div className="small muted mono">{item.type}</div></td>
              <td>{item.owner === 'APPLICANT' ? t('Applicant') : t('Guarantor: {name}', { name: item.guarantorName })}</td>
              <td>{item.required ? <Badge value={item.verified ? 'VERIFIED' : item.uploaded ? 'UPLOADED' : 'MISSING'} tone={item.verified ? 'ok' : item.uploaded ? 'info' : 'bad'} /> : <span className="muted small">{t('Optional')}</span>}</td>
              <td>
                {item.documentIds.length === 0 && <span className="muted">—</span>}
                {item.documentIds.map((id) => {
                  const d = docsById.get(id);
                  if (!d) return null;
                  const ownUpload = d.uploadedBy?.userId === user?.id;
                  return (
                    <div key={id} style={{ marginBottom: 6 }}>
                      <button className="link" onClick={() => void openFile(`/applications/${app._id}/documents/${id}/file`)}>
                        {d.fileName}
                      </button>{' '}
                      <Badge value={d.status} />
                      <div className="small muted">
                        {t('uploaded {when} by {name}', { when: dateTime(d.uploadedAt), name: d.uploadedBy?.name })}
                        {d.verifiedBy && ` · ${t('{status} by {name}', { status: t(label(d.status)), name: d.verifiedBy.name })}`}
                        {d.remark && ` · “${d.remark}”`}
                      </div>
                      <div className="actions" style={{ marginTop: 4 }}>
                        {canVerify && !ownUpload && d.status !== 'VERIFIED' && (
                          <button className="small ok" onClick={() => verify(id, 'VERIFIED')}>{t('Verify')}</button>
                        )}
                        {canVerify && !ownUpload && d.status !== 'REJECTED' && (
                          <button className="small danger" onClick={() => verify(id, 'REJECTED')}>{t('Reject')}</button>
                        )}
                        {editable && d.status !== 'VERIFIED' && (
                          <button
                            className="small"
                            onClick={() => window.confirm(t('Delete this file?')) &&
                              void run(() => api.del<Application>(`/applications/${app._id}/documents/${id}`))}
                          >
                            {t('Delete')}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </td>
              <td>
                {editable && (
                  <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void upload(item, f);
                      e.target.value = '';
                    }}
                  />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted">{t('PDF, JPEG or PNG up to 10 MB. Documents are verified by a different user from the one who uploaded them (maker-checker).')}</p>
    </Card>
  );
}
