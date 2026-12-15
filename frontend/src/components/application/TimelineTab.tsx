import { dateTime, label } from '../../lib/format';
import type { Application } from '../../lib/types';
import { Card } from '../ui';

export function TimelineTab({ app }: { app: Application }) {
  return (
    <Card title="Timeline">
      <ul className="timeline">
        {[...app.timeline].reverse().map((t, i) => (
          <li key={i}>
            <b>{label(t.action)}</b>
            {t.fromStatus !== t.toStatus && t.toStatus && (
              <span className="muted"> · {label(t.fromStatus)} → {label(t.toStatus)}</span>
            )}
            <div className="small muted">{dateTime(t.at)} · {t.by?.name}</div>
            {t.comment && <div className="small">{t.comment}</div>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
