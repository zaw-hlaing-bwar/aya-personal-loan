import { z } from 'zod';
import { defaultRenewalParams, defaultReviewParams } from './lifecycleDefaults.js';

export const SEGMENTS = ['PAYROLL', 'ETB', 'NTB'] as const;
export type Segment = (typeof SEGMENTS)[number];

export const GRADES = ['A', 'B', 'C', 'D', 'E'] as const;
export type Grade = (typeof GRADES)[number];

export const EMPLOYER_TIERS = ['GOVERNMENT', 'LISTED', 'MOU_PARTNER', 'SME', 'OTHER'] as const;

export const RULE_OPERATORS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn', 'between'] as const;
export type RuleOperator = (typeof RULE_OPERATORS)[number];

const money = z.number().nonnegative();
const pct = z.number().min(0).max(100);

const bySegment = <T extends z.ZodTypeAny>(t: T) => z.object({ PAYROLL: t, ETB: t, NTB: t });
const byGrade = <T extends z.ZodTypeAny>(t: T) => z.object({ A: t, B: t, C: t, D: t, E: t });

const scalar = z.union([z.number(), z.string(), z.boolean(), z.null()]);

/** One check: fact <operator> value. `between` takes [min, max], both inclusive. */
export const conditionSchema = z.object({
  fact: z.string().min(1),
  operator: z.enum(RULE_OPERATORS),
  value: z.union([scalar, z.array(scalar)]),
});
export type Condition = z.infer<typeof conditionSchema>;

const codeRegex = /^[A-Z0-9_]+$/;

export const ruleSchema = conditionSchema.extend({
  code: z.string().regex(codeRegex, 'Rule code must be UPPER_SNAKE_CASE'),
  description: z.string().min(1),
  severity: z.enum(['KNOCKOUT', 'REFER']),
  /** Code reported to the channel and the customer when the rule fails (e.g. R01). Several rules may share one. */
  rejectCode: z.string().regex(codeRegex, 'Reject code must be UPPER_SNAKE_CASE').optional(),
  /** Customer message when the rule fails. */
  messageEn: z.string().optional(),
  messageMy: z.string().optional(),
  /** The rule is checked only when every one of these conditions is true. Empty or missing = always. */
  when: z.array(conditionSchema).optional(),
  /** Empty or missing = applies to all segments. */
  segments: z.array(z.enum(SEGMENTS)).optional(),
  enabled: z.boolean().default(true),
});
export type Rule = z.infer<typeof ruleSchema>;

/** Review rules share the rule shape; FREEZE failures may freeze the limit automatically. */
export const reviewRuleSchema = ruleSchema.extend({ severity: z.enum(['FREEZE', 'REVIEW']) });
export type ReviewRule = z.infer<typeof reviewRuleSchema>;

export const reviewParamsSchema = z.object({
  enabled: z.boolean(),
  frequencyDays: z.number().int().min(1),
  autoFreeze: z.boolean(),
  decreaseTolerancePct: z.number().min(0).max(100),
  increaseThresholdPct: z.number().min(0),
  maxIncreasePct: z.number().min(0),
  minMonthsBeforeIncrease: z.number().int().min(0),
  increaseEligibleGrades: z.array(z.enum(GRADES)),
  rules: z.array(reviewRuleSchema),
});

export const renewalParamsSchema = z.object({
  windowDays: z.number().int().min(1).max(365),
  copyDocuments: z.boolean(),
});

const rangeBin = z.object({
  /** inclusive */
  min: z.number().nullable().optional(),
  /** exclusive */
  max: z.number().nullable().optional(),
  points: z.number(),
  label: z.string().optional(),
});
const categoryBin = z.object({
  values: z.array(scalar).min(1),
  points: z.number(),
  label: z.string().optional(),
});

export const scorecardAttributeSchema = z.discriminatedUnion('type', [
  z.object({
    code: z.string(),
    label: z.string(),
    fact: z.string(),
    type: z.literal('range'),
    bins: z.array(rangeBin).min(1),
    nullPoints: z.number().default(0),
  }),
  z.object({
    code: z.string(),
    label: z.string(),
    fact: z.string(),
    type: z.literal('category'),
    bins: z.array(categoryBin).min(1),
    nullPoints: z.number().default(0),
    defaultPoints: z.number().default(0),
  }),
]);
export type ScorecardAttribute = z.infer<typeof scorecardAttributeSchema>;

const documentRequirementSchema = z.object({
  type: z.string().regex(/^[A-Z0-9_]+$/),
  label: z.string(),
  owner: z.enum(['APPLICANT', 'GUARANTOR']),
  /** Segments for which this document is mandatory. */
  requiredFor: z.array(z.enum(SEGMENTS)),
  /** Names this document goes by in imported eligibility data (e.g. "nrc", "bills_3m"). */
  aliases: z.array(z.string()).optional(),
});

