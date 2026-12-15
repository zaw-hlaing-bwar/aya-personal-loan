import { useState } from 'react';
import type { ConditionCfg, FactDef, Operator, ProductParams, RuleCfg, Scalar } from '../../lib/configTypes';
import { SEGMENTS, factValues } from '../../lib/configTypes';
import { label as nice } from '../../lib/format';
import { ErrFn, FieldError, ListInput, MultiCheck, NumInput, RowButtons, move } from './fields';

export type Update = (fn: (d: ProductParams) => void) => void;


const OP_LABEL: Record<Operator, string> = {
  eq: 'is', neq: 'is not', gt: '>', gte: '≥', lt: '<', lte: '≤', in: 'is one of', notIn: 'is not one of', between: 'is between',
};
const isList = (op: Operator) => op === 'in' || op === 'notIn';

function opsFor(f: FactDef | undefined): Operator[] {
  if (!f || f.kind === 'number') return ['gte', 'gt', 'lte', 'lt', 'eq', 'neq', 'between'];
  if (f.kind === 'boolean') return ['eq', 'neq'];
  return ['eq', 'neq', 'in', 'notIn'];
}

function defaultValue(f: FactDef | undefined, op: Operator): Scalar | Scalar[] {
  if (isList(op)) return [];
  if (op === 'between') return [0, 0];
  if (!f || f.kind === 'number') return 0;
  if (f.kind === 'boolean') return false;
  return factValues(f)?.[0] ?? '';
}

const GROUPS: [string, string][] = [
  ['segment', 'Application'], ['requestedLimit', 'Application'], ['applicant.', 'Applicant'], ['income.', 'Income'],
  ['employer.', 'Employer'], ['employment.', 'Employment'], ['payroll.', 'Payroll'], ['loan.', 'This loan'], ['loans.', 'Existing AYA loans'],
  ['documents.', 'Documents'], ['screening.', 'Screening'], ['guarantor.', 'Guarantors'], ['cbs.', 'Bank history'],
  ['review.', 'Review only'],
];
/** A starting check on a data field: its first comparison and a neutral value. */
export function newCondition(f: FactDef): ConditionCfg {
  const operator = opsFor(f)[0];
  return { fact: f.key, operator, value: defaultValue(f, operator) };
}

const groupOf = (f: FactDef) => f.group ?? GROUPS.find(([p]) => f.key === p || f.key.startsWith(p))?.[1] ?? 'Other';

