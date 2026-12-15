import { Schema, model } from 'mongoose';
import { WORKFLOW_KEYS } from '../modules/workflows/workflow.schema.js';

/** Versioned workflow definitions. One ACTIVE version per key; changes come through change requests. */
const workflowSchema = new Schema(
  {
    key: { type: String, enum: WORKFLOW_KEYS, required: true },
    version: { type: Number, required: true },
    status: { type: String, enum: ['ACTIVE', 'SUPERSEDED'], required: true },
    definition: { type: Schema.Types.Mixed, required: true },
    maker: { userId: String, name: String },
    checker: { userId: String, name: String },
    changeRequestId: String,
  },
  { timestamps: true, minimize: false },
);
workflowSchema.index({ key: 1, version: 1 }, { unique: true });
workflowSchema.index({ key: 1, status: 1 }, { unique: true, partialFilterExpression: { status: 'ACTIVE' } });

export const Workflow = model('Workflow', workflowSchema);