export const productParamsSchema = z
  .object({
    product: z.object({
      code: z.string(),
      name: z.string(),
      currency: z.string().default('MMK'),
    }),
    segmentation: z.object({
      /** Months with a salary credit (in the last 6) needed to qualify as PAYROLL. */
      payrollMinSalaryMonths: z.number().int().min(1).max(6),
      /** Months of account history needed to qualify as ETB; otherwise NTB. */
      etbMinHistoryMonths: z.number().int().min(0),
    }),
    limits: z.object({
      minLimit: money,
      maxLimit: money,
      roundingUnit: z.number().positive(),
      segmentCaps: bySegment(money),
    }),
    /** Eligible amount (rule E14): MIN(product maximum, salaryMultiple × salary), instalments within the salary share. */
    eligibility: z.object({
      salaryMultiple: z.number().positive(),
      /** All monthly instalments, including this loan fully drawn, may take at most this share of salary. */
      maxInstalmentPctOfSalary: pct,
      eligibleMessageEn: z.string().min(1),
      eligibleMessageMy: z.string().min(1),
      /** Reported when the eligible amount is below the product minimum. */
      belowMinimumRejectCode: z.string().regex(codeRegex),
      belowMinimumMessageEn: z.string().min(1),
      belowMinimumMessageMy: z.string().min(1),
    }),
    affordability: z.object({
      /** Tenor used when the application does not give one. */
      assumedTenorMonths: z.number().int().positive(),
      incomeHaircutPctBySegment: bySegment(pct),
      /** Added to known obligations because other lenders' debts are invisible (no credit bureau). */
      obligationBufferPct: pct,
    }),
    pricing: z.object({
      annualRatePctByGrade: byGrade(pct),
      /** Regulatory ceiling. Grade rates above it are capped. */
      maxAnnualRatePct: pct,
      processingFeePct: pct,
    }),
    offer: z.object({
      limitValidityMonths: z.number().int().positive(),
      offerExpiryDays: z.number().int().positive(),
    }),
    guarantor: z.object({
      minCount: z.number().int().min(1, 'Guarantors are always required'),
      maxCount: z.number().int().min(1),
      minAge: z.number().int(),
      maxAge: z.number().int(),
      minMonthlyIncome: money,
      /** How many live applications/limits one person may guarantee at the same time. */
      maxActiveGuarantees: z.number().int().min(1),
    }),
    documents: z.array(documentRequirementSchema),
    rules: z.array(ruleSchema),
    scorecard: z.object({
      version: z.string(),
      baseScore: z.number().default(0),
      attributes: z.array(scorecardAttributeSchema).min(1),
      /** Ordered from best to worst; first grade whose minScore <= score wins. Last should have minScore 0 or below. */
      gradeCutoffs: z.array(z.object({ grade: z.enum(GRADES), minScore: z.number() })).min(1),
    }),
    decision: z.object({
      autoDeclineOnKnockout: z.boolean(),
      autoDeclineGrades: z.array(z.enum(GRADES)),
      recommendationByGrade: byGrade(z.enum(['APPROVE', 'REFER', 'DECLINE'])),
    }),
    review: reviewParamsSchema.default(defaultReviewParams),
    renewal: renewalParamsSchema.default(defaultRenewalParams),
  })
  .superRefine((p, ctx) => {
    if (p.limits.minLimit > p.limits.maxLimit) {
      ctx.addIssue({ code: 'custom', path: ['limits', 'minLimit'], message: 'minLimit must be <= maxLimit' });
    }
    if (p.guarantor.minCount > p.guarantor.maxCount) {
      ctx.addIssue({ code: 'custom', path: ['guarantor', 'minCount'], message: 'minCount must be <= maxCount' });
    }
    const codes = new Set<string>();
    p.rules.forEach((r, i) => {
      if (codes.has(r.code)) {
        ctx.addIssue({ code: 'custom', path: ['rules', i, 'code'], message: `Duplicate rule code ${r.code}` });
      }
      codes.add(r.code);
      checkCondition(r, ['rules', i], ctx);
      (r.when ?? []).forEach((c, j) => checkCondition(c, ['rules', i, 'when', j], ctx));
    });
    const reviewCodes = new Set<string>();
    p.review.rules.forEach((r, i) => {
      if (reviewCodes.has(r.code)) {
        ctx.addIssue({ code: 'custom', path: ['review', 'rules', i, 'code'], message: `Duplicate review rule code ${r.code}` });
      }
      reviewCodes.add(r.code);
      checkCondition(r, ['review', 'rules', i], ctx);
      (r.when ?? []).forEach((c, j) => checkCondition(c, ['review', 'rules', i, 'when', j], ctx));
    });
    const cutoffs = p.scorecard.gradeCutoffs;
    for (let i = 1; i < cutoffs.length; i++) {
      if (cutoffs[i].minScore >= cutoffs[i - 1].minScore) {
        ctx.addIssue({
          code: 'custom',
          path: ['scorecard', 'gradeCutoffs', i],
          message: 'Grade cutoffs must be ordered by decreasing minScore',
        });
      }
    }
    const docTypes = new Set<string>();
    p.documents.forEach((d, i) => {
      const key = `${d.owner}:${d.type}`;
      if (docTypes.has(key)) {
        ctx.addIssue({ code: 'custom', path: ['documents', i, 'type'], message: `Duplicate document ${key}` });
      }
      docTypes.add(key);
    });
  });

export type ProductParams = z.infer<typeof productParamsSchema>;

function checkCondition(c: Condition, path: (string | number)[], ctx: z.RefinementCtx) {
  const list = c.operator === 'in' || c.operator === 'notIn';
  if (c.operator === 'between') {
    const v = c.value;
    if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== 'number' || typeof v[1] !== 'number') {
      ctx.addIssue({ code: 'custom', path: [...path, 'value'], message: 'between needs two numbers: [min, max]' });
    } else if (v[0] > v[1]) {
      ctx.addIssue({ code: 'custom', path: [...path, 'value'], message: 'between: min must be <= max' });
    }
  } else if (list !== Array.isArray(c.value)) {
    ctx.addIssue({
      code: 'custom',
      path: [...path, 'value'],
      message: 'in/notIn need an array value; other operators need a single value',
    });
  }
}
