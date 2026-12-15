import { AuditLog } from '../../models/AuditLog.js';
import { Actor } from '../../common/actor.js';

export async function audit(actor: Actor, action: string, entityType: string, entityId: string, details?: unknown) {
  await AuditLog.create({ actor: { userId: actor.userId, name: actor.fullName }, action, entityType, entityId, details });
}
