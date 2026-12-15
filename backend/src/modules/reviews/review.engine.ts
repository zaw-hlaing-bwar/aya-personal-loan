/**
 * Periodic review decision. Pure: given a fresh assessment and the limit's
 * origination data, decide what to recommend. No database access.
 */
import { roundDown } from '../../common/money.js';
import type { ReviewAction } from '../../models/LimitReview.js';
import { GRADES, Grade, ProductParams, Segment } from '../config/productConfig.schema.js';
import { Assessment, Facts, RuleResult, evaluateRule } from '../assessment/engine.js';

export interface ReviewInput {
  now: Date;
  limit: {
    status: 'ACTIVE' | 'FROZEN';
    approvedLimit: number;
    validFrom: Date;
    freezeSource?: 'REVIEW' | 'MANUAL' | null;
  };
  origin: { segment: Segment; grade: Grade; assessedIncome: number };
  /** Fresh assessment using today's core banking data (requested = product maximum). */
  assessment: Assessment;
}

export interface ReviewOutcome {
  facts: Facts;
  ruleResults: RuleResult[];
  recommendation: {
    action: ReviewAction;
    proposedLimit: number;
    maxEligibleLimit: number;
    reasons: { code: string; message: string }[];
  };
  /** A human must decide (anything other than a clean "no change"). */
  needsDecision: boolean;
  /** Freeze now, before a human looks (FREEZE rule failed and autoFreeze is on). */
  autoFreeze: boolean;
}

const monthsBetween = (a: Date, b: Date) =>
  (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) - (b.getDate() < a.getDate() ? 1 : 0);

export function reviewFacts(input: ReviewInput): Facts {
  const a = input.assessment;
  const gradeIdx = (g: string) => GRADES.indexOf(g as Grade);
  return {
    ...a.facts,
    'review.gradeNow': a.score.grade,
    'review.gradeAtApproval': input.origin.grade,
    'review.gradeDrop': gradeIdx(a.score.grade) - gradeIdx(input.origin.grade),
    'review.incomeChangeRatio':
      input.origin.assessedIncome > 0 ? Math.round((a.income.assessed / input.origin.assessedIncome) * 100) / 100 : null,
    'review.monthsActive': monthsBetween(input.limit.validFrom, input.now),
    'review.recalculatedLimit': a.limit.finalLimit,
  };
}

export function evaluateReview(input: ReviewInput, p: ProductParams): ReviewOutcome {
  const cfg = p.review;
  const facts = reviewFacts(input);
  // Rules are scoped by the segment at approval: a payroll customer whose salary stopped
  // must still be checked by the payroll rules.
  const ruleResults = cfg.rules.filter((r) => r.enabled).map((r) => evaluateRule(r, facts, input.origin.segment));
  const freezeFails = ruleResults.filter((r) => !r.passed && r.severity === 'FREEZE');
  const reviewFails = ruleResults.filter((r) => !r.passed && r.severity === 'REVIEW');
  const reasons = [...freezeFails, ...reviewFails].map((r) => ({
    code: r.code,
    message: r.description + (r.note ? ` (${r.note})` : ''),
  }));

  const current = input.limit.approvedLimit;
  const recalculated = input.assessment.limit.finalLimit;
  const unit = p.limits.roundingUnit;
  const maxEligibleLimit = roundDown(
    Math.min(recalculated, current * (1 + cfg.maxIncreasePct / 100), p.limits.maxLimit, p.limits.segmentCaps[input.origin.segment]),
    unit,
  );

  let action: ReviewAction = 'NO_CHANGE';
  let proposedLimit = current;
  let autoFreeze = false;

  if (freezeFails.length > 0) {
    if (input.limit.status === 'ACTIVE') {
      action = 'FREEZE';
      autoFreeze = cfg.autoFreeze;
    }
    // Already frozen: keep it frozen; a human decides whether to cancel.
  } else if (input.limit.status === 'FROZEN') {
    if (input.limit.freezeSource === 'REVIEW') {
      action = 'UNFREEZE';
      reasons.push({ code: 'FREEZE_CONDITIONS_CLEARED', message: 'The conditions that froze this limit no longer apply' });
    }
  } else if (recalculated < p.limits.minLimit) {
    action = 'FREEZE';
    reasons.push({ code: 'NO_CAPACITY', message: 'Recalculated limit is below the product minimum' });
  } else if (recalculated < current * (1 - cfg.decreaseTolerancePct / 100)) {
    action = 'DECREASE';
    proposedLimit = roundDown(recalculated, unit);
    reasons.push({
      code: 'CAPACITY_DOWN',
      message: `Recalculated limit ${recalculated.toLocaleString()} is more than ${cfg.decreaseTolerancePct}% below the current ${current.toLocaleString()}`,
    });
  } else if (
    reviewFails.length === 0 &&
    cfg.increaseEligibleGrades.includes(input.assessment.score.grade) &&
    (facts['review.monthsActive'] as number) >= cfg.minMonthsBeforeIncrease &&
    recalculated >= current * (1 + cfg.increaseThresholdPct / 100) &&
    maxEligibleLimit > current
  ) {
    action = 'INCREASE';
    proposedLimit = maxEligibleLimit;
    reasons.push({
      code: 'CAPACITY_UP',
      message: `Grade ${input.assessment.score.grade}, ${String(facts['review.monthsActive'])} months on book, recalculated limit ${recalculated.toLocaleString()}`,
    });
  }

  return {
    facts,
    ruleResults,
    recommendation: { action, proposedLimit, maxEligibleLimit, reasons },
    needsDecision: action !== 'NO_CHANGE' || reviewFails.length > 0 || freezeFails.length > 0,
    autoFreeze,
  };
}
