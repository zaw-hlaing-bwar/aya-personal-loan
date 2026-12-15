/** Which employment details the eligibility rules ask for (E07, E08), shared by the forms that collect them. */

/** Employment types with their interface text (translated where shown). */
export const EMPLOYMENT_TYPES: [code: string, text: string][] = [
  ['SALARIED', 'Salaried'],
  ['GOVERNMENT', 'Government'],
  ['SELF_EMPLOYED', 'Self-employed'],
  ['PART_TIME', 'Part-time'],
  ['PAID_VOLUNTEER', 'Paid volunteer'],
];

/** E08: part-time staff and paid volunteers give their contract end date. */
export const isContract = (employmentType: string) => employmentType === 'PART_TIME' || employmentType === 'PAID_VOLUNTEER';

/** E07: salaried staff under two years in the current job also give their previous job's dates. */
export function needsPreviousJob(employmentType: string, joinDate: string | null | undefined): boolean {
  if ((employmentType !== 'SALARIED' && employmentType !== 'GOVERNMENT') || !joinDate) return false;
  const twoYearsAgo = new Date();
  twoYearsAgo.setFullYear(twoYearsAgo.getFullYear() - 2);
  return new Date(joinDate) > twoYearsAgo;
}
