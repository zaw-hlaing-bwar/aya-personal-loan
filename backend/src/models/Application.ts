import { Schema, model, InferSchemaType, HydratedDocument } from 'mongoose';
import { runStepSchema } from './runStep.js';

export const APPLICATION_STATUSES = [
  'DRAFT',
  'PENDING_APPROVAL',
  'RETURNED',
  'DECLINED',
  'OFFERED',
  'OFFER_REJECTED',
  'OFFER_EXPIRED',
  'LIMIT_ACTIVE',
  'WITHDRAWN',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** Statuses in which an application blocks a new one for the same NRC. */
export const OPEN_STATUSES: ApplicationStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'RETURNED', 'OFFERED'];
/** Statuses in which a guarantor's guarantee counts as live. */
export const LIVE_GUARANTEE_STATUSES: ApplicationStatus[] = ['PENDING_APPROVAL', 'OFFERED', 'LIMIT_ACTIVE'];
/** Statuses in which the maker can edit the application. */
export const EDITABLE_STATUSES: ApplicationStatus[] = ['DRAFT', 'RETURNED'];

const actorRef = { userId: String, name: String };

const addressSchema = new Schema(
  { line: String, township: String, region: String },
  { _id: false },
);

const guarantorSchema = new Schema({
  fullName: { type: String, required: true },
  nrc: { type: String, required: true },
  dateOfBirth: { type: Date, required: true },
  phone: { type: String, required: true },
  address: addressSchema,
  relationship: { type: String, required: true },
  employerName: String,
  occupation: String,
  monthlyIncome: { type: Number, required: true },
});

const documentSchema = new Schema({
  type: { type: String, required: true },
  owner: { type: String, enum: ['APPLICANT', 'GUARANTOR'], required: true },
  guarantorId: { type: Schema.Types.ObjectId },
  fileName: String,
  storedName: String,
  mimeType: String,
  size: Number,
  uploadedBy: actorRef,
  uploadedAt: { type: Date, default: () => new Date() },
  status: { type: String, enum: ['PENDING', 'VERIFIED', 'REJECTED'], default: 'PENDING' },
  verifiedBy: actorRef,
  verifiedAt: Date,
  remark: String,
  /** Document verification workflow run: VERIFIED once every step has its checkers. */
  verification: {
    workflowVersion: Number,
    routeName: String,
    currentStep: { type: Number, default: 0 },
    steps: [runStepSchema],
  },
});

const approvalRoundSchema = new Schema(
  {
    round: Number,
    /** Name of the approval workflow route (formerly the approval tier). */
    tierName: String,
    workflowVersion: Number,
    proposedLimit: Number,
    startedAt: Date,
    endedAt: Date,
    outcome: { type: String, enum: ['IN_PROGRESS', 'APPROVED', 'RETURNED', 'REJECTED', 'WITHDRAWN'] },
    currentStep: Number,
    steps: [runStepSchema],
  },
  { _id: false },
);

const applicantSchema = new Schema(
  {
    fullName: { type: String, required: true },
    nrc: { type: String, required: true, index: true },
    dateOfBirth: { type: Date, required: true },
    gender: { type: String, enum: ['M', 'F', 'OTHER'] },
    maritalStatus: { type: String, enum: ['SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED'] },
    phone: { type: String, required: true },
    email: String,
    address: addressSchema,
    residenceYears: { type: Number, default: 0 },
    dependents: { type: Number, default: 0 },
    cbsCustomerId: String,
    employment: {
      employerId: { type: Schema.Types.ObjectId, ref: 'Employer' },
      employerName: String,
      employmentType: { type: String, enum: ['SALARIED', 'GOVERNMENT', 'SELF_EMPLOYED', 'PART_TIME', 'PAID_VOLUNTEER'] },
      position: String,
      employmentMonths: { type: Number, default: 0 },
      /** E07: current job start; when under 2 years, the previous job's dates are needed. */
      joinDate: Date,
      previousJobStart: Date,
      previousJobEnd: Date,
      /** E08: part-time and paid volunteers only. */
      contractEndDate: Date,
    },
    /** E05: 11-digit AYA Bank account or AYAPay wallet the salary is paid into. */
    payrollAccountNo: String,
    /** E03: confirmed with the mobile operator / by the officer. */
    mobileRegisteredOwnName: Boolean,
    /** E11: issue date of the HR confirmation letter. */
    hrLetterDate: Date,
    declaredMonthlyIncome: { type: Number, required: true },
    /** Monthly debt payments to other lenders, as declared by the customer. */
    declaredMonthlyObligations: { type: Number, default: 0 },
    /** Income confirmed by the officer from payslips/statements (used for NTB and to cap ETB). */
    documentedMonthlyIncome: Number,
  },
  { _id: false },
);

const applicationSchema = new Schema(
  {
    applicationNumber: { type: String, required: true, unique: true },
    productCode: { type: String, default: 'PL' },
    /** NEW = first limit; RENEWAL = replaces an expiring limit. */
    type: { type: String, enum: ['NEW', 'RENEWAL'], default: 'NEW' },
    renewalOfLimitId: { type: Schema.Types.ObjectId, ref: 'CreditLimit', index: true },
    status: { type: String, enum: APPLICATION_STATUSES, default: 'DRAFT', index: true },
    maker: { userId: { type: String, index: true }, name: String, branchCode: String },

    applicant: { type: applicantSchema, required: true },

    requestedLimit: { type: Number, required: true },
    /** E09: loan tenor chosen by the customer (months). */
    tenorMonths: Number,
    purpose: String,

    guarantors: [guarantorSchema],
    documents: [documentSchema],

    /** Snapshot of the last assessment run: inputs, rules, score, limit and recommendation. */
    assessment: { type: Schema.Types.Mixed },
    assessmentHistory: { type: [Schema.Types.Mixed], default: [] },

    approval: approvalRoundSchema,
    approvalHistory: [approvalRoundSchema],

    finalDecision: {
      decision: { type: String, enum: ['APPROVED', 'DECLINED'] },
      approvedLimit: Number,
      decidedAt: Date,
      decidedBy: actorRef,
      auto: Boolean,
      reasons: [String],
    },

    offer: {
      limit: Number,
      currency: String,
      interestRatePct: Number,
      processingFeePct: Number,
      limitValidityMonths: Number,
      issuedAt: Date,
      expiresAt: Date,
      status: { type: String, enum: ['OFFERED', 'ACCEPTED', 'REJECTED', 'EXPIRED'] },
      respondedAt: Date,
      acceptanceMethod: { type: String, enum: ['SIGNATURE', 'OTP'] },
      recordedBy: actorRef,
      comment: String,
    },

    creditLimitId: { type: Schema.Types.ObjectId, ref: 'CreditLimit' },
    submittedAt: Date,

    timeline: [
      {
        _id: false,
        at: { type: Date, default: () => new Date() },
        by: actorRef,
        action: String,
        fromStatus: String,
        toStatus: String,
        comment: String,
      },
    ],
  },
  // optimisticConcurrency: two approvers acting at once cannot both win.
  { timestamps: true, minimize: false, optimisticConcurrency: true },
);

applicationSchema.index({ 'guarantors.nrc': 1, status: 1 });
applicationSchema.index({ 'approval.steps.role': 1, status: 1 });
applicationSchema.index({ 'approval.steps.roles': 1, status: 1 });

export type ApplicationData = InferSchemaType<typeof applicationSchema>;
export type ApplicationDocument = HydratedDocument<ApplicationData>;
export const Application = model('Application', applicationSchema);
