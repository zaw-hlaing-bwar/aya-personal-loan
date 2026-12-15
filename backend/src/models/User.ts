import { Schema, model, InferSchemaType } from 'mongoose';
import { ROLES } from '../common/roles.js';

const userSchema = new Schema(
  {
    username: { type: String, required: true, unique: true, lowercase: true, trim: true },
    fullName: { type: String, required: true },
    passwordHash: { type: String, required: true, select: false },
    roles: { type: [{ type: String, enum: ROLES }], default: [] },
    branchCode: { type: String },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export type UserDoc = InferSchemaType<typeof userSchema>;
export const User = model('User', userSchema);
