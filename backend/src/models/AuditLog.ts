import { Schema, model } from 'mongoose';

const auditLogSchema = new Schema({
  at: { type: Date, default: () => new Date(), index: true },
  actor: { userId: String, name: String },
  action: { type: String, required: true },
  entityType: { type: String, required: true },
  entityId: { type: String, required: true },
  details: { type: Schema.Types.Mixed },
});
auditLogSchema.index({ entityType: 1, entityId: 1, at: -1 });

// Audit log is append-only.
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete'] as const) {
  auditLogSchema.pre(op, function () {
    throw new Error('Audit log is append-only');
  });
}

export const AuditLog = model('AuditLog', auditLogSchema);
