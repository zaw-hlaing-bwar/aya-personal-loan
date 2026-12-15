import { ReactNode, useState } from 'react';
import { api } from '../../lib/api';
import { label, mmk } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { useAsync } from '../../lib/useAsync';
import type { Application, ChecklistItem } from '../../lib/types';
import type { RunAction } from '../../pages/ApplicationDetailPage';
import { Alert, Badge, Modal } from '../ui';

type Action = 'APPROVE' | 'RETURN' | 'REJECT' | 'WITHDRAW';

/**
 * The actions for this case, fixed to the bottom of the page: what the signed-in person can do
 * at the current status. Each action opens a dialog that asks only for what that action needs.
 */
export function DecisionBar({
  app, busy, run, error, onSubmit, onOpenDocuments,
}: {
  app: Application; busy: boolean; run: RunAction; error: string | null; onSubmit: () => void; onOpenDocuments: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState<Action | null>(null);
  const { canAct, cannotActReason, isMaker } = app.permissions;
  const round = app.approval;
  const step = round?.steps[round.currentStep ?? 0];
  const pending = app.status === 'PENDING_APPROVAL';
  const editable = isMaker && ['DRAFT', 'RETURNED'].includes(app.status);
  // Approval is refused until every required document is verified, so say so before the click.
  const checklist = useAsync(
    () => (canAct ? api.get<{ items: ChecklistItem[] }>(`/applications/${app._id}/checklist`) : Promise.resolve(null)),
    [app._id, canAct, app.updatedAt],
  );
  const unverified = checklist.data?.items.filter((i) => i.required && !i.verified).length ?? 0;

  let title: ReactNode;
  let sub: ReactNode = null;
  let buttons: ReactNode = null;

  if (canAct && step) {
    title = t('Your decision: {step}', { step: t(step.name) });
    sub = (
      <>
        <span>{t('System recommendation')} <Badge value={app.assessment?.recommendation} /></span>
        {step.approvalsRequired > 1 && <span>· {t('{done} of {needed} approvals given', { done: step.approvals.length, needed: step.approvalsRequired })}</span>}
        {unverified > 0 && (
          <span className="late">
            · {t('{n} required document(s) not verified', { n: unverified })}{' '}
            <button type="button" className="link" onClick={onOpenDocuments}>{t('Verify documents')}</button>
          </span>
        )}
      </>
    );
    buttons = (
      <>
        <button type="button" disabled={busy} onClick={() => setOpen('RETURN')}>{t('Return to maker')}</button>
        <button type="button" className="danger" disabled={busy} onClick={() => setOpen('REJECT')}>{t('Reject')}</button>
        <button type="button" className="ok" disabled={busy || unverified > 0} onClick={() => setOpen('APPROVE')}>{t('Approve')}</button>
      </>
    );
  } else if (editable) {
    title = app.status === 'RETURNED' ? t('Returned: make the changes, then resubmit.') : t('Draft: complete the details, then submit for assessment.');
    buttons = (
      <>
        <button type="button" className="danger" disabled={busy} onClick={() => setOpen('WITHDRAW')}>{t('Withdraw')}</button>
        <button type="button" className="primary" disabled={busy} onClick={onSubmit}>
          {app.status === 'RETURNED' ? t('Resubmit') : t('Submit for assessment')}
        </button>
      </>
    );
  } else if (pending && step) {
    title = <>{t('Waiting for')} {t(step.name)} ({t(label(step.role))})</>;
    if (!isMaker && cannotActReason) sub = <span>{t('You cannot act on this step: {reason}.', { reason: cannotActReason })}</span>;
    if (isMaker) buttons = <button type="button" className="danger" disabled={busy} onClick={() => setOpen('WITHDRAW')}>{t('Withdraw')}</button>;
  } else {
    return null;
  }

  return (
    <>
      <div className="decision-bar" role="region" aria-label={t('Actions for this application')}>
        <div className="info">
          <div className="t">{title}</div>
          {sub && <div className="s">{sub}</div>}
        </div>
        {buttons && <div className="actions">{buttons}</div>}
      </div>
      {open && <ActionDialog app={app} action={open} busy={busy} run={run} error={error} onClose={() => setOpen(null)} />}
    </>
  );
}

function ActionDialog({
  app, action, busy, run, error, onClose,
}: {
  app: Application; action: Action; busy: boolean; run: RunAction; error: string | null; onClose: () => void;
}) {
  const t = useT();
  const round = app.approval;
  const step = round?.steps[round.currentStep ?? 0];
  const signedOff = round?.steps.filter((s) => s.status === 'APPROVED' && s.approvedLimit) ?? [];
  const proposed = signedOff.length ? signedOff[signedOff.length - 1].approvedLimit! : round?.proposedLimit ?? 0;
  const isLast = !!round && round.currentStep === round.steps.length - 1;
  const [limit, setLimit] = useState(proposed);
  const [comment, setComment] = useState('');
  const [reasonCode, setReasonCode] = useState('OTHER');
  const [tried, setTried] = useState(false);
  const reasons = useAsync(() => (action === 'REJECT' ? api.get<string[]>('/applications/meta/decline-reasons') : Promise.resolve([])), [action]);

  const limitChanged = action === 'APPROVE' && limit !== proposed;
  const needComment = action !== 'APPROVE' || limitChanged;
  const valid = (!needComment || !!comment.trim()) && (action !== 'APPROVE' || (limit > 0 && limit <= proposed));

  const text = {
    APPROVE: {
      title: t('Approve application'),
      confirm: isLast ? t('Give final approval') : t('Approve and send to next step'),
      done: isLast ? t('Final approval given. The offer has been issued.') : t('Approved. Sent to the next step.'),
      tone: 'ok',
    },
    RETURN: { title: t('Return this application to the maker?'), confirm: t('Return to maker'), done: t('Returned to maker.'), tone: 'primary' },
    REJECT: { title: t('Reject this application?'), confirm: t('Reject'), done: t('Application rejected.'), tone: 'danger' },
    WITHDRAW: { title: t('Withdraw this application?'), confirm: t('Withdraw'), done: t('Application withdrawn.'), tone: 'danger' },
  }[action];

  const confirm = async () => {
    setTried(true);
    if (!valid) return;
    const ok =
      action === 'WITHDRAW'
        ? await run(() => api.post<Application>(`/applications/${app._id}/withdraw`, { comment }), text.done)
        : await run(
            () =>
              api.post<Application>(`/applications/${app._id}/approval`, {
                action,
                comment: comment || undefined,
                ...(limitChanged ? { approvedLimit: limit } : {}),
                ...(action === 'REJECT' ? { reasonCode } : {}),
              }),
            text.done,
          );
    if (ok) onClose();
  };

  return (
    <Modal title={text.title} onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>
        {app.applicant.fullName} · <span className="mono">{app.applicationNumber}</span>
      </p>
      {tried && <Alert>{error}</Alert>}
      {action === 'APPROVE' && app.assessment?.recommendation !== 'APPROVE' && (
        <Alert tone="warn">
          {t('The system recommendation is {rec}. Check the reasons on the Assessment tab before approving.', { rec: t(label(app.assessment?.recommendation)) })}
        </Alert>
      )}
      {action === 'REJECT' && <Alert tone="warn">{t('Rejecting is final. The application will be declined.')}</Alert>}
      <div className="grid">
        {action === 'APPROVE' && (
          <label className="field">
            {t('Limit to approve (MMK)')}
            {step?.canReduceLimit ? (
              <input type="number" step={100000} min={0} max={proposed} value={limit} onChange={(e) => setLimit(Number(e.target.value))} className={limit > proposed || limit <= 0 ? 'invalid' : ''} />
            ) : (
              <span className="static"><b>{mmk(proposed)}</b></span>
            )}
            <span className="small">
              {step?.canReduceLimit
                ? t('Proposed so far: {amount}. You can lower it, but not raise it.', { amount: mmk(proposed) })
                : t('This step cannot change the limit.')}
            </span>
          </label>
        )}
        {action === 'REJECT' && (
          <label className="field">
            {t('Decline reason')}
            <select value={reasonCode} onChange={(e) => setReasonCode(e.target.value)}>
              {reasons.data?.map((r) => <option key={r} value={r}>{t(label(r))}</option>)}
            </select>
          </label>
        )}
        <label className={`field${tried && needComment && !comment.trim() ? ' has-error' : ''}`}>
          {action === 'WITHDRAW' ? t('Reason for withdrawing this application?') : needComment ? t('Comment (required)') : t('Comment (optional)')}
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} autoFocus className={tried && needComment && !comment.trim() ? 'invalid' : ''} />
          {tried && needComment && !comment.trim() && <span className="field-error">{t('Please write a comment.')}</span>}
        </label>
      </div>
      <div className="modal-actions">
        <button type="button" onClick={onClose} disabled={busy}>{t('Cancel')}</button>
        <button type="button" className={text.tone} onClick={() => void confirm()} disabled={busy}>{text.confirm}</button>
      </div>
    </Modal>
  );
}
