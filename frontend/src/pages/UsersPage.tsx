import { useState } from 'react';
import { api, errorText } from '../lib/api';
import { label } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { Alert, Badge, Card, Loading, Modal } from '../components/ui';

interface U { _id: string; username: string; fullName: string; roles: string[]; branchCode?: string; active: boolean }
const ROLES = ['ADMIN', 'BRANCH_OFFICER', 'BRANCH_MANAGER', 'CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE', 'RISK_ADMIN'];

export function UsersPage() {
  const list = useAsync(() => api.get<U[]>('/users'), []);
  const [draft, setDraft] = useState<(Partial<U> & { password?: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!draft) return;
    setError(null);
    try {
      if (draft._id) {
        await api.patch(`/users/${draft._id}`, { fullName: draft.fullName, roles: draft.roles, branchCode: draft.branchCode, active: draft.active, password: draft.password || undefined });
      } else {
        await api.post('/users', { username: draft.username, fullName: draft.fullName, roles: draft.roles, branchCode: draft.branchCode, password: draft.password });
      }
      setDraft(null);
      void list.reload();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <>
      <div className="page-head">
        <div><h1>Users</h1><div className="muted">Roles decide which approval steps a user can act on.</div></div>
        <button className="primary" onClick={() => { setDraft({ roles: [], active: true }); setError(null); }}>New user</button>
      </div>
      <Card>
        {list.loading && !list.data ? <Loading /> : (
          <table>
            <thead><tr><th>Username</th><th>Name</th><th>Roles</th><th>Branch</th><th>Status</th><th /></tr></thead>
            <tbody>
              {list.data?.map((u) => (
                <tr key={u._id}>
                  <td className="mono">{u.username}</td><td>{u.fullName}</td><td className="small">{u.roles.map(label).join(', ')}</td>
                  <td>{u.branchCode}</td><td><Badge value={u.active ? 'ACTIVE' : 'INACTIVE'} tone={u.active ? 'ok' : ''} /></td>
                  <td className="right"><button className="small" onClick={() => { setDraft({ ...u }); setError(null); }}>Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {draft && (
        <Modal title={draft._id ? `Edit ${draft.username}` : 'New user'} onClose={() => setDraft(null)}>
          <Alert>{error}</Alert>
          <div className="form-grid">
            <label className="field">Username<input value={draft.username ?? ''} disabled={!!draft._id} onChange={(e) => setDraft({ ...draft, username: e.target.value })} /></label>
            <label className="field">Full name<input value={draft.fullName ?? ''} onChange={(e) => setDraft({ ...draft, fullName: e.target.value })} /></label>
            <label className="field">Branch code<input value={draft.branchCode ?? ''} onChange={(e) => setDraft({ ...draft, branchCode: e.target.value })} /></label>
            <label className="field span-2">{draft._id ? 'New password (leave blank to keep)' : 'Password'} — at least 10 characters with a letter and a digit
              <input type="password" value={draft.password ?? ''} onChange={(e) => setDraft({ ...draft, password: e.target.value })} autoComplete="new-password" /></label>
            {draft._id && <label className="field inline" style={{ marginTop: 22 }}><input type="checkbox" checked={!!draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} /> Active</label>}
            <div className="span-3">
              <div className="small muted" style={{ marginBottom: 6 }}>Roles</div>
              <div className="actions">
                {ROLES.map((r) => (
                  <label key={r} className="field inline">
                    <input type="checkbox" checked={draft.roles?.includes(r) ?? false}
                      onChange={(e) => setDraft({ ...draft, roles: e.target.checked ? [...(draft.roles ?? []), r] : (draft.roles ?? []).filter((x) => x !== r) })} />
                    {label(r)}
                  </label>
                ))}
              </div>
            </div>
          </div>
          <div className="actions" style={{ marginTop: 14 }}>
            <button className="primary" onClick={save}>Save</button>
            <button onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </Modal>
      )}
    </>
  );
}
