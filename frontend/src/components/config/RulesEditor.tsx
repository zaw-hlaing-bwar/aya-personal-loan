import type { FactDef, Operator, ProductParams, RuleCfg, Scalar } from '../../lib/configTypes';
import { KIND_VALUES, SEGMENTS } from '../../lib/configTypes';
import { label as nice } from '../../lib/format';
import { ErrFn, FieldError, MultiCheck, NumInput, RowButtons, move } from './fields';

export type Update = (fn: (d: ProductParams) => void) => void;

const OP_LABEL: Record<Operator, string> = {
  eq: 'is', neq: 'is not', gt: '>', gte: '≥', lt: '<', lte: '≤', in: 'is one of', notIn: 'is not one of',
};
const isList = (op: Operator) => op === 'in' || op === 'notIn';

function opsFor(f: FactDef | undefined): Operator[] {
  if (!f || f.kind === 'number') return ['gte', 'gt', 'lte', 'lt', 'eq', 'neq'];
  if (f.kind === 'boolean') return ['eq', 'neq'];
  return ['eq', 'neq', 'in', 'notIn'];
}

function defaultValue(f: FactDef | undefined, op: Operator): Scalar | Scalar[] {
  if (isList(op)) return [];
  if (!f || f.kind === 'number') return 0;
  if (f.kind === 'boolean') return false;
  return KIND_VALUES[f.kind]?.[0] ?? '';
}

const GROUPS: [string, string][] = [
  ['segment', 'Application'], ['requestedLimit', 'Application'], ['applicant.', 'Applicant'], ['income.', 'Income'],
  ['employer.', 'Employer'], ['screening.', 'Screening'], ['guarantor.', 'Guarantors'], ['cbs.', 'Bank history'],
  ['review.', 'Review only'],
];
const groupOf = (key: string) => GROUPS.find(([p]) => key === p || key.startsWith(p))?.[1] ?? 'Other';

