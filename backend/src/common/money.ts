/** Monthly instalment for an amortising loan. annualRatePct e.g. 14 for 14%. */
export function monthlyInstalment(principal: number, annualRatePct: number, tenorMonths: number): number {
  if (principal <= 0) return 0;
  const r = annualRatePct / 12 / 100;
  if (r === 0) return principal / tenorMonths;
  return (principal * r) / (1 - Math.pow(1 + r, -tenorMonths));
}

/** Maximum principal whose instalment fits in `instalment`. */
export function principalFromInstalment(instalment: number, annualRatePct: number, tenorMonths: number): number {
  if (instalment <= 0) return 0;
  const r = annualRatePct / 12 / 100;
  if (r === 0) return instalment * tenorMonths;
  return (instalment * (1 - Math.pow(1 + r, -tenorMonths))) / r;
}

export const roundDown = (value: number, unit: number) => Math.floor(value / unit) * unit;

export function ageOn(dob: Date, on: Date): number {
  let age = on.getFullYear() - dob.getFullYear();
  const m = on.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && on.getDate() < dob.getDate())) age--;
  return age;
}

export const addMonths = (d: Date, months: number) => {
  const r = new Date(d);
  r.setMonth(r.getMonth() + months);
  return r;
};
export const addDays = (d: Date, days: number) => new Date(d.getTime() + days * 86_400_000);
