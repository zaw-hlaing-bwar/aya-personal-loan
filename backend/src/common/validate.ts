import { z } from 'zod';
import { badRequest } from './errors.js';
import { hasMyanmar, myanmarNrcToEnglish } from './nrc.js';

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw badRequest(
      'Validation failed',
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      'VALIDATION_ERROR',
    );
  }
  return result.data;
}

/** Myanmar NRC in English format, e.g. 12/BAHANA(N)123456 */
export const NRC_REGEX = /^\d{1,2}\/[A-Z]{3,9}\((N|E|P|T|Y|S|C|AC|NC|V|M)\)\d{6}$/;

/** Upper-case English form without spaces. Myanmar-script NRCs are converted when they can be. */
export function normalizeNrc(nrc: string): string {
  if (hasMyanmar(nrc)) {
    const c = myanmarNrcToEnglish(nrc);
    return c.ok ? c.value : nrc;
  }
  return nrc.replace(/\s+/g, '').toUpperCase();
}

export const nrcSchema = z.string().transform((v, ctx) => {
  if (hasMyanmar(v)) {
    const c = myanmarNrcToEnglish(v);
    if (!c.ok) {
      ctx.addIssue({ code: 'custom', message: c.error });
      return z.NEVER;
    }
    v = c.value;
  }
  const n = v.replace(/\s+/g, '').toUpperCase();
  if (!NRC_REGEX.test(n)) {
    ctx.addIssue({ code: 'custom', message: 'NRC must look like 12/BAHANA(N)123456 or ၁၂/ဗဟန(နိုင်)၁၂၃၄၅၆' });
    return z.NEVER;
  }
  return n;
});

/** Myanmar mobile number, stored the way AYAPay stores it: 09 then 7–10 digits (+959 / 959 become 09). */
export const phoneSchema = z.string().transform((v, ctx) => {
  const n = v.replace(/[\s-]/g, '').replace(/^\+?959/, '09');
  if (!/^09\d{7,10}$/.test(n)) {
    ctx.addIssue({ code: 'custom', message: 'Myanmar mobile number, e.g. 09xxxxxxxxx' });
    return z.NEVER;
  }
  return n;
});

export const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
