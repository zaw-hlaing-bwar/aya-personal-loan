import type { CategoryBin, FactDef, ProductParams, RangeBin, ScorecardAttr } from '../../lib/configTypes';
import { GRADES, KIND_VALUES } from '../../lib/configTypes';
import { num } from '../../lib/format';
import { ErrFn, Field, FieldError, MultiCheck, NumInput, RowButtons, move } from './fields';
import { FactSelect, Update } from './RulesEditor';

const maxPoints = (a: ScorecardAttr) =>
  Math.max(a.nullPoints ?? 0, a.type === 'category' ? a.defaultPoints ?? 0 : -Infinity, ...(a.bins ?? []).map((b) => b.points));
const minPoints = (a: ScorecardAttr) =>
  Math.min(a.nullPoints ?? 0, a.type === 'category' ? a.defaultPoints ?? 0 : Infinity, ...(a.bins ?? []).map((b) => b.points));

export function ScorecardEditor({ sc, update, facts, err, errsUnder }: {
  sc: ProductParams['scorecard'];
  update: Update;
  facts: FactDef[];
  err: ErrFn;
  errsUnder: (prefix: string) => string[];
}) {
  const factBy = new Map(facts.map((f) => [f.key, f]));
  const editAttr = (i: number, fn: (a: ScorecardAttr) => void) => update((d) => fn(d.scorecard.attributes[i]));
  const attributes = sc.attributes ?? [];
  const cutoffs = sc.gradeCutoffs ?? [];
  const best = (sc.baseScore ?? 0) + attributes.reduce((s, a) => s + maxPoints(a), 0);
  const worst = (sc.baseScore ?? 0) + attributes.reduce((s, a) => s + minPoints(a), 0);

  return (
    <>
      <div className="form-grid">
        <Field label="Scorecard version" hint="Recorded on every assessment" err={err('scorecard.version')}>
          <input value={sc.version} onChange={(e) => update((d) => { d.scorecard.version = e.target.value; })} />
        </Field>
        <Field label="Base score" err={err('scorecard.baseScore')}>
          <NumInput value={sc.baseScore} onChange={(v) => update((d) => { d.scorecard.baseScore = v ?? 0; })} />
        </Field>
        <Field label="Possible score range">
          <div className="static">{num(worst)} to {num(best)}</div>
        </Field>
      </div>

      <h3>Grade cut-offs</h3>
      <p className="small muted">From best to worst. A customer gets the first grade whose minimum score they reach; the last grade should catch everyone else.</p>
      <FieldError msg={err('scorecard.gradeCutoffs')} />
      <table className="edit-table" style={{ maxWidth: 520 }}>
        <thead><tr><th>Grade</th><th>Minimum score</th><th /></tr></thead>
        <tbody>
          {cutoffs.map((c, i) => (
            <tr key={i}>
              <td>
                <select aria-label="Grade" value={c.grade} onChange={(e) => update((d) => { d.scorecard.gradeCutoffs[i].grade = e.target.value as typeof c.grade; })}>
                  {GRADES.map((g) => <option key={g}>{g}</option>)}
                </select>
              </td>
              <td>
                <NumInput ariaLabel={`Minimum score for ${c.grade}`} value={c.minScore} group invalid={!!err(`scorecard.gradeCutoffs.${i}`)} onChange={(v) => update((d) => { d.scorecard.gradeCutoffs[i].minScore = v ?? 0; })} />
                <FieldError msg={err(`scorecard.gradeCutoffs.${i}`)} />
              </td>
              <td><RowButtons what={`grade ${c.grade}`} onRemove={() => update((d) => { d.scorecard.gradeCutoffs.splice(i, 1); })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="actions" style={{ marginTop: 8 }}>
        <button type="button" onClick={() => update((d) => { d.scorecard.gradeCutoffs.push({ grade: 'E', minScore: -1_000_000 }); })}>+ Add grade</button>
      </div>

      <h3>Attributes ({attributes.length})</h3>
      {attributes.map((a, i) => {
        const p = `scorecard.attributes.${i}`;
        const fact = factBy.get(a.fact);
        const options = fact ? KIND_VALUES[fact.kind] : undefined;
        const errs = errsUnder(p);
        return (
          <div className="sub-card" key={i}>
            <div className="sub-head">
              <b>{a.label || a.code}</b>
              <span className="small muted">up to {num(maxPoints(a))} points</span>
              <RowButtons what={`attribute ${a.code}`} onRemove={() => update((d) => { d.scorecard.attributes.splice(i, 1); })}
                onUp={i > 0 ? () => update((d) => move(d.scorecard.attributes, i, -1)) : null}
                onDown={i < attributes.length - 1 ? () => update((d) => move(d.scorecard.attributes, i, 1)) : null} />
            </div>
            {errs.map((m, k) => <FieldError key={k} msg={m} />)}
            <div className="form-grid cols-4">
              <Field label="Code"><input className="mono" value={a.code} onChange={(e) => editAttr(i, (x) => { x.code = e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'); })} /></Field>
              <Field label="Name"><input value={a.label} onChange={(e) => editAttr(i, (x) => { x.label = e.target.value; })} /></Field>
              <Field label="Data field" err={err(`${p}.fact`)}>
                <FactSelect facts={facts} value={a.fact} allowReview={false} invalid={!!err(`${p}.fact`)} onChange={(k) => editAttr(i, (x) => {
                  x.fact = k;
                  const f = factBy.get(k);
                  if (f?.kind !== 'number' && x.type === 'range') Object.assign(x, { type: 'category', defaultPoints: 0, bins: [{ values: [], points: 0 }] });
                })} />
              </Field>
              <Field label="Scored by" err={err(`${p}.type`)}>
                <select value={a.type} onChange={(e) => editAttr(i, (x) => {
                  if (e.target.value === x.type) return;
                  if (e.target.value === 'range') Object.assign(x, { type: 'range', bins: [{ max: null, min: null, points: 0 }] });
                  else Object.assign(x, { type: 'category', defaultPoints: 0, bins: [{ values: [], points: 0 }] });
                })}>
                  <option value="range" disabled={fact?.kind !== 'number'}>Ranges</option>
                  <option value="category">Categories</option>
                </select>
              </Field>
              <Field label="Points when no data" hint="e.g. new-to-bank customers">
                <NumInput value={a.nullPoints} onChange={(v) => editAttr(i, (x) => { x.nullPoints = v ?? 0; })} />
              </Field>
              {a.type === 'category' && (
                <Field label="Points for any other value">
                  <NumInput value={a.defaultPoints} onChange={(v) => editAttr(i, (x) => { if (x.type === 'category') x.defaultPoints = v ?? 0; })} />
                </Field>
              )}
            </div>
            <table className="edit-table" style={{ marginTop: 8 }}>
              <thead>
                <tr>
                  {a.type === 'range' ? <><th>From (included)</th><th>To (not included)</th></> : <th>Values</th>}
                  <th>Points</th><th>Note</th><th />
                </tr>
              </thead>
              <tbody>
                {(a.bins ?? []).map((b, j) => (
                  <tr key={j}>
                    {a.type === 'range' ? (
                      <>
                        <td><NumInput ariaLabel="From" nullable group placeholder="no minimum" value={(b as RangeBin).min ?? null} onChange={(v) => editAttr(i, (x) => { (x.bins[j] as RangeBin).min = v; })} /></td>
                        <td>
                          <NumInput ariaLabel="To" nullable group placeholder="no maximum" invalid={!!err(`${p}.bins.${j}.max`)} value={(b as RangeBin).max ?? null} onChange={(v) => editAttr(i, (x) => { (x.bins[j] as RangeBin).max = v; })} />
                          <FieldError msg={err(`${p}.bins.${j}.max`)} />
                        </td>
                      </>
                    ) : (
                      <td>
                        {options ? (
                          <MultiCheck options={options} value={((b as CategoryBin).values ?? []).map(String)} onChange={(v) => editAttr(i, (x) => { (x.bins[j] as CategoryBin).values = v; })} labels={fact?.kind === 'employerTier'} />
                        ) : fact?.kind === 'boolean' ? (
                          <MultiCheck options={['true', 'false'] as const} value={((b as CategoryBin).values ?? []).map(String)} onChange={(v) => editAttr(i, (x) => { (x.bins[j] as CategoryBin).values = v.map((s) => s === 'true'); })} />
                        ) : (
                          <input aria-label="Values, separated by commas" value={((b as CategoryBin).values ?? []).join(', ')} onChange={(e) => editAttr(i, (x) => { (x.bins[j] as CategoryBin).values = e.target.value.split(',').map((s) => s.trim()).filter(Boolean); })} />
                        )}
                        <FieldError msg={err(`${p}.bins.${j}.values`)} />
                      </td>
                    )}
                    <td><NumInput ariaLabel="Points" value={b.points} width={90} onChange={(v) => editAttr(i, (x) => { x.bins[j].points = v ?? 0; })} /></td>
                    <td><input aria-label="Note" value={b.label ?? ''} onChange={(e) => editAttr(i, (x) => { x.bins[j].label = e.target.value || undefined; })} /></td>
                    <td><RowButtons what="band" onRemove={() => editAttr(i, (x) => { x.bins.splice(j, 1); })} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="actions" style={{ marginTop: 6 }}>
              <button type="button" className="small" onClick={() => editAttr(i, (x) => {
                if (x.type === 'range') x.bins.push({ min: x.bins[x.bins.length - 1]?.max ?? null, max: null, points: 0 });
                else x.bins.push({ values: [], points: 0 });
              })}>+ Add band</button>
            </div>
          </div>
        );
      })}
      <button type="button" onClick={() => update((d) => {
        d.scorecard.attributes.push({ code: `ATTR_${d.scorecard.attributes.length + 1}`, label: 'New attribute', fact: 'applicant.age', type: 'range', nullPoints: 0, bins: [{ min: null, max: null, points: 0 }] });
      })}>+ Add attribute</button>
    </>
  );
}
