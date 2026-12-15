export interface Actor {
  userId: string;
  name: string;
}

export interface Address {
  line?: string;
  township?: string;
  region?: string;
}

export interface Applicant {
  fullName: string;
  nrc: string;
  dateOfBirth: string;
  gender?: string;
  maritalStatus?: string;
  phone: string;
  email?: string;
  address?: Address;
  residenceYears: number;
  dependents: number;
  cbsCustomerId?: string;
  employment: {
    employerId?: string | null;
    employerName?: string;
    /** SALARIED, GOVERNMENT, SELF_EMPLOYED, PART_TIME or PAID_VOLUNTEER. */
    employmentType: string;
    position?: string;
    employmentMonths?: number | null;
    /** YYYY-MM-DD dates (E07, E08). */
    joinDate?: string | null;
    previousJobStart?: string | null;
    previousJobEnd?: string | null;
    contractEndDate?: string | null;
  };
  declaredMonthlyIncome: number;
  declaredMonthlyObligations: number;
  documentedMonthlyIncome?: number | null;
  /** AYA Bank account (11 digits) or AYAPay wallet the salary is paid into (E02, E04, E05). */
  payrollAccountNo?: string | null;
  /** E03: the mobile number is registered in the applicant's own name. */
  mobileRegisteredOwnName?: boolean | null;
  /** E11: date of the HR confirmation letter. */
  hrLetterDate?: string | null;
}

export interface Guarantor {
  _id: string;
  fullName: string;
  nrc: string;
  dateOfBirth: string;
  phone: string;
  address?: Address;
  relationship: string;
  employerName?: string;
  occupation?: string;
  monthlyIncome: number;
}

export interface AppDocument {
  _id: string;
  type: string;
  owner: 'APPLICANT' | 'GUARANTOR';
  guarantorId?: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedBy: Actor;
  uploadedAt: string;
  status: 'PENDING' | 'VERIFIED' | 'REJECTED';
  verifiedBy?: Actor;
  verifiedAt?: string;
  remark?: string;
  /** The DOCUMENT_VERIFICATION workflow run for this document. */
  verification?: WorkflowRun;
}

/** A sign-off by one checker on a workflow step. */
export interface StepApproval {
  userId: string;
  name: string;
  at: string;
  comment?: string;
  approvedLimit?: number;
}

/** One step of a workflow run (application approval, document verification, limit action). */
export interface RunStep {
  seq: number;
  name: string;
  /** First allowed role (kept for older screens). */
  role: string;
  roles: string[];
  approvalsRequired: number;
  canReduceLimit?: boolean;
  status: 'WAITING' | 'PENDING' | 'APPROVED' | 'RETURNED' | 'REJECTED';
  approvals: StepApproval[];
  actedBy?: Actor;
  actedAt?: string;
  comment?: string;
  reasonCode?: string;
  approvedLimit?: number;
}

export interface WorkflowRun {
  workflowVersion: number;
  routeName: string;
  currentStep: number;
  steps: RunStep[];
}

export type ApprovalStep = RunStep;

export interface ApprovalRound {
  round: number;
  /** Name of the APPLICATION_APPROVAL workflow route used. */
  tierName: string;
  workflowVersion?: number;
  proposedLimit: number;
  startedAt: string;
  endedAt?: string;
  outcome: string;
  currentStep: number;
  steps: ApprovalStep[];
}

export interface RuleResult {
  code: string;
  description: string;
  severity: 'KNOCKOUT' | 'REFER' | 'FREEZE' | 'REVIEW';
  fact: string;
  operator: string;
  expected: unknown;
  actual: unknown;
  applicable: boolean;
  passed: boolean;
  note?: string;
  /** The data source cannot supply this fact: staff must confirm the check. */
  manual?: boolean;
  rejectCode?: string;
  messageEn?: string;
  messageMy?: string;
}

/** Customer-facing result of the AYAPay eligibility rules E01–E14. */
export interface EligibilityOutcome {
  eligible: boolean;
  referred: boolean;
  /** Failed rules in rule order. */
  failures: RuleResult[];
  rejectCodes: string[];
  messages: { rejectCode: string; en: string; my: string }[];
  eligibleAmount: number;
  offeredAmount: number;
  reducedOffer: boolean;
  /** "Eligible up to {amount}" message, when eligible. */
  messageEn: string | null;
  messageMy: string | null;
}

