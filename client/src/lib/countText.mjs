// Count-up text (handoff v9 §2): the first number in a formatted figure, at a fraction of its
// value, with the original's separators, decimals, sign and suffix kept exactly. Works for Indian
// (1,20,000), Western (120,000) and European (120.000,50) grouping alike, by mirroring the original
// separators from the right instead of formatting again.

const NUMBER = /\d(?:[\d.,'\u00a0\u202f ]*\d)?/;

/** Whether a figure counts: it has a currency symbol or a % and a number. */
export const countable = (text) => /[\p{Sc}%]/u.test(text) && NUMBER.test(text);

/** `text` with its first number at `p` (0..1) of its value. */
export function countText(text, p) {
  const m = NUMBER.exec(text);
  if (!m || p >= 1) return text;
  const token = m[0];
  // The last separator is a decimal point unless exactly 3 digits follow it.
  const last = token.match(/[^\d](\d+)$/);
  const decimals = last && last[1].length !== 3 ? last[1].length : 0;
  const digits = token.replace(/\D/g, "");
  const scaled = String(Math.round(Number(digits) * Math.max(0, p))).padStart(decimals + 1, "0");
  // Walk the original from the right, placing new digits where it had digits and its separators between them.
  let out = "";
  let i = scaled.length - 1;
  for (let j = token.length - 1; j >= 0 && i >= 0; j--) out = (/\d/.test(token[j]) ? scaled[i--] : token[j]) + out;
  while (i >= 0) out = scaled[i--] + out;
  return text.slice(0, m.index) + out + text.slice(m.index + token.length);
}
