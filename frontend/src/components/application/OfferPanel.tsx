import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { date, mmk } from '../../lib/format';
import type { Application, CreditLimit } from '../../lib/types';
import type { RunAction } from '../../pages/ApplicationDetailPage';
import { Badge, Card, KV } from '../ui';
import { useT } from '../../lib/i18n';

export function OfferPanel({ app, busy, canRecord, run }: { app: Application; busy: boolean; canRecord: boolean; run: RunAction }) {
  const o = app.offer!;
  const t = useT();
  const [method, setMethod] = useState<'SIGNATURE' | 'OTP'>('SIGNATURE');
  const open = app.status === 'OFFERED';

  return (
    <Card title={<>{t('Offer')} <Badge value={o.status} /></>}>
      <div className="grid cols-2">
        <KV rows={[
          [t('Approved limit'), <b>{mmk(o.limit)}</b>],
          [t('Interest rate'), t('{pct}% per year', { pct: o.interestRatePct })],
          [t('Processing fee'), `${o.processingFeePct}%`],
          [t('Limit validity'), t('{n} months from acceptance', { n: o.limitValidityMonths })],
          [t('Offer issued'), date(o.issuedAt)],
          [t('Offer expires'), date(o.expiresAt)],
        ]} />
        <div>
          {open && canRecord && (
            <>
              <p>{t('Record the customer’s response:')}</p>
              <div className="actions">
                <select value={method} onChange={(e) => setMethod(e.target.value as 'SIGNATURE' | 'OTP')}>
                  <option value="SIGNATURE">{t('Signed offer letter in branch')}</option>
                  <option value="OTP">{t('Accepted by OTP')}</option>
                </select>
                <button
                  className="ok"
                  disabled={busy}
                  onClick={() => run(
                    () => api.post<{ application: Application; creditLimit: CreditLimit }>(`/applications/${app._id}/offer/accept`, { method }),
                    t('Offer accepted. The credit limit is now active.'),
                  )}
                >
                  {t('Customer accepted')}
                </button>
                <button
                  className="danger"
                  disabled={busy}
                  onClick={() => {
                    const comment = window.prompt(t('Why did the customer decline the offer?'));
                    if (comment) void run(() => api.post<Application>(`/applications/${app._id}/offer/reject`, { comment }), t('Offer marked as declined by the customer.'));
                  }}
                >
                  {t('Customer declined')}
                </button>
              </div>
            </>
          )}
          {app.status === 'LIMIT_ACTIVE' && (
            <p>
              {t('Accepted {when} ({method}), recorded by {name}.', { when: date(o.respondedAt), method: o.acceptanceMethod === 'OTP' ? 'OTP' : t('signature'), name: o.recordedBy?.name })}{' '}
              <Link to={`/limits?q=${app.applicationNumber}`}>{t('View credit limit →')}</Link>
            </p>
          )}
          {o.comment && <p className="small muted">“{o.comment}”</p>}
        </div>
      </div>
    </Card>
  );
}
