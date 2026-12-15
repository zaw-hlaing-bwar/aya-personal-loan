import { Schema, model } from 'mongoose';

const counterSchema = new Schema({ _id: { type: String, required: true }, seq: { type: Number, default: 0 } });
export const Counter = model('Counter', counterSchema);

/** Atomically returns the next number in a named sequence. */
export async function nextSequence(name: string): Promise<number> {
  const c = await Counter.findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' });
  return c!.seq;
}

export async function nextNumber(prefix: string): Promise<string> {
  const year = new Date().getFullYear();
  const seq = await nextSequence(`${prefix}-${year}`);
  return `${prefix}-${year}-${String(seq).padStart(6, '0')}`;
}
