import { z } from 'zod';
import { ROLES } from '../../common/roles.js';
import { defaultRenewalParams, defaultReviewParams } from './lifecycleDefaults.js';

export const SEGMENTS = ['PAYROLL', 'ETB', 'NTB'] as const;
export type Segment = (typeof SEGMENTS)[number];

export const GRADES = ['A', 'B', 'C', 'D', 'E'] as const;
export type Grade = (typeof GRADES)[number];

export const EMPLOYER_TIERS = ['GOVERNMENT', 'LISTED', 'MOU_PARTNER', 'SME', 'OTHER'] as const;

export const RULE_OPERATORS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn'] as const;
export type RuleOperator = (typeof RULE_OPERATORS)[number];

const money = z.number().nonnegative();
const pct = z.number().min(0).max(100);

const bySegment = <T extends z.ZodTypeAny>(t: T) => z.object({ PAYROLL: t, ETB: t, NTB: t });
const byGrade = <T extends z.ZodTypeAny>(t: T) => z.object({ A: t, B: t, C: t, D: t, E: t });

const scalar = z.union([z.number(), z.string(), z.boolean(), z.null()]);

export const ruleSchema = z.object({
  code: z.string().regex(/^[A-Z0-9_]+$/, 'Rule code must be UPPER_SNAKE_CASE'),
  description: z.string().min(1),
  fact: z.string().min(1),
  operator: z.enum(RULE_OPERATORS),
  value: z.union([scalar, z.array(scalar)]),
  severity: z.enum(['KNOCKOUT', 'REFER']),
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

const approvalStepSchema = z.object({
  name: z.string().min(1),
  role: z.enum(ROLES),
});

const approvalTierSchema = z.object({
  name: z.string().min(1),
  /** Upper bound (inclusive) of the recommended limit for this tier. null = no upper bound. */
  maxAmount: money.nullable(),
  steps: z.array(approvalStepSchema).min(1, 'Each tier needs at least one approval step'),
});

const documentRequirementSchema = z.object({
  type: z.string().regex(/^[A-Z0-9_]+$/),
  label: z.string(),
  owner: z.enum(['APPLICANT', 'GUARANTOR']),
  /** Segments for which this document is mandatory. */
  requiredFor: z.array(z.enum(SEGMENTS)),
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
    incomeMultipleByGrade: byGrade(z.number().nonnegative()),
    affordability: z.object({
      /** Tenor assumed when computing the instalment of a fully drawn limit. */
      assumedTenorMonths: z.number().int().positive(),
      dbrCapPctByGrade: byGrade(pct),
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
    approval: z.object({
      tiers: z.array(approvalTierSchema).min(1),
      /** Approvers may lower (never raise) the proposed limit. */
      approverCanReduceLimit: z.boolean(),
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
    const tiers = p.approval.tiers;
    if (tiers[tiers.length - 1].maxAmount !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['approval', 'tiers'],
        message: 'The last approval tier must have maxAmount null (no upper bound)',
      });
    }
    for (let i = 1; i < tiers.length; i++) {
      const prev = tiers[i - 1].maxAmount;
      const cur = tiers[i].maxAmount;
      if (prev === null || (cur !== null && cur <= prev)) {
        ctx.addIssue({
          code: 'custom',
          path: ['approval', 'tiers', i, 'maxAmount'],
          message: 'Tiers must be ordered by increasing maxAmount',
        });
      }
    }
    const codes = new Set<string>();
    p.rules.forEach((r, i) => {
      if (codes.has(r.code)) {
        ctx.addIssue({ code: 'custom', path: ['rules', i, 'code'], message: `Duplicate rule code ${r.code}` });
      }
      codes.add(r.code);
      if ((r.operator === 'in' || r.operator === 'notIn') !== Array.isArray(r.value)) {
        ctx.addIssue({
          code: 'custom',
          path: ['rules', i, 'value'],
          message: 'in/notIn need an array value; other operators need a single value',
        });
      }
    });
    const reviewCodes = new Set<string>();
    p.review.rules.forEach((r, i) => {
      if (reviewCodes.has(r.code)) {
        ctx.addIssue({ code: 'custom', path: ['review', 'rules', i, 'code'], message: `Duplicate review rule code ${r.code}` });
      }
      reviewCodes.add(r.code);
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
