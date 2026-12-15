import { Schema, model } from 'mongoose';

export const CHANGE_ENTITY_TYPES = ['PRODUCT_CONFIG', 'EMPLOYER', 'NEGATIVE_LIST', 'WORKFLOW'] as const;
export type ChangeEntityType = (typeof CHANGE_ENTITY_TYPES)[number];
export const CHANGE_ACTIONS = ['CREATE', 'UPDATE', 'DELETE'] as const;
export type ChangeAction = (typeof CHANGE_ACTIONS)[number];

const changeRequestSchema = new Schema(
  {
    requestNumber: { type: String, required: true, unique: true },
    entityType: { type: String, enum: CHANGE_ENTITY_TYPES, required: true },
    action: { type: String, enum: CHANGE_ACTIONS, required: true },
    targetId: String,
    payload: { type: Schema.Types.Mixed },
    /** Snapshot of the target before the change, for the checker to compare. */
    before: { type: Schema.Types.Mixed },
    summary: String,
    /** Checks that passed with a caution when the request was raised (product configuration). */
    warnings: [{ _id: false, path: String, message: String }],
    status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'], default: 'PENDING', index: true },
    maker: { userId: String, name: String },
    makerComment: String,
    checker: { userId: String, name: String },
    checkerComment: String,
    decidedAt: Date,
    appliedEntityId: String,
  },
  { timestamps: true, minimize: false },
);

export const ChangeRequest = model('ChangeRequest', changeRequestSchema);
