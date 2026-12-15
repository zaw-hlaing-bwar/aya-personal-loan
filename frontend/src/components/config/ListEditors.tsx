import type { ProductParams } from '../../lib/configTypes';
import { APPROVER_ROLES, SEGMENTS } from '../../lib/configTypes';
import { label as nice, mmk } from '../../lib/format';
import { ErrFn, FieldError, ListInput, MultiCheck, NumInput, RowButtons, Toggle, move } from './fields';
import type { Update } from './RulesEditor';

export function ApprovalEditor({ approval, update, err, errsUnder, roles }: {
  approval: ProductParams['approval'];
  update: Update;
  err: ErrFn;
  errsUnder: (prefix: string) => string[];
  roles: string[];
}) {
  const roleOptions = roles.length ? roles : [...APPROVER_ROLES];
  // The approval chain is no longer part of the product settings; show nothing when it is absent.
  if (!approval) return <div className="empty">The approval chain is not part of the product settings.</div>;
  const tiers = approval.tiers ?? [];
  return (
    <>
      <Toggle checked={approval.approverCanReduceLimit} onChange={(v) => update((d) => { d.approval.approverCanReduceLimit = v; })}>
        Approvers may lower the recommended limit (never raise it)
      </Toggle>
      <p className="small muted">The recommended limit picks the first tier whose upper amount it does not exceed. The last tier must have no upper amount. The maker can never approve, and one person may act on only one step of an application.</p>
      <FieldError msg={err('approval.tiers')} />
      {tiers.map((t, i) => {
        const p = `approval.tiers.${i}`;
        const last = i === tiers.length - 1;
        const from = i === 0 ? 0 : tiers[i - 1].maxAmount;
        return (
          <div className="sub-card" key={i}>
            <div className="sub-head">
              <input aria-label="Tier name" value={t.name} onChange={(e) => update((d) => { d.approval.tiers[i].name = e.target.value; })} style={{ fontWeight: 600, minWidth: 260 }} />
              <span className="small muted">
                {from === null ? '' : `Above ${mmk(from)}`}{t.maxAmount === null ? '' : `${from ? ' up to ' : 'Up to '}${mmk(t.maxAmount)}`}
              </span>
              <RowButtons what={`tier ${t.name}`} onRemove={() => update((d) => { d.approval.tiers.splice(i, 1); })} />
            </div>
            <div className="actions">
              <label className="field inline">
                Up to
                <NumInput ariaLabel="Up to amount" group value={t.maxAmount} nullable invalid={!!err(`${p}.maxAmount`)} width={160} placeholder="no upper amount"
                  onChange={(v) => update((d) => { d.approval.tiers[i].maxAmount = v; })} />
                MMK
              </label>
              {last && t.maxAmount !== null && (
                <button type="button" className="small" onClick={() => update((d) => { d.approval.tiers[i].maxAmount = null; })}>Make it "no upper amount"</button>
              )}
            </div>
            {errsUnder(p).map((m, k) => <FieldError key={k} msg={m} />)}
            <ol className="step-list">
              {(t.steps ?? []).map((s, j) => (
                <li key={j}>
                  <input aria-label="Step name" value={s.name} onChange={(e) => update((d) => { d.approval.tiers[i].steps[j].name = e.target.value; })} />
                  <select aria-label="Role" value={s.role} onChange={(e) => update((d) => { d.approval.tiers[i].steps[j].role = e.target.value; })}>
                    {!roleOptions.includes(s.role) && <option value={s.role}>{nice(s.role)}</option>}
                    {roleOptions.map((r) => <option key={r} value={r}>{nice(r)}</option>)}
                  </select>
                  <RowButtons what={`step ${s.name}`} onRemove={() => update((d) => { d.approval.tiers[i].steps.splice(j, 1); })}
                    onUp={j > 0 ? () => update((d) => move(d.approval.tiers[i].steps, j, -1)) : null}
                    onDown={j < (t.steps ?? []).length - 1 ? () => update((d) => move(d.approval.tiers[i].steps, j, 1)) : null} />
                </li>
              ))}
            </ol>
            <button type="button" className="small" onClick={() => update((d) => { d.approval.tiers[i].steps.push({ name: 'New step', role: 'CREDIT_MANAGER' }); })}>+ Add step</button>
          </div>
        );
      })}
      <button type="button" onClick={() => update((d) => {
        const ts = d.approval.tiers;
        const lastTier = ts[ts.length - 1];
        // Insert before the open-ended last tier so ordering stays valid.
        const prevMax = ts.length > 1 ? ts[ts.length - 2].maxAmount ?? 0 : 0;
        ts.splice(ts.length - 1, 0, { name: 'New tier', maxAmount: prevMax + 5_000_000, steps: structuredClone(lastTier?.steps ?? [{ name: 'Approval', role: 'CREDIT_MANAGER' }]) });
      })}>+ Add tier</button>
    </>
  );
}

export function DocumentsEditor({ documents, update, err }: { documents: ProductParams['documents']; update: Update; err: ErrFn }) {
  return (
    <>
      <p className="small muted">A document is required for the segments ticked. Untick every segment to keep it optional. "Other names" are what the document is called in imported eligibility data.</p>
      <table className="edit-table">
        <thead><tr><th style={{ width: 150 }}>For</th><th style={{ width: 190 }}>Code</th><th>Name shown to staff</th><th style={{ width: 190 }}>Other names in imported data</th><th style={{ width: 230 }}>Required for</th><th style={{ width: 80 }} /></tr></thead>
        <tbody>
          {(documents ?? []).map((d, i) => (
            <tr key={i}>
              <td>
                <select aria-label="Document for" value={d.owner} onChange={(e) => update((x) => { x.documents[i].owner = e.target.value as 'APPLICANT' | 'GUARANTOR'; })}>
                  <option value="APPLICANT">Applicant</option><option value="GUARANTOR">Each guarantor</option>
                </select>
              </td>
              <td>
                <input aria-label="Document code" className={err(`documents.${i}.type`) ? 'mono invalid' : 'mono'} style={{ width: '100%' }} value={d.type} onChange={(e) => update((x) => { x.documents[i].type = e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'); })} />
                <FieldError msg={err(`documents.${i}.type`)} />
              </td>
              <td><input aria-label="Document name" value={d.label} onChange={(e) => update((x) => { x.documents[i].label = e.target.value; })} style={{ width: '100%' }} /></td>
              <td>
                <ListInput ariaLabel="Other names, separated by commas" placeholder="e.g. nrc, nrc_copy" value={d.aliases ?? []}
                  onChange={(a) => update((x) => { if (a.length) x.documents[i].aliases = a.map(String); else delete x.documents[i].aliases; })} />
              </td>
              <td><MultiCheck options={SEGMENTS} value={d.requiredFor ?? []} ariaLabel="Required for" onChange={(v) => update((x) => { x.documents[i].requiredFor = v; })} /></td>
              <td><RowButtons what={`document ${d.label}`} onRemove={() => update((x) => { x.documents.splice(i, 1); })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="actions" style={{ marginTop: 10 }}>
        <button type="button" onClick={() => update((x) => { x.documents.push({ type: 'NEW_DOCUMENT', label: '', owner: 'APPLICANT', requiredFor: [] }); })}>+ Add document</button>
      </div>
    </>
  );
}
