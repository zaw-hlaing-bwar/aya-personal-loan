/** Frontend mirror of the backend product configuration (backend/src/modules/config/productConfig.schema.ts). */
export const SEGMENTS = ['PAYROLL', 'ETB', 'NTB'] as const;
export const GRADES = ['A', 'B', 'C', 'D', 'E'] as const;
export const EMPLOYER_TIERS = ['GOVERNMENT', 'LISTED', 'MOU_PARTNER', 'SME', 'OTHER'] as const;
export const EMPLOYMENT_TYPES = ['SALARIED', 'GOVERNMENT', 'SELF_EMPLOYED', 'PART_TIME', 'PAID_VOLUNTEER'] as const;
export const PAYROLL_SOURCES = ['AYA_BANK', 'AYAPAY', 'BOTH', 'NONE'] as const;
export const APPROVER_ROLES = ['BRANCH_MANAGER', 'CREDIT_ANALYST', 'CREDIT_MANAGER', 'CREDIT_HEAD', 'CREDIT_COMMITTEE'] as const;
export type Segment = (typeof SEGMENTS)[number];
export type Grade = (typeof GRADES)[number];
export type Scalar = number | string | boolean | null;
export type BySegment<T> = Record<Segment, T>;
export type ByGrade<T> = Record<Grade, T>;

/** `between` takes [min, max], both included. */
export type Operator = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'notIn' | 'between';

/** One check: data field, comparison, value. */
export interface ConditionCfg { fact: string; operator: Operator; value: Scalar | Scalar[] }

export interface RuleCfg {
  code: string;
  description: string;
  fact: string;
  operator: Operator;
  value: Scalar | Scalar[];
  severity: string;
  /** Code told to the channel and the customer when the rule fails (e.g. R01). */
  rejectCode?: string;
  /** Customer message when the rule fails. */
  messageEn?: string;
  messageMy?: string;
  /** The rule is checked only when all of these are true. Empty or missing = always. */
  when?: ConditionCfg[];
  segments?: Segment[];
  enabled: boolean;
}

export interface RangeBin { min?: number | null; max?: number | null; points: number; label?: string }
export interface CategoryBin { values: Scalar[]; points: number; label?: string }
export type ScorecardAttr =
  | { code: string; label: string; fact: string; type: 'range'; bins: RangeBin[]; nullPoints: number }
  | { code: string; label: string; fact: string; type: 'category'; bins: CategoryBin[]; nullPoints: number; defaultPoints: number };

export interface ApprovalTier { name: string; maxAmount: number | null; steps: { name: string; role: string }[] }
export interface DocumentReq { type: string; label: string; owner: 'APPLICANT' | 'GUARANTOR'; requiredFor: Segment[]; aliases?: string[] }

/** Eligible amount (rule E14) and what the customer is told about it. */
export interface EligibilityCfg {
  salaryMultiple: number;
  maxInstalmentPctOfSalary: number;
  eligibleMessageEn: string;
  eligibleMessageMy: string;
  belowMinimumRejectCode: string;
  belowMinimumMessageEn: string;
  belowMinimumMessageMy: string;
}

export interface ProductParams {
  product: { code: string; name: string; currency: string };
  segmentation: { payrollMinSalaryMonths: number; etbMinHistoryMonths: number };
  limits: { minLimit: number; maxLimit: number; roundingUnit: number; segmentCaps: BySegment<number> };
  eligibility?: EligibilityCfg;
  incomeMultipleByGrade: ByGrade<number>;
  affordability: {
    assumedTenorMonths: number;
    dbrCapPctByGrade: ByGrade<number>;
    incomeHaircutPctBySegment: BySegment<number>;
    obligationBufferPct: number;
  };
  pricing: { annualRatePctByGrade: ByGrade<number>; maxAnnualRatePct: number; processingFeePct: number };
  offer: { limitValidityMonths: number; offerExpiryDays: number };
  guarantor: { minCount: number; maxCount: number; minAge: number; maxAge: number; minMonthlyIncome: number; maxActiveGuarantees: number };
  documents: DocumentReq[];
  rules: RuleCfg[];
  scorecard: { version: string; baseScore: number; attributes: ScorecardAttr[]; gradeCutoffs: { grade: Grade; minScore: number }[] };
  decision: { autoDeclineOnKnockout: boolean; autoDeclineGrades: Grade[]; recommendationByGrade: ByGrade<'APPROVE' | 'REFER' | 'DECLINE'> };
  approval: { tiers: ApprovalTier[]; approverCanReduceLimit: boolean };
  review: {
    enabled: boolean;
    frequencyDays: number;
    autoFreeze: boolean;
    decreaseTolerancePct: number;
    increaseThresholdPct: number;
    maxIncreasePct: number;
    minMonthsBeforeIncrease: number;
    increaseEligibleGrades: Grade[];
    rules: RuleCfg[];
  };
  renewal: { windowDays: number; copyDocuments: boolean };
}

export type FactKind = 'number' | 'boolean' | 'text' | 'segment' | 'grade' | 'employerTier' | 'employmentType' | 'payrollSources';
/** `values`: the allowed values, when they do not follow from the kind. `group`: heading in the field picker. */
export interface FactDef { key: string; label: string; kind: FactKind; unit?: string; scope: 'application' | 'review'; note?: string; values?: readonly string[]; group?: string }
export const factValues = (f: FactDef | undefined) => (f ? f.values ?? KIND_VALUES[f.kind] : undefined);

export const KIND_VALUES: Partial<Record<FactKind, readonly string[]>> = {
  segment: SEGMENTS,
  grade: GRADES,
  employerTier: EMPLOYER_TIERS,
  employmentType: EMPLOYMENT_TYPES,
  payrollSources: PAYROLL_SOURCES,
};

export interface Issue { path: string; message: string }
export interface CheckResult { valid: boolean; errors: Issue[]; warnings: Issue[] }
