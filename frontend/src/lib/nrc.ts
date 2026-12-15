/**
 * Preview of how a Myanmar-script NRC will be saved. The server does the real conversion
 * and validation (backend/src/common/nrc.ts); keep the letter table in step with it.
 */
const DIGITS: Record<string, string> = {
  '၀': '0', '၁': '1', '၂': '2', '၃': '3', '၄': '4', '၅': '5', '၆': '6', '၇': '7', '၈': '8', '၉': '9',
};
const LETTERS: Record<string, string> = {
  'က': 'KA', 'ခ': 'KHA', 'ဂ': 'GA', 'ဃ': 'GHA', 'င': 'NGA', 'စ': 'SA', 'ဆ': 'HSA', 'ဇ': 'ZA', 'ဈ': 'ZA', 'ည': 'NYA',
  'ဋ': 'TA', 'ဌ': 'HTA', 'ဍ': 'DA', 'ဎ': 'DHA', 'ဏ': 'NA', 'တ': 'TA', 'ထ': 'HTA', 'ဒ': 'DA', 'ဓ': 'DHA', 'န': 'NA',
  'ပ': 'PA', 'ဖ': 'PHA', 'ဗ': 'BA', 'ဘ': 'BA', 'မ': 'MA', 'ယ': 'YA', 'ရ': 'YA', 'လ': 'LA', 'ဝ': 'WA', 'သ': 'THA',
  'ဟ': 'HA', 'ဠ': 'LA', 'အ': 'AH',
};
const TYPES: Record<string, string> = { 'နိုင်': 'N', 'ဧည့်': 'E', 'ပြု': 'P', 'သာသနာ': 'T', 'ယာယီ': 'Y', 'စ': 'S' };
const MYANMAR = /[က-႟]/;

export const hasMyanmar = (s: string) => MYANMAR.test(s);

/** English form of a Myanmar-script NRC, or null when it is not complete or not valid yet. */
export function myanmarNrcPreview(input: string): string | null {
  const s = input.normalize('NFC').replace(/[\s​]/g, '');
  const m = s.match(/^([^/]+)\/([^(]+)\(([^)]+)\)(.+)$/);
  if (!m) return null;
  const digits = (p: string) => [...p].map((c) => DIGITS[c] ?? c).join('');
  const st = digits(m[1]);
  const no = digits(m[4]);
  if (!/^\d{1,2}$/.test(st) || !/^\d{6}$/.test(no)) return null;
  let tw = '';
  if (MYANMAR.test(m[2])) {
    for (const c of m[2]) {
      if (!LETTERS[c]) return null;
      tw += LETTERS[c];
    }
  } else tw = m[2].toUpperCase();
  const ty = MYANMAR.test(m[3]) ? TYPES[m[3]] : m[3].toUpperCase();
  return ty ? `${Number(st)}/${tw}(${ty})${no}` : null;
}

/** Keeps Myanmar text as typed; upper-cases English. */
export const nrcInput = (v: string) => (hasMyanmar(v) ? v : v.toUpperCase());
