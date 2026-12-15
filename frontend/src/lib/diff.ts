/**
 * Field-by-field comparison for change requests. Arrays of rules, attributes, documents and
 * grade cutoffs are matched by their code (not position), so inserting a rule shows as one
 * added rule rather than every later rule "changing".
 */
const IGNORED = new Set(['_id', '__v', 'createdAt', 'updatedAt']);

function itemKey(x: unknown): string | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  if (typeof o.code === 'string') return o.code;
  if (typeof o.owner === 'string' && typeof o.type === 'string') return `${o.owner}:${o.type}`;
  if (typeof o.grade === 'string' && 'minScore' in o) return o.grade;
  return null;
}

function flatten(v: unknown, prefix = '', out: Record<string, string> = {}) {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v)) if (!IGNORED.has(k)) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  } else if (Array.isArray(v) && v.some((x) => x && typeof x === 'object')) {
    const keys = v.map(itemKey);
    const keyed = keys.every((k) => k !== null) && new Set(keys).size === keys.length;
    v.forEach((x, i) => flatten(x, `${prefix}[${keyed ? keys[i] : i + 1}]`, out));
  } else out[prefix] = JSON.stringify(v);
  return out;
}

export interface Change { path: string; section: string; before?: string; after?: string }

const SECTIONS: [string, string][] = [
  ['review.rules', 'Review rules'],
  ['review', 'Periodic review'],
  ['renewal', 'Renewal'],
  ['rules', 'Policy rules'],
  ['scorecard', 'Scorecard'],
  ['approval', 'Approval chain'],
  ['documents', 'Documents'],
  ['guarantor', 'Guarantors'],
  ['limits', 'Limits'],
  ['incomeMultipleByGrade', 'Limits'],
  ['affordability', 'Affordability'],
  ['pricing', 'Pricing'],
  ['decision', 'Decision'],
  ['offer', 'Offer'],
  ['segmentation', 'Segments'],
  ['product', 'Product'],
];

export const sectionOf = (path: string) =>
  SECTIONS.find(([p]) => path === p || path.startsWith(`${p}.`) || path.startsWith(`${p}[`))?.[1] ?? '';

export function diff(before: unknown, after: unknown): Change[] {
  const a = flatten(before);
  const b = flatten(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((k) => a[k] !== b[k])
    .map((k) => ({ path: k, section: sectionOf(k), before: a[k], after: b[k] }));
}