export interface GuarantorCheck {
  guarantorId: string;
  fullName: string;
  nrc: string;
  age: number;
  monthlyIncome: number;
  activeGuarantees: number;
  eligible: boolean;
  reasons: string[];
}

export interface Assessment {
  runAt: string;
  configVersion: number;
  scorecardVersion: string;
  segment: string;
  income: {
    declared: number; observed: number | null; documented: number | null; base: number;
    baseSource: string; haircutPct: number; assessed: number;
  };
  cbs: Record<string, unknown>;
  employer: { name: string; code: string; tier: string; exposureCap: number | null; currentExposure: number } | null;
  screening: {
    negativeListHit: boolean; sanctionsHit: boolean;
    negativeListMatches: { nrc: string; name: string; category: string; reason: string }[];
    sanctionsMatches: { name: string; list: string }[];
  };
  guarantors: GuarantorCheck[];
  ruleResults: RuleResult[];
  knockoutFailed: boolean;
  referTriggered: boolean;
  score: { total: number; grade: string; breakdown: { code: string; label: string; value: unknown; bin: string; points: number }[] };
  pricing: { annualRatePct: number; processingFeePct: number };
  limit: {
    constraints: { code: string; label: string; amount: number | null }[];
    bindingConstraint: string;
    rawLimit: number;
    finalLimit: number;
    belowMinimum: boolean;
    /** E14 amount before comparing with the request. */
    eligibleAmount: number;
    reducedOffer: boolean;
    monthlyObligations: number;
    bufferedObligations: number;
    maxInstalmentPct: number;
    maxInstalment: number;
    stressRatePct: number;
    instalmentAtFullDraw: number;
    instalmentsToIncomePct: number | null;
    tenorMonths: number;
  };
  eligibility: EligibilityOutcome;
  recommendation: 'APPROVE' | 'REFER' | 'DECLINE';
  autoDecline: boolean;
  reasons: { code: string; message: string }[];
}

export interface Application {
  _id: string;
  applicationNumber: string;
  type: 'NEW' | 'RENEWAL';
  renewalOfLimitId?: string;
  status: string;
  maker: Actor & { branchCode?: string };
  applicant: Applicant;
  requestedLimit: number;
  /** E09: loan tenor in months. */
  tenorMonths?: number | null;
  purpose?: string;
  guarantors: Guarantor[];
  documents: AppDocument[];
  assessment?: Assessment;
  assessmentHistory: Assessment[];
  approval?: ApprovalRound;
  approvalHistory: ApprovalRound[];
  finalDecision?: { decision: string; approvedLimit: number; decidedAt: string; decidedBy: Actor; auto: boolean; reasons: string[] };
  offer?: {
    limit: number; currency: string; interestRatePct: number; processingFeePct: number; limitValidityMonths: number;
    issuedAt: string; expiresAt: string; status: string; respondedAt?: string; acceptanceMethod?: string;
    recordedBy?: Actor; comment?: string;
  };
  creditLimitId?: string;
  submittedAt?: string;
  timeline: { at: string; by: Actor; action: string; fromStatus?: string; toStatus?: string; comment?: string }[];
  createdAt: string;
  updatedAt: string;
  permissions: { canAct: boolean; cannotActReason: string | null; isMaker: boolean };
}

export type ApplicationSummary = Pick<
  Application,
  '_id' | 'applicationNumber' | 'type' | 'status' | 'maker' | 'requestedLimit' | 'submittedAt' | 'createdAt' | 'updatedAt'
> & {
  applicant: Pick<Applicant, 'fullName' | 'nrc'>;
  assessment?: { segment: string; score: { grade: string; total: number }; recommendation: string; limit: { finalLimit: number } };
  approval?: { tierName: string; currentStep: number; steps: Pick<ApprovalStep, 'name' | 'role' | 'roles' | 'status' | 'approvalsRequired' | 'approvals'>[] };
  finalDecision?: { approvedLimit: number };
  offer?: { limit: number; expiresAt: string };
};

export interface ChecklistItem {
  type: string;
  label: string;
  owner: 'APPLICANT' | 'GUARANTOR';
  guarantorId?: string;
  guarantorName?: string;
  required: boolean;
  uploaded: boolean;
  verified: boolean;
  documentIds: string[];
}

