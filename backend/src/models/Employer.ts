import { Schema, model } from 'mongoose';
import { EMPLOYER_TIERS } from '../modules/config/productConfig.schema.js';

const employerSchema = new Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true },
    tier: { type: String, enum: EMPLOYER_TIERS, required: true },
    /** Salary paid through the bank under an agreement: qualifies staff for the PAYROLL segment. */
    isPayrollPartner: { type: Boolean, default: false },
    /** Maximum total approved limits for staff of this employer. null = no cap. */
    exposureCap: { type: Number, default: null },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export const Employer = model('Employer', employerSchema);
