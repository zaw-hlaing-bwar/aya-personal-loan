import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { date, mmk } from '../../lib/format';
import type { Application, CreditLimit } from '../../lib/types';
import type { RunAction } from '../../pages/ApplicationDetailPage';
import { Badge, Card, KV } from '../ui';

export function OfferPanel({ app, busy, canRecord, run }: { app: Application; busy: boolean; canRecord: boolean; run: RunAction }) {
  const o = app.offer!;
  const [method, setMethod] = useState<'SIGNATURE' | 'OTP'>('SIGNATURE');
  const open = app.status === 'OFFERED';

  return (
    <Card title={<>Offer <Badge value={o.status} /></>}>
      <div className="grid cols-2">
        <KV rows={[
          ['Approved limit', <b>{mmk(o.limit)}</b>],
          ['Interest rate', `${o.interestRatePct}% per year`],
          ['Processing fee', `${o.processingFeePct}%`],
          ['Limit validity', `${o.limitValidityMonths} months from acceptance`],
          ['Offer issued', date(o.issuedAt)],
          ['Offer expires', date(o.expiresAt)],
        ]} />
        <div>
          {open && canRecord && (
            <>
              <p>Record the customer’s response:</p>
              <div className="actions">
                <select value={method} onChange={(e) => setMethod(e.target.value as 'SIGNATURE' | 'OTP')}>
                  <option value="SIGNATURE">Signed offer letter in branch</option>
                  <option value="OTP">Accepted by OTP</option>
                </select>
                <button
                  className="ok"
                  disabled={busy}
                  onClick={() => run(
                    () => api.post<{ application: Application; creditLimit: CreditLimit }>(`/applications/${app._id}/offer/accept`, { method }),
                    'Offer accepted. The credit limit is now active.',
                  )}
                >
                  Customer accepted
                </button>
                <button
                  className="danger"
                  disabled={busy}
                  onClick={() => {
                    const comment = window.prompt('Why did the customer decline the offer?');
                    if (comment) void run(() => api.post<Application>(`/applications/${app._id}/offer/reject`, { comment }), 'Offer marked as declined by the customer.');
                  }}
                >
                  Customer declined
                </button>
              </div>
            </>
          )}
          {app.status === 'LIMIT_ACTIVE' && (
            <p>
              Accepted {date(o.respondedAt)} ({o.acceptanceMethod?.toLowerCase()}), recorded by {o.recordedBy?.name}.{' '}
              <Link to={`/limits?q=${app.applicationNumber}`}>View credit limit →</Link>
            </p>
          )}
          {o.comment && <p className="small muted">“{o.comment}”</p>}
        </div>
      </div>
    </Card>
  );
}
