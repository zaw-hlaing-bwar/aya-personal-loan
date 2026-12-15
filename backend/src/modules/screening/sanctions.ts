/**
 * MOCK sanctions / watchlist screening. Replace with the bank's AML screening tool.
 * The names below are fictional test entries.
 */
export interface SanctionsAdapter {
  screen(fullName: string): Promise<{ name: string; list: string }[]>;
}

const WATCHLIST = [
  { name: 'Test Sanctioned Person', list: 'MOCK-UN' },
  { name: 'Aung Ko Ko Test', list: 'MOCK-LOCAL' },
];

const HONORIFICS = /^(u|daw|ko|ma|mg|maung|saw|naw|dr)\s+/i;

export function normalizeName(name: string): string {
  let n = name.trim().toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ');
  while (HONORIFICS.test(n)) n = n.replace(HONORIFICS, '');
  return n;
}

export const mockSanctions: SanctionsAdapter = {
  async screen(fullName) {
    const n = normalizeName(fullName);
    return WATCHLIST.filter((w) => normalizeName(w.name) === n);
  },
};
