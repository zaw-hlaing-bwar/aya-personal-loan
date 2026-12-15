import { Schema, model } from 'mongoose';

/** One run of the AYAPay eligibility check over a set of synthetic profiles (imported or generated). */
const eligibilityBatchSchema = new Schema(
  {
    batchNumber: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    source: { type: String, enum: ['IMPORT', 'GENERATED', 'RERUN'], required: true },
    fileName: String,
    rerunOf: { type: Schema.Types.ObjectId, ref: 'EligibilityBatch' },
    configVersion: { type: Number, required: true },
    createdBy: { userId: String, name: String },
    summary: { type: Schema.Types.Mixed, required: true },
    quality: { type: Schema.Types.Mixed },
  },
  { timestamps: true, minimize: false },
);
eligibilityBatchSchema.index({ createdAt: -1 });
export const EligibilityBatch = model('EligibilityBatch', eligibilityBatchSchema);

/** The result for one profile in a batch. */
const eligibilityResultSchema = new Schema(
  {
    batchId: { type: Schema.Types.ObjectId, ref: 'EligibilityBatch', required: true },
    seq: { type: Number, required: true },
    rowNumber: Number,
    customerId: String,
    group: String,
    testCase: String,
    profile: { type: Schema.Types.Mixed, required: true },
    result: { type: Schema.Types.Mixed, required: true },
    expected: { type: Schema.Types.Mixed },
    /** null = the profile carries no expected result. */
    match: { type: Boolean, default: null },
    mismatch: String,
  },
  { minimize: false },
);
eligibilityResultSchema.index({ batchId: 1, seq: 1 }, { unique: true });
eligibilityResultSchema.index({ batchId: 1, 'result.eligible': 1 });
eligibilityResultSchema.index({ batchId: 1, match: 1 });
export const EligibilityResult = model('EligibilityResult', eligibilityResultSchema);
