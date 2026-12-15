import { Schema, model, InferSchemaType, HydratedDocument } from 'mongoose';

export const PRE_ASSESSMENT_OUTCOMES = ['ELIGIBLE', 'REFER', 'NOT_ELIGIBLE'] as const;
export type PreAssessmentOutcome = (typeof PRE_ASSESSMENT_OUTCOMES)[number];

/**
 * An indicative eligibility check run before a formal application. It is not a credit decision:
 * it is kept for audit and funnel analysis, and links to the application it led to, if any.
 */
const preAssessmentSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    createdBy: { userId: String, name: String, branchCode: String },
    consent: { given: { type: Boolean, required: true }, at: { type: Date, required: true } },
    /** The customer details as entered (the applicant fields the check uses). */
    applicant: { type: Schema.Types.Mixed, required: true },
    tenorMonths: { type: Number, required: true },
    outcome: { type: String, enum: PRE_ASSESSMENT_OUTCOMES, required: true },
    /** Absent when not eligible. */
    indicativeRange: { min: Number, max: Number },
    /** What caps the upper end of the range, e.g. affordability. */
    limitedBy: String,
    /** Reject codes with the customer message (English and Myanmar), or the engine's reasons for a referral. */
    reasons: [{ _id: false, code: String, message: String, messageMy: String }],
    /** Policy rules left for the formal application (documents, guarantors), by description. */
    deferredChecks: [String],
    configVersion: Number,
    /** Full engine output, so the result can be explained and reproduced. Absent when the check stopped early. */
    assessment: { type: Schema.Types.Mixed },
    applicationId: { type: Schema.Types.ObjectId, ref: 'Application' },
  },
  { timestamps: true },
);
preAssessmentSchema.index({ 'applicant.nrc': 1, createdAt: -1 });
preAssessmentSchema.index({ 'createdBy.branchCode': 1, createdAt: -1 });

export type PreAssessmentData = InferSchemaType<typeof preAssessmentSchema>;
export type PreAssessmentDocument = HydratedDocument<PreAssessmentData>;
export const PreAssessment = model('PreAssessment', preAssessmentSchema);