/** Data-field picker grouped by source. Review-only fields appear only where allowed. */
export function FactSelect({ facts, value, onChange, allowReview, numericOnly, invalid, ariaLabel }: {
  facts: FactDef[];
  value: string;
  onChange: (key: string) => void;
  allowReview: boolean;
  numericOnly?: boolean;
  invalid?: boolean;
  ariaLabel?: string;
}) {
  const usable = facts.filter((f) => (allowReview || f.scope === 'application') && (!numericOnly || f.kind === 'number'));
  const groups = [...new Set(usable.map((f) => groupOf(f.key)))];
  const known = usable.some((f) => f.key === value);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={invalid ? 'invalid' : undefined} aria-label={ariaLabel}>
      {!known && <option value={value}>{value || 'Choose…'} (not available)</option>}
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {usable.filter((f) => groupOf(f.key) === g).map((f) => (
            <option key={f.key} value={f.key}>{f.label}{f.unit ? ` (${f.unit})` : ''}</option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/** Editor for a rule's value, shaped by the data field's kind and the operator. */
export function ValueInput({ fact, op, value, onChange, invalid }: {
  fact: FactDef | undefined;
  op: Operator;
  value: Scalar | Scalar[];
  onChange: (v: Scalar | Scalar[]) => void;
  invalid?: boolean;
}) {
  const options = fact ? KIND_VALUES[fact.kind] : undefined;
  if (isList(op)) {
    const list = Array.isArray(value) ? value : [value];
    if (options) return <MultiCheck options={options} value={list.map(String)} onChange={onChange} ariaLabel="Values" labels={fact?.kind === 'employerTier'} />;
    return (
      <input
        aria-label="Values, separated by commas"
        className={invalid ? 'invalid' : undefined}
        value={list.join(', ')}
        onChange={(e) => {
          const parts = e.target.value.split(',').map((s) => s.trim()).filter(Boolean);
          onChange(fact?.kind === 'number' ? parts.map(Number) : parts);
        }}
      />
    );
  }
  const v = Array.isArray(value) ? value[0] ?? null : value;
  if (!fact || fact.kind === 'number') {
    return <NumInput value={typeof v === 'number' ? v : null} onChange={(n) => onChange(n ?? 0)} group invalid={invalid} width={120} ariaLabel="Value" />;
  }
  if (fact.kind === 'boolean') {
    return (
      <select aria-label="Value" value={String(v)} onChange={(e) => onChange(e.target.value === 'true')} className={invalid ? 'invalid' : undefined}>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
    );
  }
  if (options) {
    return (
      <select aria-label="Value" value={String(v)} onChange={(e) => onChange(e.target.value)} className={invalid ? 'invalid' : undefined}>
        {!options.includes(String(v)) && <option value={String(v)}>{String(v)}</option>}
        {options.map((o) => <option key={o} value={o}>{nice(o)}</option>)}
      </select>
    );
  }
  return <input aria-label="Value" value={String(v ?? '')} onChange={(e) => onChange(e.target.value)} className={invalid ? 'invalid' : undefined} />;
}

/**
 * Editable rule table. Used for policy rules (KNOCKOUT/REFER) and review rules (FREEZE/REVIEW).
 * `prefix` is where the rules live in the configuration (rules or review.rules).
 */
export function RulesEditor({ rules, prefix, update, facts, err, errsUnder, severities, allowReview }: {
  rules: RuleCfg[];
  prefix: 'rules' | 'review.rules';
  update: Update;
  facts: FactDef[];
  err: ErrFn;
  errsUnder: (prefix: string) => string[];
  severities: [string, string][];
  allowReview: boolean;
}) {
  const factBy = new Map(facts.map((f) => [f.key, f]));
  const list = (d: ProductParams) => (prefix === 'rules' ? d.rules : d.review.rules);
  const edit = (i: number, fn: (r: RuleCfg) => void) => update((d) => fn(list(d)[i]));

  return (
    <>
      <table className="edit-table">
        <thead>
          <tr>
            <th style={{ width: 34 }} title="On">On</th>
            <th style={{ width: 150 }}>Code</th>
            <th>Description</th>
            <th>Check</th>
            <th style={{ width: 120 }}>If it fails</th>
            <th style={{ width: 120 }}>Applies to</th>
            <th style={{ width: 90 }} />
          </tr>
        </thead>
        <tbody>
          {rules.map((r, i) => {
            const p = `${prefix}.${i}`;
            const fact = factBy.get(r.fact);
            const rowErrs = errsUnder(p);
            return (
              <tr key={i} className={r.enabled ? undefined : 'off'}>
                <td><input type="checkbox" aria-label={`Rule ${r.code} on`} checked={r.enabled} onChange={(e) => edit(i, (x) => { x.enabled = e.target.checked; })} /></td>
                <td>
                  <input aria-label="Rule code" className={err(`${p}.code`) ? 'invalid mono' : 'mono'} value={r.code} onChange={(e) => edit(i, (x) => { x.code = e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'); })} style={{ width: '100%' }} />
                </td>
                <td>
                  <input aria-label="Description" className={err(`${p}.description`) ? 'invalid' : undefined} value={r.description} onChange={(e) => edit(i, (x) => { x.description = e.target.value; })} style={{ width: '100%' }} />
                  {rowErrs.length > 0 && <div>{rowErrs.map((m, k) => <FieldError key={k} msg={m} />)}</div>}
                </td>
                <td>
                  <div className="rule-check">
                    <FactSelect
                      facts={facts}
                      value={r.fact}
                      allowReview={allowReview}
                      invalid={!!err(`${p}.fact`)}
                      ariaLabel="Data field"
                      onChange={(key) => edit(i, (x) => {
                        const f = factBy.get(key);
                        x.fact = key;
                        if (!opsFor(f).includes(x.operator)) x.operator = opsFor(f)[0];
                        x.value = defaultValue(f, x.operator);
                      })}
                    />
                    <select
                      aria-label="Comparison"
                      value={r.operator}
                      className={err(`${p}.operator`) ? 'invalid' : undefined}
                      onChange={(e) => edit(i, (x) => {
                        const op = e.target.value as Operator;
                        if (isList(op) !== isList(x.operator)) x.value = isList(op) ? (Array.isArray(x.value) ? x.value : [x.value]) : (Array.isArray(x.value) ? x.value[0] ?? defaultValue(fact, op) : x.value);
                        x.operator = op;
                      })}
                    >
                      {opsFor(fact).map((o) => <option key={o} value={o}>{OP_LABEL[o]}</option>)}
                    </select>
                    <ValueInput fact={fact} op={r.operator} value={r.value} invalid={!!err(`${p}.value`)} onChange={(v) => edit(i, (x) => { x.value = v; })} />
                  </div>
                  {fact?.note && <div className="small muted">{fact.note}</div>}
                </td>
                <td>
                  <select aria-label="If it fails" value={r.severity} onChange={(e) => edit(i, (x) => { x.severity = e.target.value; })}>
                    {severities.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </td>
                <td>
                  <MultiCheck
                    options={SEGMENTS}
                    value={r.segments?.length ? r.segments : []}
                    ariaLabel="Segments"
                    onChange={(v) => edit(i, (x) => { if (v.length) x.segments = v; else delete x.segments; })}
                  />
                  {!r.segments?.length && <div className="small muted">All segments</div>}
                </td>
                <td>
                  <RowButtons what={`rule ${r.code}`} onRemove={() => update((d) => { list(d).splice(i, 1); })}
                    onUp={i > 0 ? () => update((d) => move(list(d), i, -1)) : null}
                    onDown={i < rules.length - 1 ? () => update((d) => move(list(d), i, 1)) : null} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="actions" style={{ marginTop: 10 }}>
        <button
          type="button"
          onClick={() => update((d) => {
            const n = list(d).length + 1;
            list(d).push({
              code: `${prefix === 'rules' ? 'NEW_RULE' : 'REV_NEW_RULE'}_${n}`,
              description: '',
              fact: 'applicant.age',
              operator: 'gte',
              value: 0,
              severity: severities[severities.length - 1][0],
              enabled: true,
            });
          })}
        >
          + Add rule
        </button>
      </div>
    </>
  );
}
