import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { date, dateTime, label, mmk } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Card, Grade, KV, Loading, Modal } from '../components/ui';
import type { CreditLimit } from '../lib/types';

export function CreditLimitsPage() {
  const { hasRole } = useAuth();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<CreditLimit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const query = new URLSearchParams();
  if (q) query.set('q', q);
  if (status) query.set('status', status);
  const list = useAsync(() => api.get<CreditLimit[]>(`/credit-limits?${query}`), [query.toString()]);
  const canManage = hasRole('CREDIT_MANAGER', 'CREDIT_HEAD');

  const change = async (op: 'freeze' | 'unfreeze' | 'cancel') => {
    const reason = window.prompt(`Reason to ${op} this limit?`);
    if (!reason || !open) return;
    try {
      const updated = await api.post<CreditLimit>(`/credit-limits/${open._id}/${op}`, { reason });
      setOpen(updated);
      void list.reload();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Credit limits</h1>
          <div className="muted">Pre-approved limits created when a customer accepts an offer. Drawdown happens outside the LOS.</div>
        </div>
      </div>
      <Card>
        <div className="actions" style={{ marginBottom: 12 }}>
          <input placeholder="Search limit, application, name or NRC" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 300 }} />
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {['ACTIVE', 'FROZEN', 'CANCELLED', 'EXPIRED'].map((s) => <option key={s} value={s}>{label(s)}</option>)}
          </select>
        </div>
        <Alert>{list.error}</Alert>
        {list.loading && !list.data ? <Loading /> : !list.data?.length ? <div className="empty">No credit limits.</div> : (
          <table>
            <thead><tr><th>Limit</th><th>Customer</th><th>Status</th><th>Segment</th><th>Grade</th><th className="num">Approved</th><th className="num">Available</th><th className="num">Rate</th><th>Expires</th></tr></thead>
            <tbody>
              {list.data.map((l) => (
                <tr key={l._id} className="clickable" onClick={() => { setOpen(l); setError(null); }}>
                  <td className="mono">{l.limitNumber}</td>
                  <td>{l.customer.fullName}<div className="small muted mono">{l.customer.nrc}</div></td>
                  <td><Badge value={l.status} /></td>
                  <td>{l.segment}</td>
                  <td><Grade g={l.grade} /></td>
                  <td className="num">{mmk(l.approvedLimit)}</td>
                  <td className="num">{mmk(l.availableLimit)}</td>
                  <td className="num">{l.interestRatePct}%</td>
                  <td>{date(l.expiryDate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {open && (
        <Modal title={`Credit limit ${open.limitNumber}`} onClose={() => setOpen(null)}>
          <Alert>{error}</Alert>
          <KV rows={[
            ['Status', <Badge value={open.status} />],
            ['Customer', `${open.customer.fullName} (${open.customer.nrc})`],
            ['Core banking ID', open.customer.cbsCustomerId ?? '—'],
            ['Application', <Link to={`/applications/${open.applicationId}`}>{open.applicationNumber}</Link>],
            ['Approved / available', `${mmk(open.approvedLimit)} / ${mmk(open.availableLimit)}`],
            ['Rate / fee', `${open.interestRatePct}% / ${open.processingFeePct}%`],
            ['Valid', `${date(open.validFrom)} to ${date(open.expiryDate)}`],
            ['Segment / grade', <>{open.segment} <Grade g={open.grade} /></>],
            ['Policy version', `v${open.productConfigVersion}`],
          ]} />
          <h3>History</h3>
          <ul className="timeline">
            {[...open.events].reverse().map((e, i) => (
              <li key={i}><b>{label(e.type)}</b> <span className="small muted">{dateTime(e.at)} · {e.by?.name}</span><div className="small">{e.reason}</div></li>
            ))}
          </ul>
          {canManage && (
            <div className="actions" style={{ marginTop: 14 }}>
              {open.status === 'ACTIVE' && <button onClick={() => change('freeze')}>Freeze</button>}
              {open.status === 'FROZEN' && <button onClick={() => change('unfreeze')}>Unfreeze</button>}
              {['ACTIVE', 'FROZEN'].includes(open.status) && <button className="danger" onClick={() => change('cancel')}>Cancel limit</button>}
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