export interface Employer {
  _id: string;
  code: string;
  name: string;
  tier: string;
  isPayrollPartner: boolean;
  exposureCap: number | null;
  active: boolean;
  currentExposure: number;
  activeLimits: number;
}

export interface CreditLimit {
  _id: string;
  limitNumber: string;
  applicationId: string;
  applicationNumber: string;
  customer: { nrc: string; fullName: string; cbsCustomerId?: string; phone?: string };
  segment: string;
  grade: string;
  currency: string;
  approvedLimit: number;
  availableLimit: number;
  interestRatePct: number;
  processingFeePct: number;
  validFrom: string;
  expiryDate: string;
  status: string;
  productConfigVersion: number;
  events: { at: string; type: string; by: Actor; reason: string }[];
  freezeSource?: 'REVIEW' | 'MANUAL';
  lastReviewedAt?: string;
  nextReviewDueAt?: string;
  renewalOf?: string;
  renewedBy?: string;
  renewal: {
    windowOpensAt: string;
    due: boolean;
    openApplication: { _id: string; applicationNumber: string; status: string } | null;
  };
  openReview: { _id: string; reviewNumber: string; status: string } | null;
  reviews?: LimitReview[];
  /** A manual freeze, unfreeze or cancel waiting for the LIMIT_ACTION workflow's checkers. */
  pendingAction?: {
    action: 'FREEZE' | 'UNFREEZE' | 'CANCEL';
    reason: string;
    requestedBy: Actor;
    requestedAt: string;
    run: WorkflowRun;
  } | null;
}

export type ReviewAction = 'NO_CHANGE' | 'DECREASE' | 'INCREASE' | 'FREEZE' | 'UNFREEZE' | 'CANCEL';

export interface LimitReview {
  _id: string;
  reviewNumber: string;
  creditLimitId: string;
  limitNumber: string;
  applicationId: string;
  customer: { nrc: string; fullName: string };
  trigger: 'SCHEDULED' | 'MANUAL';
  requestedBy: Actor;
  runAt: string;
  configVersion: number;
  before: { status: string; approvedLimit: number; availableLimit: number; grade: string; segment: string };
  snapshot?: {
    facts: Record<string, unknown>;
    ruleResults: RuleResult[];
    score: Assessment['score'];
    income: Assessment['income'];
    limit: Assessment['limit'];
    screening: Assessment['screening'];
    guarantors: GuarantorCheck[];
    origin: { segment: string; grade: string; assessedIncome: number };
  };
  recommendation: { action: ReviewAction; proposedLimit: number; maxEligibleLimit: number; reasons: { code: string; message: string }[] };
  autoAction?: { action: string; at: string };
  status: 'CLOSED' | 'PENDING_DECISION' | 'PROPOSED' | 'APPLIED' | 'SUPERSEDED';
  proposal?: { action: ReviewAction; newLimit?: number; comment: string; by: Actor; at: string; run?: WorkflowRun };
  decision?: { outcome: string; comment?: string; by: Actor; at: string };
  rejectedProposals: { action: ReviewAction; newLimit?: number; comment: string; by: Actor; rejectedBy: Actor; rejectedAt: string }[];
  closedNote?: string;
}

export interface ChangeRequest {
  _id: string;
  requestNumber: string;
  entityType: 'PRODUCT_CONFIG' | 'EMPLOYER' | 'NEGATIVE_LIST' | 'WORKFLOW';
  action: 'CREATE' | 'UPDATE' | 'DELETE';
  targetId?: string;
  payload: unknown;
  before?: unknown;
  summary: string;
  warnings?: { path: string; message: string }[];
  status: string;
  maker: Actor;
  makerComment?: string;
  checker?: Actor;
  checkerComment?: string;
  decidedAt?: string;
  createdAt: string;
}

// ---------------------------------------------------------------- workflows

export type WorkflowKey = 'APPLICATION_APPROVAL' | 'DOCUMENT_VERIFICATION' | 'LIMIT_ACTION';

export interface Condition {
  fact: string;
  operator: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'notIn' | 'between';
  value: unknown;
}

export interface WorkflowStepDef {
  name: string;
  roles: string[];
  /** Number of different people who must sign (1–5). */
  approvals: number;
  canReduceLimit?: boolean;
}

