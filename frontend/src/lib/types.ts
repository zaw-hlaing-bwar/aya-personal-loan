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
    employmentType: string;
    position?: string;
    employmentMonths: number;
  };
  declaredMonthlyIncome: number;
  declaredMonthlyObligations: number;
  documentedMonthlyIncome?: number | null;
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
}

export interface ApprovalStep {
  seq: number;
  name: string;
  role: string;
  status: 'WAITING' | 'PENDING' | 'APPROVED' | 'RETURNED' | 'REJECTED';
  actedBy?: Actor;
  actedAt?: string;
  comment?: string;
  reasonCode?: string;
  approvedLimit?: number;
}

export interface ApprovalRound {
  round: number;
  tierName: string;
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
    monthlyObligations: number;
    bufferedObligations: number;
    dbrCapPct: number;
    maxInstalment: number;
    instalmentAtFullDraw: number;
    dbrAtFullDrawPct: number | null;
    assumedTenorMonths: number;
  };
  recommendation: 'APPROVE' | 'REFER' | 'DECLINE';
  autoDecline: boolean;
  reasons: { code: string; message: string }[];
  approvalTier: { name: string; steps: { name: string; role: string }[] } | null;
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
  approval?: { tierName: string; currentStep: number; steps: Pick<ApprovalStep, 'name' | 'role' | 'status'>[] };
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
  proposal?: { action: ReviewAction; newLimit?: number; comment: string; by: Actor; at: string };
  decision?: { outcome: string; comment?: string; by: Actor; at: string };
  rejectedProposals: { action: ReviewAction; newLimit?: number; comment: string; by: Actor; rejectedBy: Actor; rejectedAt: string }[];
  closedNote?: string;
}

export interface ChangeRequest {
  _id: string;
  requestNumber: string;
  entityType: 'PRODUCT_CONFIG' | 'EMPLOYER' | 'NEGATIVE_LIST';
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
