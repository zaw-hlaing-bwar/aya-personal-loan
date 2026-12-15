import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, label, mmk } from '../lib/format';
import { useT } from '../lib/i18n';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Grade, Loading } from '../components/ui';
import type { Application } from '../lib/types';
import { ApplicantTab } from '../components/application/ApplicantTab';
import { GuarantorsTab } from '../components/application/GuarantorsTab';
import { DocumentsTab } from '../components/application/DocumentsTab';
import { AssessmentTab } from '../components/application/AssessmentTab';
import { ApprovalTab } from '../components/application/ApprovalTab';
import { OfferPanel } from '../components/application/OfferPanel';
import { TimelineTab } from '../components/application/TimelineTab';

const TABS = ['Applicant', 'Guarantors', 'Documents', 'Assessment', 'Approval', 'Timeline'] as const;
type Tab = (typeof TABS)[number];

export function ApplicationDetailPage() {
  const { id } = useParams();
  const { hasRole } = useAuth();
  const t = useT();
  const { data: app, setData, error, loading, reload } = useAsync(() => api.get<Application>(`/applications/${id}`), [id]);
  const [tab, setTab] = useState<Tab>('Applicant');
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (loading && !app) return <Loading />;
  if (error || !app) return <Alert>{error}</Alert>;

  const editable = app.permissions.isMaker && ['DRAFT', 'RETURNED'].includes(app.status);

  /** Runs an action that returns the updated application. */
  const run = async (fn: () => Promise<Application | { application: Application }>, ok?: string) => {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const res = await fn();
      setData('application' in res ? res.application : res);
      if (ok) setNotice(ok);
      return true;
    } catch (e) {
      setActionError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submit = () =>
    run(() => api.post<Application>(`/applications/${app._id}/submit`), t('Submitted. The assessment has run; see the Assessment and Approval tabs.')).then(
      (ok) => ok && setTab('Assessment'),
    );
  const withdraw = () => {
    const comment = window.prompt(t('Reason for withdrawing this application?'));
    if (comment) void run(() => api.post<Application>(`/applications/${app._id}/withdraw`, { comment }), t('Application withdrawn.'));
  };

  const a = app.assessment;
  const step = app.approval?.steps?.[app.approval.currentStep ?? 0];

  return (
    <>
      <div className="page-head">
        <div>
          <div className="small muted"><Link to="/applications">{t('Applications')}</Link> /</div>
          <h1>
            {app.applicant.fullName} <span className="mono muted" style={{ fontSize: 14 }}>{app.applicationNumber}</span>
          </h1>
          <div className="actions">
            <Badge value={app.status} />
            {app.type === 'RENEWAL' && <Badge value="RENEWAL" tone="info" />}
            <span className="muted small mono">{app.applicant.nrc}</span>
            <span className="muted small">· {t('maker {name} ({branch})', { name: app.maker.name, branch: app.maker.branchCode })}</span>
            <span className="muted small">· {t('created {date}', { date: date(app.createdAt) })}</span>
          </div>
        </div>
        <div className="actions">
          {editable && (
            <button className="primary" onClick={submit} disabled={busy}>
              {app.status === 'RETURNED' ? t('Resubmit') : t('Submit for assessment')}
            </button>
          )}
          {app.permissions.isMaker && ['DRAFT', 'RETURNED', 'PENDING_APPROVAL'].includes(app.status) && (
            <button className="danger" onClick={withdraw} disabled={busy}>{t('Withdraw')}</button>
          )}
        </div>
      </div>

      <Alert>{actionError}</Alert>
      <Alert tone="ok">{notice}</Alert>
      {app.status === 'RETURNED' && app.approval && (
        <Alert tone="warn">
          {t('Returned by {name}:', { name: app.approval.steps.find((s) => s.status === 'RETURNED')?.actedBy?.name })}{' '}
          “{app.approval.steps.find((s) => s.status === 'RETURNED')?.comment}”. {t('Make the changes and resubmit.')}
        </Alert>
      )}
      {app.status === 'DECLINED' && app.finalDecision && (
        <Alert>
          {app.finalDecision.auto ? t('Declined automatically:') : t('Declined by {name}:', { name: app.finalDecision.decidedBy?.name })}{' '}
          {app.finalDecision.reasons.join(' · ')}
        </Alert>
      )}
      {app.status === 'PENDING_APPROVAL' && step && (
        <Alert tone={app.permissions.canAct ? 'warn' : 'info'}>
          {t('Waiting for')} <b>{t(step.name)}</b> ({t(label(step.role))}).{' '}
          {app.permissions.canAct ? (
            <button className="link" onClick={() => setTab('Approval')}>{t('Act on it now →')}</button>
          ) : null}
        </Alert>
      )}

      {a && (
        <div className="grid cols-4" style={{ marginBottom: 16 }}>
          <div className="stat"><div className="k">{t('Segment')}</div><div className="v">{a.segment}</div></div>
          <div className="stat"><div className="k">{t('Score / grade')}</div><div className="v">{a.score.total} <Grade g={a.score.grade} /></div></div>
          <div className="stat"><div className="k">{t('System recommendation')}</div><div className="v"><Badge value={a.recommendation} /></div></div>
          <div className="stat">
            <div className="k">{app.offer ? t('Offered limit') : t('Proposed limit')}</div>
            <div className="v" style={{ fontSize: 20 }}>{mmk(app.offer?.limit ?? a.limit.finalLimit)}</div>
            <div className="small muted">{t('requested {amount}', { amount: mmk(app.requestedLimit) })}</div>
          </div>
        </div>
      )}

      {app.offer && ['OFFERED', 'LIMIT_ACTIVE', 'OFFER_REJECTED', 'OFFER_EXPIRED'].includes(app.status) && (
        <OfferPanel app={app} busy={busy} canRecord={hasRole('BRANCH_OFFICER')} run={run} />
      )}

      <div className="tabs">
        {TABS.map((name) => (
          <button key={name} className={tab === name ? 'active' : ''} onClick={() => setTab(name)}>
            {t(name)}
            {name === 'Guarantors' ? ` (${app.guarantors.length})` : ''}
            {name === 'Documents' ? ` (${app.documents.length})` : ''}
            {name === 'Approval' && app.permissions.canAct ? ' •' : ''}
          </button>
        ))}
      </div>

      {tab === 'Applicant' && <ApplicantTab app={app} editable={editable} run={run} />}
      {tab === 'Guarantors' && <GuarantorsTab app={app} editable={editable} run={run} />}
      {tab === 'Documents' && <DocumentsTab app={app} editable={editable} run={run} />}
      {tab === 'Assessment' && <AssessmentTab app={app} />}
      {tab === 'Approval' && <ApprovalTab app={app} busy={busy} run={run} />}
      {tab === 'Timeline' && <TimelineTab app={app} />}

      <div className="small muted" style={{ marginTop: 12 }}>
        <button className="link small" onClick={() => void reload()}>{t('Refresh')}</button>
      </div>
    </>
  );
}

export type RunAction = (
  fn: () => Promise<Application | { application: Application }>,
  ok?: string,
) => Promise<boolean>;
