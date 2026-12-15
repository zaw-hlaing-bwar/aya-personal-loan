/**
 * Myanmar NRC numbers written in Myanmar script, e.g. ၁၂/ဗဟန(နိုင်)၁၂၃၄၅၆, converted to the
 * English form the bank stores and searches on, e.g. 12/BAHANA(N)123456.
 *
 * Myanmar to English is unambiguous: each township letter maps to one English syllable.
 * The reverse is not (BA can be ဗ or ဘ, TA can be တ or ဋ, ...), so the system stores the
 * English form and never guesses the Myanmar spelling back.
 *
 * Text must be in Unicode. Zawgyi-encoded input is rejected rather than misread.
 * Keep in step with frontend/src/lib/nrc.ts.
 */

const DIGITS: Record<string, string> = {
  '၀': '0', '၁': '1', '၂': '2', '၃': '3', '၄': '4', '၅': '5', '၆': '6', '၇': '7', '၈': '8', '၉': '9',
};

/** Township letters, as used on NRC cards and in the English codes. */
const LETTERS: Record<string, string> = {
  'က': 'KA', 'ခ': 'KHA', 'ဂ': 'GA', 'ဃ': 'GHA', 'င': 'NGA',
  'စ': 'SA', 'ဆ': 'HSA', 'ဇ': 'ZA', 'ဈ': 'ZA', 'ည': 'NYA',
  'ဋ': 'TA', 'ဌ': 'HTA', 'ဍ': 'DA', 'ဎ': 'DHA', 'ဏ': 'NA',
  'တ': 'TA', 'ထ': 'HTA', 'ဒ': 'DA', 'ဓ': 'DHA', 'န': 'NA',
  'ပ': 'PA', 'ဖ': 'PHA', 'ဗ': 'BA', 'ဘ': 'BA', 'မ': 'MA',
  'ယ': 'YA', 'ရ': 'YA', 'လ': 'LA', 'ဝ': 'WA', 'သ': 'THA',
  'ဟ': 'HA', 'ဠ': 'LA', 'အ': 'AH',
};

/** Card types. Only the common ones have a Myanmar form here; others must be typed in English. */
export const NRC_TYPES_MY: Record<string, string> = {
  'နိုင်': 'N',
  'ဧည့်': 'E',
  'ပြု': 'P',
  'သာသနာ': 'T',
  'ယာယီ': 'Y',
  'စ': 'S',
};

const MYANMAR = /[က-႟]/;

export const hasMyanmar = (s: string) => MYANMAR.test(s);

export type NrcConversion = { ok: true; value: string } | { ok: false; error: string };

/** Converts a Myanmar-script NRC (or a mix, e.g. Myanmar digits) to the English form. */
export function myanmarNrcToEnglish(input: string): NrcConversion {
  const s = input.normalize('NFC').replace(/[\s​]/g, '').replace(/[（]/g, '(').replace(/[）]/g, ')').replace(/[／]/g, '/');
  const m = s.match(/^([^/]+)\/([^(]+)\(([^)]+)\)(.+)$/);
  if (!m) return { ok: false, error: 'Write the NRC as state/township(type)number, e.g. ၁၂/ဗဟန(နိုင်)၁၂၃၄၅၆' };
  const [, state, township, type, number] = m;

  const digits = (part: string) => [...part].map((c) => DIGITS[c] ?? c).join('');
  const st = digits(state);
  const no = digits(number);
  if (!/^\d{1,2}$/.test(st)) return { ok: false, error: 'The state number before "/" must be 1 to 14' };
  if (!/^\d{6}$/.test(no)) return { ok: false, error: 'The card number must have 6 digits' };

  let tw = '';
  if (MYANMAR.test(township)) {
    for (const c of township) {
      const latin = LETTERS[c];
      if (!latin) {
        return { ok: false, error: `"${c}" is not a township letter. Type only the letters, as on the card (check the keyboard is Unicode, not Zawgyi).` };
      }
      tw += latin;
    }
  } else {
    tw = township.toUpperCase();
  }

  const ty = MYANMAR.test(type) ? NRC_TYPES_MY[type] : type.toUpperCase();
  if (!ty) return { ok: false, error: `Unknown card type "${type}". Use နိုင်, ဧည့်, ပြု, သာသနာ, ယာယီ or စ` };

  return { ok: true, value: `${Number(st)}/${tw}(${ty})${no}` };
}

/** Extra search condition when the search text is a Myanmar-script NRC. */
export function nrcMatch(q: string, field: string): Record<string, string>[] {
  if (!hasMyanmar(q)) return [];
  const c = myanmarNrcToEnglish(q);
  return c.ok ? [{ [field]: c.value }] : [];
}
