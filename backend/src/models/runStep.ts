import { Schema } from 'mongoose';

/** Step of a workflow run, embedded in what it approves (application, document, limit action). */
export const runStepSchema = new Schema(
  {
    seq: Number,
    name: String,
    role: String,
    roles: [String],
    approvalsRequired: { type: Number, default: 1 },
    canReduceLimit: { type: Boolean, default: false },
    status: { type: String, enum: ['WAITING', 'PENDING', 'APPROVED', 'RETURNED', 'REJECTED'], default: 'WAITING' },
    approvals: [{ _id: false, userId: String, name: String, at: Date, comment: String, approvedLimit: Number }],
    actedBy: { userId: String, name: String },
    actedAt: Date,
    comment: String,
    reasonCode: String,
    approvedLimit: Number,
  },
  { _id: false },
);
