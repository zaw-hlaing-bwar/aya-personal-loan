import { Schema, model } from 'mongoose';

const productConfigSchema = new Schema(
  {
    productCode: { type: String, required: true },
    version: { type: Number, required: true },
    status: { type: String, enum: ['ACTIVE', 'SUPERSEDED'], required: true },
    params: { type: Schema.Types.Mixed, required: true },
    maker: { userId: String, name: String },
    checker: { userId: String, name: String },
    changeRequestId: String,
    effectiveFrom: { type: Date, default: () => new Date() },
  },
  { timestamps: true, minimize: false },
);
productConfigSchema.index({ productCode: 1, version: 1 }, { unique: true });
productConfigSchema.index(
  { productCode: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: 'ACTIVE' } },
);

export const ProductConfig = model('ProductConfig', productConfigSchema);
