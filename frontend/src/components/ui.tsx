import { ReactNode, useEffect } from 'react';
import { label } from '../lib/format';
import { useT } from '../lib/i18n';

const STATUS_TONE: Record<string, string> = {
  DRAFT: '', PENDING_APPROVAL: 'info', RETURNED: 'warn', DECLINED: 'bad', OFFERED: 'info',
  OFFER_REJECTED: 'bad', OFFER_EXPIRED: 'warn', LIMIT_ACTIVE: 'ok', WITHDRAWN: '',
  ACTIVE: 'ok', FROZEN: 'warn', CANCELLED: 'bad', EXPIRED: '',
  PENDING: 'info', APPROVED: 'ok', REJECTED: 'bad', VERIFIED: 'ok',
  APPROVE: 'ok', REFER: 'warn', DECLINE: 'bad',
};

export function Badge({ value, tone }: { value: string | null | undefined; tone?: string }) {
  const t = useT();
  if (!value) return <span className="muted">—</span>;
  return <span className={`badge ${tone ?? STATUS_TONE[value] ?? ''}`}>{t(label(value))}</span>;
}

export function Grade({ g }: { g?: string | null }) {
  return g ? <span className={`grade ${g}`}>{g}</span> : <span className="muted">—</span>;
}

export function Alert({ tone = 'bad', children }: { tone?: 'bad' | 'ok' | 'warn' | 'info'; children: ReactNode }) {
  if (!children) return null;
  return <div className={`alert ${tone}`}>{children}</div>;
}

export function Card({ title, actions, children }: { title?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="card">
      {(title || actions) && (
        <div className="page-head" style={{ marginBottom: 12 }}>
          {title ? <h2 style={{ margin: 0 }}>{title}</h2> : <span />}
          {actions}
        </div>
      )}
      {children}
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="page-head">
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="link" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Loading() {
  const t = useT();
  return <div className="empty">{t('Loading…')}</div>;
}

export function KV({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v], i) => (
        <div key={i} style={{ display: 'contents' }}>
          <dt>{k}</dt>
          <dd>{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
