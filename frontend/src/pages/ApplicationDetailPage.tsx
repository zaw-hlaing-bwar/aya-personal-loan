import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { RotateCw } from 'lucide-react';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, mmk } from '../lib/format';
import { useT } from '../lib/i18n';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Grade, Loading } from '../components/ui';
import type { Application } from '../lib/types';
import { ApplicantTab } from '../components/application/ApplicantTab';
import { GuarantorsTab } from '../components/application/GuarantorsTab';
import { DocumentsTab } from '../components/application/DocumentsTab';
import { AssessmentTab } from '../components/application/AssessmentTab';
import { ApprovalTab } from '../components/application/ApprovalTab';
import { DecisionBar } from '../components/application/DecisionBar';
import { OfferPanel } from '../components/application/OfferPanel';
import { TimelineTab } from '../components/application/TimelineTab';

const TABS = ['Applicant', 'Guarantors', 'Documents', 'Assessment', 'Approval', 'Timeline'] as const;
type Tab = (typeof TABS)[number];

export function ApplicationDetailPage() {
  const { id } = useParams();
  const { hasRole } = useAuth();
  const t = useT();
  const { data: app, setData, error, loading, reload } = useAsync(() => api.get<Application>(`/applications/${id}`), [id]);
  const [picked, setTab] = useState<Tab | null>(null);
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

  const a = app.assessment;
  // An approver opens the case to read the assessment; everyone else starts with the applicant.
  const tab = picked ?? (app.permissions.canAct ? 'Assessment' : 'Applicant');

  return (
    <div className="detail-page">
      <div className="detail-body">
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
        <button type="button" className="icon-btn" onClick={() => void reload()} aria-label={t('Refresh')} title={t('Refresh')}>
          <RotateCw aria-hidden />
        </button>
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

      {a && (
        <div className="grid cols-4" style={{ marginBottom: 16 }}>
          <div className="stat"><div className="k">{t('Segment')}</div><div className="v">{a.segment}</div></div>
          <div className="stat"><div className="k">{t('Score / grade')}</div><div className="v pair">{a.score.total} <Grade g={a.score.grade} /></div></div>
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
            {name === 'Guarantors' && <span className="count">{app.guarantors.length}</span>}
            {name === 'Documents' && <span className="count">{app.documents.length}</span>}
            {name === 'Approval' && app.permissions.canAct && <span className="count warn">!</span>}
          </button>
        ))}
      </div>

      {tab === 'Applicant' && <ApplicantTab app={app} editable={editable} run={run} />}
      {tab === 'Guarantors' && <GuarantorsTab app={app} editable={editable} run={run} />}
      {tab === 'Documents' && <DocumentsTab app={app} editable={editable} run={run} />}
      {tab === 'Assessment' && <AssessmentTab app={app} />}
      {tab === 'Approval' && <ApprovalTab app={app} />}
      {tab === 'Timeline' && <TimelineTab app={app} />}

      </div>
      <DecisionBar app={app} busy={busy} run={run} error={actionError} onSubmit={() => void submit()} onOpenDocuments={() => setTab('Documents')} />
    </div>
  );
}

export type RunAction = (
  fn: () => Promise<Application | { application: Application }>,
  ok?: string,
) => Promise<boolean>;
