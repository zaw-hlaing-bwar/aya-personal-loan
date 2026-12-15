import { FACT_BY_KEY, KIND_VALUES } from './facts.js';
import { GRADES, ProductParams, productParamsSchema } from './productConfig.schema.js';

export interface Issue {
  path: string;
  message: string;
}

export interface ProposalCheck {
  params: ProductParams | null;
  errors: Issue[];
  /** Allowed, but probably not intended. Shown to the maker and the checker. */
  warnings: Issue[];
}

const NUMERIC_OPS = new Set(['gt', 'gte', 'lt', 'lte']);

interface RuleShape {
  fact: string;
  operator: string;
  value: unknown;
}

function checkFactUse(path: string, fact: string, allowReview: boolean, errors: Issue[]) {
  const def = FACT_BY_KEY.get(fact);
  if (!def) {
    errors.push({ path, message: `Unknown data field "${fact}"` });
    return null;
  }
  if (def.scope === 'review' && !allowReview) {
    errors.push({ path, message: `"${def.label}" is only available in periodic reviews` });
    return null;
  }
  return def;
}

function checkRule(base: string, r: RuleShape, allowReview: boolean, errors: Issue[]) {
  const def = checkFactUse(`${base}.fact`, r.fact, allowReview, errors);
  if (!def) return;
  const values = Array.isArray(r.value) ? r.value : [r.value];
  if (r.operator === 'between') {
    if (def.kind !== 'number') errors.push({ path: `${base}.operator`, message: `"${def.label}" is not a number, so "between" does not fit` });
    return; // the schema checks [min, max]
  }
  if (NUMERIC_OPS.has(r.operator)) {
    if (def.kind !== 'number') errors.push({ path: `${base}.operator`, message: `"${def.label}" is not a number, so use equals / one of` });
    else if (typeof r.value !== 'number') errors.push({ path: `${base}.value`, message: 'Enter a number' });
    return;
  }
  const bad = values.find((v) => {
    if (def.kind === 'number') return typeof v !== 'number';
    if (def.kind === 'boolean') return typeof v !== 'boolean';
    const allowed = KIND_VALUES[def.kind];
    return allowed ? !allowed.includes(String(v)) : typeof v !== 'string';
  });
  if (bad !== undefined) {
    const allowed = KIND_VALUES[def.kind];
    errors.push({
      path: `${base}.value`,
      message: def.kind === 'boolean' ? 'Choose Yes or No' : def.kind === 'number' ? 'Enter a number' : allowed ? `Must be one of ${allowed.join(', ')}` : `Value does not fit "${def.label}"`,
    });
  }
  if (Array.isArray(r.value) && r.value.length === 0) errors.push({ path: `${base}.value`, message: 'Choose at least one value' });
}

/**
 * Checks a proposed product configuration: the schema, plus the business checks that
 * only make sense when a person proposes a change (unknown data fields, values that do
 * not fit, and warnings). Stored configurations are read with the schema alone.
 */
export function checkProposal(payload: unknown): ProposalCheck {
  const parsed = productParamsSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      params: null,
      errors: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      warnings: [],
    };
  }
  const p = parsed.data;
  const errors: Issue[] = [];
  const warnings: Issue[] = [];

  p.rules.forEach((r, i) => {
    checkRule(`rules.${i}`, r, false, errors);
    (r.when ?? []).forEach((c, j) => checkRule(`rules.${i}.when.${j}`, c, false, errors));
    if (r.enabled && r.severity === 'KNOCKOUT' && (!r.rejectCode || !r.messageEn || !r.messageMy)) {
      warnings.push({ path: `rules.${i}.rejectCode`, message: `${r.code} has no reject code or customer message in both languages` });
    }
  });
  p.review.rules.forEach((r, i) => {
    checkRule(`review.rules.${i}`, r, true, errors);
    (r.when ?? []).forEach((c, j) => checkRule(`review.rules.${i}.when.${j}`, c, true, errors));
  });

  p.scorecard.attributes.forEach((a, i) => {
    const def = checkFactUse(`scorecard.attributes.${i}.fact`, a.fact, false, errors);
    if (def && a.type === 'range' && def.kind !== 'number') {
      errors.push({ path: `scorecard.attributes.${i}.type`, message: `"${def.label}" is not a number: use categories` });
    }
    if (a.type === 'range') {
      a.bins.forEach((b, j) => {
        if (b.min != null && b.max != null && b.min >= b.max) {
          errors.push({ path: `scorecard.attributes.${i}.bins.${j}.max`, message: '"To" must be above "From"' });
        }
      });
    }
  });
  const attrCodes = new Set<string>();
  p.scorecard.attributes.forEach((a, i) => {
    if (attrCodes.has(a.code)) errors.push({ path: `scorecard.attributes.${i}.code`, message: `Duplicate attribute code ${a.code}` });
    attrCodes.add(a.code);
  });
  const cutoffGrades = p.scorecard.gradeCutoffs.map((c) => c.grade);
  if (new Set(cutoffGrades).size !== cutoffGrades.length) {
    errors.push({ path: 'scorecard.gradeCutoffs', message: 'Each grade may appear only once' });
  }

  // ---- warnings
  for (const [seg, cap] of Object.entries(p.limits.segmentCaps)) {
    if (cap > p.limits.maxLimit) {
      warnings.push({ path: `limits.segmentCaps.${seg}`, message: `${seg} cap is above the product maximum, so the maximum applies` });
    }
  }
  for (const m of ['eligibleMessageEn', 'eligibleMessageMy'] as const) {
    if (!p.eligibility[m].includes('{amount}')) warnings.push({ path: `eligibility.${m}`, message: 'Message does not show {amount}' });
  }
  if (p.limits.minLimit % p.limits.roundingUnit !== 0) {
    warnings.push({ path: 'limits.minLimit', message: 'Minimum limit is not a multiple of the rounding unit' });
  }
  for (const g of GRADES) {
    if (p.pricing.annualRatePctByGrade[g] > p.pricing.maxAnnualRatePct) {
      warnings.push({ path: `pricing.annualRatePctByGrade.${g}`, message: `Grade ${g} rate is above the ceiling and will be capped` });
    }
    if (p.decision.recommendationByGrade[g] === 'APPROVE' && p.decision.autoDeclineGrades.includes(g)) {
      warnings.push({ path: `decision.autoDeclineGrades`, message: `Grade ${g} is recommended for approval but also auto-declined` });
    }
  }
  const disabled = p.rules.filter((r) => !r.enabled).length;
  if (disabled) warnings.push({ path: 'rules', message: `${disabled} policy rule(s) are switched off` });
  if (!p.rules.some((r) => r.enabled && ['screening.negativeListHit', 'screening.watchlistHit'].includes(r.fact))) {
    warnings.push({ path: 'rules', message: 'No active rule checks the negative list' });
  }
  if (!p.review.enabled) warnings.push({ path: 'review.enabled', message: 'Periodic review is switched off' });
  if (p.review.frequencyDays > p.offer.limitValidityMonths * 30) {
    warnings.push({ path: 'review.frequencyDays', message: 'Limits would expire before their first review' });
  }

  return { params: errors.length ? null : p, errors, warnings };
}
