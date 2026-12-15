export const mmk = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : `${Math.round(n).toLocaleString('en-US')} MMK`;
export const num = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: digits });
export const date = (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleDateString('en-GB') : '—');
export const dateTime = (d: string | Date | null | undefined) =>
  d ? new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
export const label = (s: string | null | undefined) =>
  s ? s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : '—';
export const fact = (v: unknown) => {
  if (v === null || v === undefined) return 'no data';
  if (typeof v === 'number') return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (Array.isArray(v)) return v.join(', ');
  return String(v);
};
/** Short "how long ago": 12 min, 5 h, 3 d. */
export const ago = (d: string | Date | null | undefined) => {
  if (!d) return '—';
  const min = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 60_000));
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h`;
  return `${Math.round(min / 1440)} d`;
};
export const hoursSince = (d: string | Date | null | undefined) => (d ? (Date.now() - new Date(d).getTime()) / 3_600_000 : 0);
