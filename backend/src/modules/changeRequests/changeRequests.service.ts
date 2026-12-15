/**
 * Maker-checker for configuration and master data: product configuration,
 * employer master and the internal negative list. Nothing changes until a
 * second, different user approves the request.
 */
import { z } from 'zod';
import { Actor, actorRef } from '../../common/actor.js';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors.js';
import { CONFIG_CHECKER_ROLES, CONFIG_MAKER_ROLES } from '../../common/roles.js';
import { nrcSchema, objectIdSchema, parse } from '../../common/validate.js';
import { ChangeAction, ChangeEntityType, ChangeRequest } from '../../models/ChangeRequest.js';
import { nextNumber } from '../../models/Counter.js';
import { Employer } from '../../models/Employer.js';
import { NEGATIVE_CATEGORIES, NegativeListEntry } from '../../models/NegativeListEntry.js';
import { ProductConfig } from '../../models/ProductConfig.js';
import { hasRole } from '../../middleware/auth.js';
import { audit } from '../audit/audit.service.js';
import { getActiveConfig } from '../config/config.service.js';
import { checkProposal } from '../config/proposalChecks.js';
import { EMPLOYER_TIERS, productParamsSchema } from '../config/productConfig.schema.js';
import { applyWorkflowChange, prepareWorkflowChange } from '../workflows/workflow.service.js';

const employerFields = z.object({
  code: z.string().min(2).max(20).regex(/^[A-Z0-9-]+$/i).transform((s) => s.toUpperCase()),
  name: z.string().min(2),
  tier: z.enum(EMPLOYER_TIERS),
  // Optional, not defaulted: UPDATE uses .partial(), and zod 4 would fill defaults there.
  // Mongoose applies the defaults on create.
  isPayrollPartner: z.boolean().optional(),
  exposureCap: z.number().positive().nullable().optional(),
  active: z.boolean().optional(),
});

const negativeFields = z.object({
  nrc: nrcSchema,
  name: z.string().min(2),
  category: z.enum(NEGATIVE_CATEGORIES),
  reason: z.string().min(3),
});

export const createChangeRequestSchema = z.object({
  entityType: z.enum(['PRODUCT_CONFIG', 'EMPLOYER', 'NEGATIVE_LIST', 'WORKFLOW']),
  action: z.enum(['CREATE', 'UPDATE', 'DELETE']),
  targetId: z.string().optional(),
  payload: z.unknown(),
  comment: z.string().max(1000).optional(),
});

interface Prepared {
  targetId?: string;
  payload: unknown;
  before?: unknown;
  summary: string;
  warnings?: { path: string; message: string }[];
}

async function prepare(entityType: ChangeEntityType, action: ChangeAction, targetId: string | undefined, payload: unknown): Promise<Prepared> {
  if (entityType === 'PRODUCT_CONFIG') {
    if (action !== 'UPDATE') throw badRequest('Product configuration only supports UPDATE');
    const active = await getActiveConfig();
    const check = checkProposal(payload);
    if (!check.params) throw badRequest('Validation failed', check.errors, 'VALIDATION_ERROR');
    const params = check.params;
    return {
      targetId: active.id,
      payload: { baseVersion: active.version, params },
      before: { version: active.version, params: active.params },
      summary: `Product configuration v${active.version} → v${active.version + 1}`,
      warnings: check.warnings,
    };
  }

  if (entityType === 'WORKFLOW') {
    if (action !== 'UPDATE') throw badRequest('Workflows only support UPDATE');
    return prepareWorkflowChange(payload);
  }

  if (entityType === 'EMPLOYER') {
    if (action === 'CREATE') {
      const data = parse(employerFields, payload);
      if (await Employer.exists({ code: data.code })) throw conflict(`Employer code ${data.code} already exists`);
      return { payload: data, summary: `Add employer ${data.name} (${data.code})` };
    }
    const id = parse(objectIdSchema, targetId);
    const existing = await Employer.findById(id).lean();
    if (!existing) throw notFound('Employer');
    if (action === 'UPDATE') {
      const data = parse(employerFields.omit({ code: true }).partial(), payload);
      return { targetId: id, payload: data, before: existing, summary: `Update employer ${existing.name}` };
    }
    return { targetId: id, payload: {}, before: existing, summary: `Deactivate employer ${existing.name}` };
  }

  // NEGATIVE_LIST
  if (action === 'CREATE') {
    const data = parse(negativeFields, payload);
    if (await NegativeListEntry.exists({ nrc: data.nrc, status: 'ACTIVE' })) {
      throw conflict(`${data.nrc} is already on the negative list`);
    }
    return { payload: data, summary: `Add ${data.name} (${data.nrc}) to negative list` };
  }
  if (action === 'DELETE') {
    const id = parse(objectIdSchema, targetId);
    const existing = await NegativeListEntry.findById(id).lean();
    if (!existing || existing.status !== 'ACTIVE') throw notFound('Active negative list entry');
    const data = parse(z.object({ reason: z.string().min(3) }), payload);
    return { targetId: id, payload: data, before: existing, summary: `Remove ${existing.name} (${existing.nrc}) from negative list` };
  }
  throw badRequest('Negative list entries can only be added or removed');
}

