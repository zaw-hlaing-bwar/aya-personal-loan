import { Schema, model, InferSchemaType, HydratedDocument } from 'mongoose';

export const LIMIT_STATUSES = ['ACTIVE', 'FROZEN', 'CANCELLED', 'EXPIRED', 'RENEWED'] as const;
/** Statuses in which a limit is live (can be drawn or unfrozen) and is reviewed. */
export const LIVE_LIMIT_STATUSES = ['ACTIVE', 'FROZEN'] as const;

const creditLimitSchema = new Schema(
  {
    limitNumber: { type: String, required: true, unique: true },
    applicationId: { type: Schema.Types.ObjectId, ref: 'Application', required: true, unique: true },
    applicationNumber: String,
    customer: { nrc: { type: String, index: true }, fullName: String, cbsCustomerId: String, phone: String },
    employerId: { type: Schema.Types.ObjectId, ref: 'Employer', index: true },
    segment: String,
    grade: String,
    currency: { type: String, default: 'MMK' },
    approvedLimit: { type: Number, required: true },
    /** Drawdowns happen outside the LOS; kept here so the servicing system can update it. */
    availableLimit: { type: Number, required: true },
    interestRatePct: Number,
    processingFeePct: Number,
    validFrom: { type: Date, required: true },
    expiryDate: { type: Date, required: true, index: true },
    status: { type: String, enum: LIMIT_STATUSES, default: 'ACTIVE', index: true },
    productConfigVersion: Number,
    /** Who froze it: REVIEW (periodic review) or MANUAL. A review only recommends unfreezing its own freezes. */
    freezeSource: { type: String, enum: ['REVIEW', 'MANUAL'] },
    lastReviewedAt: Date,
    nextReviewDueAt: { type: Date, index: true },
    lastReviewId: { type: Schema.Types.ObjectId, ref: 'LimitReview' },
    /** Renewal chain. */
    renewalOf: { type: Schema.Types.ObjectId, ref: 'CreditLimit' },
    renewedBy: { type: Schema.Types.ObjectId, ref: 'CreditLimit' },
    events: [
      {
        _id: false,
        at: { type: Date, default: () => new Date() },
        // `type` must be wrapped, or Mongoose reads it as the element's type.
        type: { type: String },
        by: { userId: String, name: String },
        reason: String,
      },
    ],
  },
  { timestamps: true },
);

export type CreditLimitDocument = HydratedDocument<InferSchemaType<typeof creditLimitSchema>>;
export const CreditLimit = model('CreditLimit', creditLimitSchema);
