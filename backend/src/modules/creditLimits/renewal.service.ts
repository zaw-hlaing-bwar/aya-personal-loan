/**
 * Renewal: from a configurable window before expiry, a branch officer starts a
 * RENEWAL application pre-filled from the limit's application (applicant,
 * guarantors and, optionally, copies of the documents, which must be verified again).
 * It then goes through the normal assessment and step-by-step approval.
 */
import { Types } from 'mongoose';
import { Actor, actorRef } from '../../common/actor.js';
import { addDays } from '../../common/money.js';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors.js';
import { MAKER_ROLES } from '../../common/roles.js';
import { Application, OPEN_STATUSES } from '../../models/Application.js';
import { CreditLimit } from '../../models/CreditLimit.js';
import { nextNumber } from '../../models/Counter.js';
import { hasRole } from '../../middleware/auth.js';
import { audit } from '../audit/audit.service.js';
import { getActiveConfig } from '../config/config.service.js';
import { storage } from '../documents/storage.js';
import { pushTimeline, visibilityFilter } from '../applications/applications.service.js';

export const renewalWindowOpensAt = (expiryDate: Date, windowDays: number) => addDays(expiryDate, -windowDays);

export async function startRenewal(actor: Actor, limitId: string) {
  if (!hasRole(actor, ...MAKER_ROLES)) throw forbidden('Only branch officers can start a renewal');
  const limit = await CreditLimit.findById(limitId);
  if (!limit) throw notFound('Credit limit');
  const source = await Application.findOne({ _id: limit.applicationId, ...visibilityFilter(actor) });
  if (!source) throw notFound('Credit limit');

  if (limit.status !== 'ACTIVE') {
    throw conflict(
      limit.status === 'FROZEN'
        ? 'This limit is frozen. Resolve its review before renewing.'
        : `Only active limits can be renewed (this one is ${limit.status}). Start a new application instead.`,
    );
  }
  const { params } = await getActiveConfig();
  const opensAt = renewalWindowOpensAt(limit.expiryDate, params.renewal.windowDays);
  if (new Date() < opensAt) {
    throw badRequest(`Renewal opens on ${opensAt.toISOString().slice(0, 10)} (${params.renewal.windowDays} days before expiry)`, undefined, 'RENEWAL_NOT_OPEN');
  }
  const open = await Application.findOne({ 'applicant.nrc': limit.customer?.nrc, status: { $in: OPEN_STATUSES } }).lean();
  if (open) throw conflict(`Customer already has an open application ${open.applicationNumber} (${open.status})`);

  // Copy guarantors with new ids, remembering the mapping for their documents.
  const idMap = new Map<string, Types.ObjectId>();
  const guarantors = source.guarantors.map((g) => {
    const { _id, ...rest } = g.toObject();
    const newId = new Types.ObjectId();
    idMap.set(String(_id), newId);
    return { ...rest, _id: newId };
  });

  const documents = [];
  const copied: string[] = [];
  if (params.renewal.copyDocuments) {
    try {
      for (const d of source.documents.filter((x) => x.status !== 'REJECTED' && x.storedName)) {
        if (d.owner === 'GUARANTOR' && !idMap.has(String(d.guarantorId))) continue;
        const storedName = await storage.copy(d.storedName!);
        copied.push(storedName);
        documents.push({
          type: d.type,
          owner: d.owner,
          guarantorId: d.owner === 'GUARANTOR' ? idMap.get(String(d.guarantorId)) : undefined,
          fileName: d.fileName,
          storedName,
          mimeType: d.mimeType,
          size: d.size,
          uploadedBy: actorRef(actor),
          uploadedAt: new Date(),
          status: 'PENDING' as const,
          remark: `Copied from ${source.applicationNumber}; verify again`,
        });
      }
    } catch (e) {
      await Promise.all(copied.map((n) => storage.remove(n)));
      throw e;
    }
  }

  const { _id: _a, cbsCustomerId: _c, ...applicant } = source.toObject().applicant as Record<string, unknown>;
  const app = new Application({
    applicationNumber: await nextNumber('PL'),
    type: 'RENEWAL',
    renewalOfLimitId: limit._id,
    status: 'DRAFT',
    maker: { ...actorRef(actor), branchCode: actor.branchCode },
    applicant: { ...applicant, cbsCustomerId: source.applicant.cbsCustomerId },
    requestedLimit: limit.approvedLimit,
    tenorMonths: source.tenorMonths,
    purpose: `Renewal of ${limit.limitNumber}`,
    guarantors,
    documents,
  });
  pushTimeline(app, actor, 'CREATED', 'DRAFT', `Renewal of ${limit.limitNumber} (from ${source.applicationNumber})`);
  try {
    await app.save();
  } catch (e) {
    await Promise.all(copied.map((n) => storage.remove(n)));
    throw e;
  }
  await audit(actor, 'RENEWAL_STARTED', 'Application', String(app._id), {
    limit: limit.limitNumber,
    from: source.applicationNumber,
    documentsCopied: documents.length,
  });
  return app;
}