export async function createChangeRequest(actor: Actor, input: z.infer<typeof createChangeRequestSchema>) {
  if (!hasRole(actor, ...CONFIG_MAKER_ROLES)) throw forbidden('Only risk administrators can propose changes');
  const prepared = await prepare(input.entityType, input.action, input.targetId, input.payload);

  if (prepared.targetId || input.entityType === 'PRODUCT_CONFIG') {
    const dup = await ChangeRequest.exists({
      entityType: input.entityType,
      status: 'PENDING',
      ...(input.entityType === 'PRODUCT_CONFIG' ? {} : { targetId: prepared.targetId }),
    });
    if (dup) throw conflict('There is already a pending change request for this item');
  }

  const cr = await ChangeRequest.create({
    requestNumber: await nextNumber('CR'),
    entityType: input.entityType,
    action: input.action,
    targetId: prepared.targetId,
    payload: prepared.payload,
    before: prepared.before,
    summary: prepared.summary,
    warnings: prepared.warnings ?? [],
    maker: actorRef(actor),
    makerComment: input.comment,
  });
  await audit(actor, 'CHANGE_REQUESTED', 'ChangeRequest', String(cr._id), { summary: cr.summary });
  return cr;
}

async function apply(cr: InstanceType<typeof ChangeRequest>, checker: Actor): Promise<string> {
  const payload = cr.payload as Record<string, unknown>;

  if (cr.entityType === 'PRODUCT_CONFIG') {
    const active = await getActiveConfig();
    if (active.version !== payload.baseVersion) {
      throw conflict(
        `Configuration changed since this request was made (now v${active.version}, request based on v${payload.baseVersion as number}). Reject it and propose again.`,
      );
    }
    // Re-validate: the schema may have tightened since the request was raised.
    const params = parse(productParamsSchema, payload.params);
    const superseded = await ProductConfig.updateOne({ _id: active.id, status: 'ACTIVE' }, { status: 'SUPERSEDED' });
    if (superseded.modifiedCount !== 1) throw conflict('Configuration was changed concurrently. Try again.');
    const created = await ProductConfig.create({
      productCode: 'PL',
      version: active.version + 1,
      status: 'ACTIVE',
      params,
      maker: cr.maker,
      checker: actorRef(checker),
      changeRequestId: String(cr._id),
    });
    return String(created._id);
  }

  if (cr.entityType === 'WORKFLOW') return applyWorkflowChange(cr, checker);

  if (cr.entityType === 'EMPLOYER') {
    if (cr.action === 'CREATE') {
      if (await Employer.exists({ code: String(payload.code) })) throw conflict(`Employer code ${payload.code as string} already exists`);
      return String((await Employer.create(payload))._id);
    }
    const update = cr.action === 'DELETE' ? { active: false } : payload;
    const res = await Employer.updateOne({ _id: cr.targetId }, update);
    if (res.matchedCount !== 1) throw notFound('Employer');
    return cr.targetId!;
  }

  // NEGATIVE_LIST
  if (cr.action === 'CREATE') {
    if (await NegativeListEntry.exists({ nrc: String(payload.nrc), status: 'ACTIVE' })) {
      throw conflict(`${payload.nrc as string} is already on the negative list`);
    }
    return String((await NegativeListEntry.create({ ...payload, addedBy: cr.maker }))._id);
  }
  const res = await NegativeListEntry.updateOne(
    { _id: cr.targetId, status: 'ACTIVE' },
    { status: 'REMOVED', removedBy: cr.maker, removedAt: new Date(), removalReason: payload.reason },
  );
  if (res.matchedCount !== 1) throw notFound('Active negative list entry');
  return cr.targetId!;
}

export async function decideChangeRequest(actor: Actor, id: string, decision: 'APPROVE' | 'REJECT', comment?: string) {
  if (!hasRole(actor, ...CONFIG_CHECKER_ROLES)) throw forbidden('You cannot approve configuration changes');
  const cr = await ChangeRequest.findById(id);
  if (!cr) throw notFound('Change request');
  if (cr.status !== 'PENDING') throw conflict(`Change request is already ${cr.status}`);
  if (cr.maker?.userId === actor.userId) throw forbidden('Maker-checker: you cannot approve your own change request');
  if (decision === 'REJECT' && !comment) throw badRequest('A comment is required when rejecting');

  // Claim the request first so two checkers cannot apply it twice.
  const claimed = await ChangeRequest.updateOne(
    { _id: cr._id, status: 'PENDING' },
    { status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', checker: actorRef(actor), checkerComment: comment, decidedAt: new Date() },
  );
  if (claimed.modifiedCount !== 1) throw conflict('Change request was decided by someone else');

  if (decision === 'APPROVE') {
    try {
      const appliedId = await apply(cr, actor);
      await ChangeRequest.updateOne({ _id: cr._id }, { appliedEntityId: appliedId });
    } catch (e) {
      // Put it back so it can be rejected or retried.
      await ChangeRequest.updateOne(
        { _id: cr._id },
        { status: 'PENDING', $unset: { checker: 1, checkerComment: 1, decidedAt: 1 } },
      );
      throw e;
    }
  }
  await audit(actor, decision === 'APPROVE' ? 'CHANGE_APPROVED' : 'CHANGE_REJECTED', 'ChangeRequest', id, {
    summary: cr.summary,
    entityType: cr.entityType,
    comment,
  });
  return ChangeRequest.findById(id).lean();
}

export async function cancelChangeRequest(actor: Actor, id: string) {
  const cr = await ChangeRequest.findById(id);
  if (!cr) throw notFound('Change request');
  if (cr.maker?.userId !== actor.userId) throw forbidden('Only the maker can cancel a change request');
  if (cr.status !== 'PENDING') throw conflict(`Change request is already ${cr.status}`);
  cr.status = 'CANCELLED';
  await cr.save();
  await audit(actor, 'CHANGE_CANCELLED', 'ChangeRequest', id);
  return cr;
}
