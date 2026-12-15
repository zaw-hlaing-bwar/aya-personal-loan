import type { Change } from '../../lib/diff';
import { label as nice } from '../../lib/format';

/** Before/after table, grouped by section. Also used on the change request page. */
export function ChangeTable({ changes }: { changes: Change[] }) {
  if (changes.length === 0) return <p className="muted">No differences.</p>;
  return (
    <table>
      <thead><tr><th>Section</th><th>Field</th><th>Before</th><th>After</th></tr></thead>
      <tbody>
        {changes.map((c) => (
          <tr key={c.path}>
            <td className="small">{c.section || nice(c.path.split(/[.[]/)[0])}</td>
            <td className="mono small">{c.path}</td>
            <td className="mono small" style={{ color: 'var(--bad)' }}>{c.before ?? <span className="muted">(none)</span>}</td>
            <td className="mono small" style={{ color: 'var(--ok)' }}>{c.after ?? <span className="muted">(removed)</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
