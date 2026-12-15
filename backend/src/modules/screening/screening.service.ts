import { NegativeListEntry } from '../../models/NegativeListEntry.js';
import type { ScreeningResult } from '../assessment/engine.js';
import { mockSanctions } from './sanctions.js';

export async function screenPerson(nrc: string, fullName: string): Promise<ScreeningResult> {
  const [neg, sanctions] = await Promise.all([
    NegativeListEntry.find({ nrc, status: 'ACTIVE' }).lean(),
    mockSanctions.screen(fullName),
  ]);
  return {
    negativeListHit: neg.length > 0,
    negativeListMatches: neg.map((e) => ({ nrc: e.nrc, name: e.name, category: e.category, reason: e.reason })),
    sanctionsHit: sanctions.length > 0,
    sanctionsMatches: sanctions,
  };
}
