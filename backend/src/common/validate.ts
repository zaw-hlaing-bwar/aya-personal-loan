import { z } from 'zod';
import { badRequest } from './errors.js';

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

export function normalizeNrc(nrc: string): string {
  return nrc.replace(/\s+/g, '').toUpperCase();
}

export const nrcSchema = z
  .string()
  .transform(normalizeNrc)
  .refine((v) => NRC_REGEX.test(v), 'NRC must look like 12/BAHANA(N)123456');

export const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