export interface WorkflowRoute {
  name: string;
  /** All must hold. Empty = catch-all (must be the last route). */
  when: Condition[];
  /** LIMIT_ACTION only: who may request the action. */
  makerRoles?: string[];
  steps: WorkflowStepDef[];
}

export interface WorkflowDefinition {
  key: WorkflowKey;
  name: string;
  description?: string;
  routes: WorkflowRoute[];
}

export interface ActiveWorkflow {
  key: WorkflowKey;
  /** 0 = built-in default, never changed. */
  version: number;
  definition: WorkflowDefinition;
  pendingChange: { _id: string; requestNumber: string; maker: Actor; createdAt: string } | null;
}

export interface WorkflowFact {
  key: string;
  label: string;
  kind: 'number' | 'boolean' | 'enum' | 'text';
  values?: string[];
  unit?: string;
}

export interface WorkflowCatalogue {
  facts: Record<WorkflowKey, WorkflowFact[]>;
  operators: Condition['operator'][];
  roles: string[];
  ruleCodes: { code: string; description: string }[];
  documentTypes: { type: string; label: string }[];
}

/** An indicative eligibility check run before a formal application. */
export interface PreAssessment {
  _id: string;
  number: string;
  createdAt: string;
  createdBy: { name: string; branchCode?: string };
  /** The applicant fields the check used. */
  applicant: Pick<
    Applicant,
    | 'fullName' | 'nrc' | 'dateOfBirth' | 'phone' | 'residenceYears' | 'employment'
    | 'payrollAccountNo' | 'mobileRegisteredOwnName' | 'declaredMonthlyIncome' | 'declaredMonthlyObligations'
  >;
  tenorMonths: number;
  outcome: 'ELIGIBLE' | 'REFER' | 'NOT_ELIGIBLE';
  indicativeRange?: { min: number; max: number };
  limitedBy?: string;
  /** Reject codes with the customer message, or the engine's reasons for a referral. */
  reasons: { code: string; message: string; messageMy?: string }[];
  /** Policy rules left for the formal application (documents, guarantors). */
  deferredChecks: string[];
  applicationId?: string;
}

// ---------------------------------------------------------------- eligibility tests

/** One run of the eligibility rules (E01–E14) over a set of test profiles. Test data only. */
export interface EligibilityBatch {
  _id: string;
  batchNumber: string;
  name: string;
  source: 'IMPORT' | 'GENERATED' | 'RERUN';
  fileName?: string;
  configVersion: number;
  createdBy: { name: string };
  createdAt: string;
  summary: {
    rows: number;
    eligible: number;
    notEligible: number;
    referred: number;
    reducedOffers: number;
    totalOffered: number;
    /** Profiles rejected with each reject code. */
    rejectCounts: Record<string, number>;
    groups: Record<string, { total: number; eligible: number; matched: number }>;
    /** How the results compare with what the profiles were built to show. */
    expectation: { checked: number; matched: number; mismatched: number };
    testCases: { testCase: string; customerId: string; note: string; expected: string; actual: string; match: boolean | null }[];
  };
  /** Data-quality report; only on the single-batch response. */
  quality?: {
    rows: number;
    summary: string[];
    structure: { code: string; message: string }[];
    issues: { code: string; severity: 'ERROR' | 'WARNING' | 'INFO'; field: string; message: string; count: number; examples: string[] }[];
    coverage: { rule: string; rejectCode: string | null; description: string; failing: number; failingAlone: number }[];
    mix: { group: string; planned: number; actual: number }[];
  };
}

/** The result for one profile of a batch. */
export interface EligibilityRow {
  _id: string;
  seq: number;
  rowNumber?: number;
  customerId: string;
  group?: string;
  testCase?: string;
  profile: Record<string, unknown>;
  result: {
    eligible: boolean;
    referred: boolean;
    segment: string;
    rejectCodes: string[];
    messages: { rejectCode: string; en: string; my: string }[];
    failedRules: string[];
    eligibleAmount: number;
    offeredAmount: number;
    reducedOffer: boolean;
    bindingConstraint: string;
  };
  expected?: { result: string; rejectCodes: string[]; reducedOffer: boolean | null };
  /** null = the profile carries no expected result. */
  match: boolean | null;
  mismatch?: string;
}
