import { Schema, model } from 'mongoose';

const bucket = { _id: false, key: String, count: Number, approved: Number, drawn: Number };

/**
 * End-of-day picture of the live limit portfolio (ACTIVE and FROZEN limits), one per
 * Myanmar calendar day. Taken by the hourly job (the last run of the day wins), so trends
 * can be reported without replaying history. Drawn amounts come from the servicing system.
 */
const portfolioSnapshotSchema = new Schema(
  {
    /** YYYY-MM-DD in Myanmar time. */
    date: { type: String, required: true, unique: true },
    takenAt: { type: Date, required: true },
    total: { count: Number, approved: Number, drawn: Number },
    byStatus: [bucket],
    bySegment: [bucket],
    byGrade: [bucket],
    byBranch: [bucket],
  },
  { timestamps: false },
);

export const PortfolioSnapshot = model('PortfolioSnapshot', portfolioSnapshotSchema);
