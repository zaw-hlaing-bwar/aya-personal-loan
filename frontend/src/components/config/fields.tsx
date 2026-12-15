import { ReactNode, useEffect, useState } from 'react';
import { label as nice } from '../../lib/format';

/** Error lookup for one field: exact path match. */
export type ErrFn = (path: string) => string | undefined;

export function FieldError({ msg }: { msg?: string }) {
  return msg ? <span className="field-error">{msg}</span> : null;
}

export function Field({ label, hint, err, children, wide }: { label: ReactNode; hint?: ReactNode; err?: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`field${err ? ' has-error' : ''}${wide ? ' span-2' : ''}`}>
      {label}
      {children}
      {hint && !err && <span className="small muted">{hint}</span>}
      <FieldError msg={err} />
    </label>
  );
}

const fmt = (n: number | null | undefined, group: boolean) =>
  n === null || n === undefined || Number.isNaN(n) ? '' : group ? n.toLocaleString('en-US', { maximumFractionDigits: 6 }) : String(n);

/**
 * Number input that accepts "1,500,000" and keeps what is typed while focused.
 * `group` shows thousands separators; `nullable` lets the box be empty (null).
 */
export function NumInput({
  value, onChange, group, nullable, invalid, width, placeholder, ariaLabel,
}: {
  value: number | null | undefined;
  onChange: (v: number | null) => void;
  group?: boolean;
  nullable?: boolean;
  invalid?: boolean;
  width?: number;
  placeholder?: string;
  ariaLabel?: string;
}) {
  const [text, setText] = useState(fmt(value, !!group));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(fmt(value, !!group));
  }, [value, group, focused]);
  return (
    <input
      inputMode="decimal"
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      className={invalid ? 'invalid' : undefined}
      style={width ? { width } : undefined}
      placeholder={placeholder}
      value={text}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(e) => {
        setText(e.target.value);
        const raw = e.target.value.replace(/,/g, '').trim();
        if (raw === '') onChange(nullable ? null : 0);
        else if (!Number.isNaN(Number(raw)) && raw !== '-') onChange(Number(raw));
      }}
    />
  );
}

/**
 * A list typed as "a, b, c". Keeps what is typed while focused, so a comma or space
 * is not removed before the next value is typed.
 */
export function ListInput({
  value, onChange, numeric, invalid, placeholder, ariaLabel,
}: {
  value: readonly (string | number | boolean | null)[];
  onChange: (v: (string | number)[]) => void;
  numeric?: boolean;
  invalid?: boolean;
  placeholder?: string;
  ariaLabel?: string;
}) {
  const shown = value.join(', ');
  const [text, setText] = useState(shown);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(shown);
  }, [shown, focused]);
  return (
    <input
      aria-label={ariaLabel}
      className={invalid ? 'invalid' : undefined}
      placeholder={placeholder}
      style={{ width: '100%' }}
      value={text}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(e) => {
        setText(e.target.value);
        const parts = e.target.value.split(',').map((t) => t.trim()).filter(Boolean);
        onChange(numeric ? parts.map(Number).filter((n) => !Number.isNaN(n)) : parts);
      }}
    />
  );
}

export function Toggle({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="field inline">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

/** A row of checkboxes for choosing several values (segments, grades, enum values). */
export function MultiCheck<T extends string>({
  options, value, onChange, ariaLabel, labels = false,
}: {
  options: readonly T[];
  value: readonly T[];
  onChange: (v: T[]) => void;
  ariaLabel?: string;
  labels?: boolean;
}) {
  return (
    <span className="multi-check" role="group" aria-label={ariaLabel}>
      {options.map((o) => (
        <label key={o}>
          <input
            type="checkbox"
            checked={value.includes(o)}
            onChange={(e) => onChange(e.target.checked ? options.filter((x) => x === o || value.includes(x)) : value.filter((x) => x !== o))}
          />
          {labels ? nice(o) : o}
        </label>
      ))}
    </span>
  );
}

/** Small icon-like buttons used in editable lists. */
/** onUp/onDown: omit to hide the button, null to show it disabled (first/last row). */
export function RowButtons({ onUp, onDown, onRemove, what }: { onUp?: (() => void) | null; onDown?: (() => void) | null; onRemove: () => void; what: string }) {
  return (
    <span className="row-buttons">
      {onUp !== undefined && <button className="small" type="button" onClick={onUp ?? undefined} disabled={!onUp} aria-label={`Move ${what} up`}>↑</button>}
      {onDown !== undefined && <button className="small" type="button" onClick={onDown ?? undefined} disabled={!onDown} aria-label={`Move ${what} down`}>↓</button>}
      <button className="small danger" type="button" onClick={onRemove} aria-label={`Remove ${what}`}>Remove</button>
    </span>
  );
}

export function move<T>(arr: T[], i: number, d: -1 | 1): void {
  const j = i + d;
  if (j < 0 || j >= arr.length) return;
  [arr[i], arr[j]] = [arr[j], arr[i]];
}
