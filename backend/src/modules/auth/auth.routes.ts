import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User } from '../../models/User.js';
import { parse } from '../../common/validate.js';
import { unauthorized } from '../../common/errors.js';
import { authenticate, signToken } from '../../middleware/auth.js';
import { audit } from '../audit/audit.service.js';

export const authRouter = Router();

authRouter.post('/login', async (req, res) => {
  const body = parse(z.object({ username: z.string().min(1), password: z.string().min(1) }), req.body);
  const user = await User.findOne({ username: body.username.toLowerCase() }).select('+passwordHash');
  if (!user || !user.active || !(await bcrypt.compare(body.password, user.passwordHash))) {
    throw unauthorized('Invalid username or password');
  }
  const actor = { userId: String(user._id), username: user.username, fullName: user.fullName, roles: user.roles };
  await audit(actor, 'LOGIN', 'User', String(user._id));
  res.json({
    token: signToken(String(user._id)),
    user: { id: String(user._id), username: user.username, fullName: user.fullName, roles: user.roles, branchCode: user.branchCode },
  });
});

authRouter.get('/me', authenticate, (req, res) => {
  const a = req.actor;
  res.json({ id: a.userId, username: a.username, fullName: a.fullName, roles: a.roles, branchCode: a.branchCode });
});
