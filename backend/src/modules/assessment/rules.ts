/** Rule evaluation shared by origination, eligibility screening and periodic review. Pure. */
import type { Condition, Rule, Segment } from '../config/productConfig.schema.js';

export type FactValue = number | string | boolean | null;
export type Facts = Record<string, FactValue>;

/** Policy rules (KNOCKOUT/REFER) and review rules (FREEZE/REVIEW) share this shape. */
export type RuleLike = Omit<Rule, 'severity'> & { severity: string };

export interface RuleResult {
  code: string;
  description: string;
  severity: string;
  fact: string;
  operator: Rule['operator'];
  expected: Rule['value'];
  actual: FactValue | undefined;
  applicable: boolean;
  passed: boolean;
  rejectCode?: string;
  messageEn?: string;
  messageMy?: string;
  note?: string;
  /** The data source cannot supply this fact: neither passed nor failed, staff must confirm it. */
  manual?: boolean;
}

export interface EvaluateOptions {
  /**
   * What to do when a rule (or its `when`) names a fact that was not produced at all:
   * fail = a configuration error, the rule fails (origination, review);
   * skip = the data is out of scope here, the rule is not applicable (eligibility screening).
   */
  unknownFacts?: 'fail' | 'skip';
  /**
   * Facts the data source cannot supply, with the reason to show. A rule on such a fact is not
   * evaluated (it does not pass on a default value): it is marked for staff to confirm.
   */
  staffConfirm?: Record<string, string>;
}

export function compare(actual: FactValue, op: Rule['operator'], expected: Rule['value']): boolean {
  switch (op) {
    case 'eq':
      return actual === expected;
    case 'neq':
      return actual !== expected;
    case 'in':
      return Array.isArray(expected) && expected.includes(actual);
    case 'notIn':
      return Array.isArray(expected) && !expected.includes(actual);
    case 'between': {
      if (typeof actual !== 'number' || !Array.isArray(expected)) return false;
      const [min, max] = expected;
      return typeof min === 'number' && typeof max === 'number' && actual >= min && actual <= max;
    }
    default: {
      if (typeof actual !== 'number' || typeof expected !== 'number') return false;
      if (op === 'gt') return actual > expected;
      if (op === 'gte') return actual >= expected;
      if (op === 'lt') return actual < expected;
      return actual <= expected; // lte
    }
  }
}

/** A condition holds only on known, non-null data. */
export const conditionHolds = (c: Condition, facts: Facts) => {
  const v = facts[c.fact];
  return v !== undefined && v !== null && compare(v, c.operator, c.value);
};

export function evaluateRule(rule: RuleLike, facts: Facts, segment: Segment, opts: EvaluateOptions = {}): RuleResult {
  const base: RuleResult = {
    code: rule.code,
    description: rule.description,
    severity: rule.severity,
    fact: rule.fact,
    operator: rule.operator,
    expected: rule.value,
    actual: facts[rule.fact],
    applicable: true,
    passed: true,
    ...(rule.rejectCode ? { rejectCode: rule.rejectCode } : {}),
    ...(rule.messageEn ? { messageEn: rule.messageEn } : {}),
    ...(rule.messageMy ? { messageMy: rule.messageMy } : {}),
  };
  if (rule.segments && rule.segments.length > 0 && !rule.segments.includes(segment)) {
    return { ...base, applicable: false, note: `Not applicable to ${segment}` };
  }
  const manual = opts.staffConfirm?.[rule.fact];
  if (manual) return { ...base, actual: null, applicable: false, manual: true, note: manual };
  const when = rule.when ?? [];
  const unknown = [rule.fact, ...when.map((c) => c.fact)].filter((f) => !(f in facts));
  if (unknown.length > 0) {
    return opts.unknownFacts === 'skip'
      ? { ...base, applicable: false, note: 'Not checked here' }
      : { ...base, passed: false, note: `Unknown fact "${unknown[0]}"` };
  }
  const unmet = when.find((c) => !conditionHolds(c, facts));
  if (unmet) {
    return { ...base, applicable: false, note: `Only when ${unmet.fact} ${unmet.operator} ${JSON.stringify(unmet.value)}` };
  }
  const actual = facts[rule.fact];
  if (actual === null || actual === undefined) return { ...base, passed: false, note: 'Data not available' };
  return { ...base, passed: compare(actual, rule.operator, rule.value) };
}