/** A check in words, e.g. "Proposed limit ≤ 5,000,000". */
export function conditionText(c: ConditionCfg, factBy: Map<string, FactDef>) {
  const v = Array.isArray(c.value) ? (c.operator === 'between' ? c.value.join(' and ') : c.value.map((x) => nice(String(x))).join(', ')) : typeof c.value === 'boolean' ? (c.value ? 'Yes' : 'No') : typeof c.value === 'number' ? c.value.toLocaleString('en-US') : factBy.get(c.fact)?.values ? nice(String(c.value)) : String(c.value);
  return `${factBy.get(c.fact)?.label ?? c.fact} ${OP_LABEL[c.operator] ?? c.operator} ${v}`;
}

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
  const groups = [...new Set(usable.map(groupOf))];
  const known = usable.some((f) => f.key === value);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={invalid ? 'invalid' : undefined} aria-label={ariaLabel}>
      {!known && <option value={value}>{value || 'Choose…'} (not available)</option>}
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {usable.filter((f) => groupOf(f) === g).map((f) => (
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
  const options = factValues(fact);
  if (op === 'between') {
    const pair = Array.isArray(value) ? value : [value, value];
    const at = (k: number) => (typeof pair[k] === 'number' ? (pair[k] as number) : null);
    return (
      <>
        <NumInput value={at(0)} onChange={(n) => onChange([n ?? 0, at(1) ?? 0])} group invalid={invalid} width={100} ariaLabel="From" />
        <span className="small muted">and</span>
        <NumInput value={at(1)} onChange={(n) => onChange([at(0) ?? 0, n ?? 0])} group invalid={invalid} width={100} ariaLabel="To" />
      </>
    );
  }
  if (isList(op)) {
    const list = Array.isArray(value) ? value : [value];
    if (options) return <MultiCheck options={options} value={list.map(String)} onChange={onChange} ariaLabel="Values" labels={!!fact?.values || fact?.kind === 'employerTier' || fact?.kind === 'employmentType'} />;
    return <ListInput ariaLabel="Values, separated by commas" placeholder="Values, separated by commas" value={list} numeric={fact?.kind === 'number'} invalid={invalid} onChange={onChange} />;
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

/** The three controls of one check: data field, comparison, value. Used for a rule's check, its conditions and workflow route conditions. */
export function CheckEditor({ c, edit, facts, allowReview, err, path }: {
  c: ConditionCfg;
  edit: (fn: (x: ConditionCfg) => void) => void;
  facts: FactDef[];
  allowReview: boolean;
  err: ErrFn;
  path: string;
}) {
  const factBy = new Map(facts.map((f) => [f.key, f]));
  const fact = factBy.get(c.fact);
  const op = c.operator;
  return (
    <>
      <FactSelect
        facts={facts}
        value={c.fact}
        allowReview={allowReview}
        invalid={!!err(`${path}.fact`)}
        ariaLabel="Data field"
        onChange={(key) => edit((x) => {
          const f = factBy.get(key);
          x.fact = key;
          if (!opsFor(f).includes(x.operator)) x.operator = opsFor(f)[0];
          x.value = defaultValue(f, x.operator);
        })}
      />
      <select
        aria-label="Comparison"
        value={op}
        className={err(`${path}.operator`) ? 'invalid' : undefined}
        onChange={(e) => edit((x) => {
          const next = e.target.value as Operator;
          const prev = x.operator;
          if (next === 'between' || prev === 'between') { if (next !== prev) x.value = defaultValue(fact, next); }
          else if (isList(next) !== isList(prev)) x.value = isList(next) ? (Array.isArray(x.value) ? x.value : [x.value]) : (Array.isArray(x.value) ? x.value[0] ?? defaultValue(fact, next) : x.value);
          x.operator = next;
        })}
      >
        {!opsFor(fact).includes(op) && <option value={op}>{OP_LABEL[op] ?? op}</option>}
        {opsFor(fact).map((o) => <option key={o} value={o}>{OP_LABEL[o]}</option>)}
      </select>
      <ValueInput fact={fact} op={op} value={c.value} invalid={!!err(`${path}.value`)} onChange={(v) => edit((x) => { x.value = v; })} />
    </>
  );
}

/**
 * Editable rule list. Used for policy rules (KNOCKOUT/REFER) and review rules (FREEZE/REVIEW).
 * `prefix` is where the rules live in the configuration (rules or review.rules).
 * Each rule is one row; "Details" opens everything else the rule has: its check, the conditions
 * under which it is checked, the segments, and (policy rules) the reject code and customer messages.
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
  const [open, setOpen] = useState<Set<number>>(new Set());
  const factBy = new Map(facts.map((f) => [f.key, f]));
  const policy = prefix === 'rules';
  const list = (d: ProductParams): RuleCfg[] => (policy ? d.rules : d.review?.rules) ?? [];
  const condText = (c: ConditionCfg) => conditionText(c, factBy);
  const edit = (i: number, fn: (r: RuleCfg) => void) => update((d) => fn(list(d)[i]));
  const toggle = (i: number) => setOpen((s) => {
    const n = new Set(s);
    if (!n.delete(i)) n.add(i);
    return n;
  });
  /** Row positions change when a rule is moved or removed, so close the open details. */
  const reorder = (fn: (d: ProductParams) => void) => { setOpen(new Set()); update(fn); };
  /** An optional text: an empty box removes the setting. */
  const setText = (i: number, key: 'rejectCode' | 'messageEn' | 'messageMy', v: string) =>
    edit(i, (x) => { if (v) x[key] = v; else delete x[key]; });

  return (
    <>
      {(rules ?? []).map((r, i) => {
        const p = `${prefix}.${i}`;
        const fact = factBy.get(r.fact);
        const when = r.when ?? [];
        const rowErrs = errsUnder(p);
        const isOpen = open.has(i);
        return (
          <div key={i} className={`rule-card${r.enabled ? '' : ' off'}`}>
            <div className="rule-head">
              <input type="checkbox" aria-label={`Rule ${r.code} on`} title="On" checked={r.enabled} onChange={(e) => edit(i, (x) => { x.enabled = e.target.checked; })} />
              <input aria-label="Rule code" className={err(`${p}.code`) ? 'invalid mono' : 'mono'} value={r.code} onChange={(e) => edit(i, (x) => { x.code = e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'); })} />
              <input aria-label="Description" placeholder="What the rule checks, in plain words" className={err(`${p}.description`) ? 'invalid' : undefined} value={r.description} onChange={(e) => edit(i, (x) => { x.description = e.target.value; })} />
              <select aria-label="If it fails" value={r.severity} onChange={(e) => edit(i, (x) => { x.severity = e.target.value; })}>
                {severities.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <button type="button" className="small" aria-expanded={isOpen} onClick={() => toggle(i)}>{isOpen ? 'Hide details' : 'Details'}</button>
              <RowButtons what={`rule ${r.code}`} onRemove={() => reorder((d) => { list(d).splice(i, 1); })}
                onUp={i > 0 ? () => reorder((d) => move(list(d), i, -1)) : null}
                onDown={i < (rules ?? []).length - 1 ? () => reorder((d) => move(list(d), i, 1)) : null} />
            </div>
            {!isOpen && (
              <div className="rule-sum">
                {condText(r)}
                {when.length > 0 && <> · only when {when.map(condText).join(' and ')}</>}
                {r.segments?.length ? <> · {r.segments.join(', ')} only</> : null}
                {policy && r.rejectCode && <> · reject code <span className="mono">{r.rejectCode}</span></>}
              </div>
            )}
            {rowErrs.length > 0 && <div className="rule-sum">{rowErrs.map((m, k) => <FieldError key={k} msg={m} />)}</div>}
            {isOpen && (
              <div className="rule-body">
                <div>
                  <div className="lbl">The rule passes when</div>
                  <div className="rule-check">
                    <CheckEditor c={r as ConditionCfg} edit={(fn) => edit(i, fn)} facts={facts} allowReview={allowReview} err={err} path={p} />
                  </div>
                  {fact?.note && <div className="small muted">{fact.note}</div>}
                </div>
                <div>
                  <div className="lbl">Only checked when {when.length === 0 && <span className="muted">(no condition: the rule is always checked)</span>}</div>
                  {when.map((c, j) => (
                    <div className="rule-check" key={j}>
                      <CheckEditor c={c} edit={(fn) => edit(i, (x) => fn(x.when![j]))} facts={facts} allowReview={allowReview} err={err} path={`${p}.when.${j}`} />
                      <button type="button" className="small danger" aria-label={`Remove condition ${j + 1}`} onClick={() => edit(i, (x) => { x.when!.splice(j, 1); if (!x.when!.length) delete x.when; })}>Remove</button>
                    </div>
                  ))}
                  <button type="button" className="small" onClick={() => edit(i, (x) => { (x.when ??= []).push({ fact: 'segment', operator: 'eq', value: 'PAYROLL' }); })}>+ Add condition</button>
                </div>
                <div>
                  <div className="lbl">Applies to {!r.segments?.length && <span className="muted">(all segments)</span>}</div>
                  <MultiCheck
                    options={SEGMENTS}
                    value={r.segments?.length ? r.segments : []}
                    ariaLabel="Segments"
                    onChange={(v) => edit(i, (x) => { if (v.length) x.segments = v; else delete x.segments; })}
                  />
                </div>
                {policy && (
                  <div className="form-grid">
                    <label className={`field${err(`${p}.rejectCode`) ? ' has-error' : ''}`}>
                      Reject code
                      <input className={err(`${p}.rejectCode`) ? 'invalid mono' : 'mono'} value={r.rejectCode ?? ''} placeholder="e.g. R01"
                        onChange={(e) => setText(i, 'rejectCode', e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'))} />
                      <span className="small muted">Told to the channel and the customer when the rule fails. Rules may share a code.</span>
                    </label>
                    <label className="field span-2">
                      Message to the customer (English)
                      <textarea value={r.messageEn ?? ''} onChange={(e) => setText(i, 'messageEn', e.target.value)} />
                    </label>
                    <span />
                    <label className="field span-2">
                      Message to the customer (Myanmar)
                      <textarea lang="my" value={r.messageMy ?? ''} onChange={(e) => setText(i, 'messageMy', e.target.value)} />
                    </label>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
      <div className="actions" style={{ marginTop: 10 }}>
        <button
          type="button"
          onClick={() => {
            setOpen(new Set([(rules ?? []).length]));
            update((d) => {
              const n = list(d).length + 1;
              list(d).push({
                code: `${policy ? 'NEW_RULE' : 'REV_NEW_RULE'}_${n}`,
                description: '',
                fact: 'applicant.age',
                operator: 'gte',
                value: 0,
                severity: severities[severities.length - 1][0],
                enabled: true,
              });
            });
          }}
        >
          + Add rule
        </button>
      </div>
    </>
  );
}
