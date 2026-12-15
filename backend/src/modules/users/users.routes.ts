import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User } from '../../models/User.js';
import { ROLES } from '../../common/roles.js';
import { badRequest, notFound } from '../../common/errors.js';
import { objectIdSchema, parse } from '../../common/validate.js';
import { requireRoles } from '../../middleware/auth.js';
import { audit } from '../audit/audit.service.js';

export const usersRouter = Router();

const password = z
  .string()
  .min(10, 'At least 10 characters')
  .regex(/[A-Za-z]/, 'Must contain a letter')
  .regex(/\d/, 'Must contain a digit');

usersRouter.get('/', requireRoles('ADMIN'), async (_req, res) => {
  res.json(await User.find().sort({ username: 1 }).lean());
});

usersRouter.post('/', requireRoles('ADMIN'), async (req, res) => {
  const body = parse(
    z.object({
      username: z.string().min(3).regex(/^[a-z0-9._-]+$/i),
      fullName: z.string().min(1),
      password,
      roles: z.array(z.enum(ROLES)).min(1),
      branchCode: z.string().optional(),
    }),
    req.body,
  );
  const { password: pw, ...rest } = body;
  const user = await User.create({ ...rest, passwordHash: await bcrypt.hash(pw, 10) });
  await audit(req.actor, 'USER_CREATED', 'User', String(user._id), { username: user.username, roles: user.roles });
  const { passwordHash: _ph, ...safe } = user.toObject();
  res.status(201).json(safe);
});

usersRouter.patch('/:id', requireRoles('ADMIN'), async (req, res) => {
  const id = parse(objectIdSchema, req.params.id);
  const body = parse(
    z.object({
      fullName: z.string().min(1).optional(),
      roles: z.array(z.enum(ROLES)).min(1).optional(),
      branchCode: z.string().optional(),
      active: z.boolean().optional(),
      password: password.optional(),
    }),
    req.body,
  );
  if (id === req.actor.userId && (body.active === false || (body.roles && !body.roles.includes('ADMIN')))) {
    throw badRequest('You cannot deactivate yourself or remove your own ADMIN role');
  }
  const user = await User.findById(id);
  if (!user) throw notFound('User');
  const { password: pw, ...rest } = body;
  Object.assign(user, rest);
  if (pw) user.passwordHash = await bcrypt.hash(pw, 10);
  await user.save();
  await audit(req.actor, 'USER_UPDATED', 'User', id, { ...rest, passwordChanged: Boolean(pw) });
  const { passwordHash: _ph, ...safe } = user.toObject();
  res.json(safe);
});
