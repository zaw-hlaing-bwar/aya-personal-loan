import { Schema, model } from 'mongoose';

export const NEGATIVE_CATEGORIES = ['DEFAULT', 'WRITE_OFF', 'FRAUD', 'COURT_CASE', 'OTHER'] as const;

const negativeListSchema = new Schema(
  {
    nrc: { type: String, required: true, index: true },
    name: { type: String, required: true },
    category: { type: String, enum: NEGATIVE_CATEGORIES, required: true },
    reason: { type: String, required: true },
    status: { type: String, enum: ['ACTIVE', 'REMOVED'], default: 'ACTIVE', index: true },
    addedBy: { userId: String, name: String },
    removedBy: { userId: String, name: String },
    removedAt: Date,
    removalReason: String,
  },
  { timestamps: true },
);

export const NegativeListEntry = model('NegativeListEntry', negativeListSchema);
