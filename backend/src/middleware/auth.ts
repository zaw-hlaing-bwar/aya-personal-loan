import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { Actor } from '../common/actor.js';
import { forbidden, unauthorized } from '../common/errors.js';
import type { Role } from '../common/roles.js';
import { User } from '../models/User.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      actor: Actor;
    }
  }
}

export function signToken(userId: string) {
  return jwt.sign({ sub: userId }, env.jwtSecret, { expiresIn: env.jwtExpiresIn as jwt.SignOptions['expiresIn'] });
}

/** Verifies the bearer token and loads the user fresh (so deactivation and role changes apply immediately). */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw unauthorized();
  let sub: string;
  try {
    sub = (jwt.verify(header.slice(7), env.jwtSecret) as jwt.JwtPayload).sub as string;
  } catch {
    throw unauthorized('Session expired or invalid');
  }
  const user = await User.findById(sub).lean();
  if (!user || !user.active) throw unauthorized('User not found or inactive');
  req.actor = {
    userId: String(user._id),
    username: user.username,
    fullName: user.fullName,
    roles: user.roles,
    branchCode: user.branchCode ?? undefined,
  };
  next();
}

export const hasRole = (actor: Actor, ...roles: Role[]) => roles.some((r) => actor.roles.includes(r));

export function requireRoles(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!hasRole(req.actor, ...roles)) throw forbidden(`Requires one of: ${roles.join(', ')}`);
    next();
  };
}
