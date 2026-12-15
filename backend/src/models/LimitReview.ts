import { Schema, model, InferSchemaType, HydratedDocument } from 'mongoose';
import { runStepSchema } from './runStep.js';

export const REVIEW_ACTIONS = ['NO_CHANGE', 'DECREASE', 'INCREASE', 'FREEZE', 'UNFREEZE', 'CANCEL'] as const;
export type ReviewAction = (typeof REVIEW_ACTIONS)[number];

/**
 * CLOSED          nothing to decide
 * PENDING_DECISION waiting for a credit analyst to propose an action
 * PROPOSED        waiting for a checker to approve the proposal
 * APPLIED         the approved action was applied to the limit
 * SUPERSEDED      the limit stopped being live (renewed, cancelled, expired) before a decision
 */
export const REVIEW_STATUSES = ['CLOSED', 'PENDING_DECISION', 'PROPOSED', 'APPLIED', 'SUPERSEDED'] as const;
export const OPEN_REVIEW_STATUSES = ['PENDING_DECISION', 'PROPOSED'] as const;

const actorRef = { userId: String, name: String };

const limitReviewSchema = new Schema(
  {
    reviewNumber: { type: String, required: true, unique: true },
    creditLimitId: { type: Schema.Types.ObjectId, ref: 'CreditLimit', required: true, index: true },
    limitNumber: String,
    applicationId: { type: Schema.Types.ObjectId, ref: 'Application' },
    customer: { nrc: String, fullName: String },
    trigger: { type: String, enum: ['SCHEDULED', 'MANUAL'], required: true },
    requestedBy: actorRef,
    runAt: { type: Date, required: true },
    configVersion: Number,
    /** Limit as it was when the review ran. */
    before: { status: String, approvedLimit: Number, availableLimit: Number, grade: String, segment: String },
    /** Inputs and results, kept so the review can be reproduced. */
    snapshot: { type: Schema.Types.Mixed },
    recommendation: {
      action: { type: String, enum: REVIEW_ACTIONS },
      proposedLimit: Number,
      /** Highest limit an increase may go to. */
      maxEligibleLimit: Number,
      reasons: [{ _id: false, code: String, message: String }],
    },
    autoAction: { action: String, at: Date },
    status: { type: String, enum: REVIEW_STATUSES, required: true, index: true },
    proposal: {
      action: { type: String, enum: REVIEW_ACTIONS },
      newLimit: Number,
      comment: String,
      by: actorRef,
      at: Date,
      /** LIMIT_ACTION workflow run for the proposal. */
      run: { workflowVersion: Number, routeName: String, currentStep: { type: Number, default: 0 }, steps: [runStepSchema] },
    },
    decision: {
      outcome: { type: String, enum: ['APPROVED', 'REJECTED'] },
      comment: String,
      by: actorRef,
      at: Date,
    },
    /** Earlier proposals that a checker rejected. */
    rejectedProposals: { type: [Schema.Types.Mixed], default: [] },
    closedNote: String,
  },
  { timestamps: true, minimize: false, optimisticConcurrency: true },
);

limitReviewSchema.index({ creditLimitId: 1, status: 1 });

export type LimitReviewData = InferSchemaType<typeof limitReviewSchema>;
export type LimitReviewDocument = HydratedDocument<LimitReviewData>;
export const LimitReview = model('LimitReview', limitReviewSchema);
