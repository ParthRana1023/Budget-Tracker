// Reads an Indian bank / UPI / card alert SMS into a draft expense or income. Used by the
// /api/ingest/sms route (iOS Shortcut forwards the message). A draft is always reviewed before it
// reaches the ledger, so this aims to be right on common formats, not perfect on all of them.
import { CURRENCIES, toMinor } from "./money.mjs";

const MAX_PAYEE = 120;
const OTP = /\b(otp|one[\s-]?time[\s-]?pass(word|code)?|verification code|security code)\b/i;
const MONEY = String.raw`(₹|\brs\.?|\b(?:${CURRENCIES.join("|")})\b)\s*(\d+(?:,\d{2,3})*(?:\.\d{1,2})?)(?!\d|[.,]\d)`;
const AMOUNT = new RegExp(MONEY, "gi");
const BANK_FORMATS = [
  { bank: /\bhsbc\b/i, debit: new RegExp(String.raw`\bpaid\s+${MONEY}|${MONEY}\s+paid\b`, "i") },
  { bank: /\bhdfc\b/i, debit: new RegExp(String.raw`\bsent\s+${MONEY}`, "i") },
];
// SBI-style "debited by 250.0" has no currency word.
const BARE_AMOUNT = /\b(?:debited|credited)\s+(?:by|with|for)\s+([\d,]+(?:\.\d{1,2})?)/i;
const CREDIT = /\b(credited|received|refund(?:ed)?|deposited|reversed)\b/i;
const DEBIT = /\b(debited|spent|sent|paid|withdrawn|purchase|transferred|dr\.?)\b/i;
const CREDIT_CARD = /\bcredit\s*card\b|\bcc\b/i;
const BALANCE = /\b(?:avl\.?|avbl\.?|available|closing|current)\s+(?:bal(?:ance)?|limit)\b/i;
const FRAUD_FOOTER = /\b(?:if not (?:you|u)\b|not you\?)/i;
const LAST4 = /\b(card|a\/c|acct|account|ac)\b[^\d]{0,25}?[x*]*(\d{4})\b/i;
const UPI_REF = /(?:\bref(?:erence)?|\brrn|\butr|\btxn|\bupi)[\w\s.:#/-]{0,15}?(\d{12})\b/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// "a/c", "your account" and similar are the bank's own side, never the payee.
const NOT_PAYEE = /^(your\s+)?(a\/c|acct|account|ac|card|bank|upi|ref|on|via|in)\b/i;
const STOP = String.raw`(?=\s+(?:on|via|ref|refno|upi|for|from|to|at|using|thru|through|avl|avbl|bal|dated|txn)\b|[.;,(]|\s*$)`;
const PAYEE_PATTERNS = [
  /\bto\s+vpa\s+([\w.\-]+@[\w.\-]+)/i,
  /\b([\w.\-]+@[a-z][\w\-]*)\b/i, // any VPA in the text
  new RegExp(String.raw`\bat\s+([A-Za-z0-9][\w .&'*\-]{1,60}?)` + STOP, "i"),
  new RegExp(String.raw`\b(?:to|towards|trf to)\s+([A-Za-z][\w .&'\-]{1,60}?)` + STOP, "i"),
  // Card alerts name the merchant in capitals: "on AMAZON". Case-sensitive so "on date" is skipped.
  new RegExp(String.raw`\b[Oo]n\s+([A-Z][A-Z0-9 .&'*\-]{1,60}?)` + STOP),
  /\binfo:?\s*([^.;]{2,60})/i,
];
const FROM_PAYEE = new RegExp(String.raw`\b(?:from|by)\s+([A-Za-z][\w .&'@\-]{1,60}?)` + STOP, "i");
const FROM_VPA = /\b(?:from|by)\s+(?:vpa\s+)?([\w.\-]+@[a-z][\w\-]*)\b/i;

const pad = (n) => String(n).padStart(2, "0");

/** dd-mm-yy, dd/mm/yyyy, dd-Mon-yy, dd Mon yyyy → YYYY-MM-DD, or null. */
export function smsDate(text) {
  // Numeric months need - or / ("10/12/26"); named ones may touch the digits ("09Dec26").
  for (const m of text.matchAll(/\b(\d{1,2})(?:[-/ ]?([a-z]{3})[-/ ,]*|[-/](\d{1,2})[-/])(\d{4}|\d{2})\b/gi)) {
    const day = Number(m[1]);
    const month = m[3] ? Number(m[3]) : MONTHS.indexOf(m[2].toLowerCase()) + 1;
    const year = m[4].length === 2 ? 2000 + Number(m[4]) : Number(m[4]);
    const d = new Date(Date.UTC(year, month - 1, day));
    if (month && d.getUTCMonth() === month - 1 && d.getUTCDate() === day) return `${year}-${pad(month)}-${pad(day)}`;
  }
  return null;
}

function payeeOf(text, kind) {
  const patterns = kind === "credit" ? [FROM_VPA, FROM_PAYEE, PAYEE_PATTERNS[2]] : PAYEE_PATTERNS;
  for (const re of patterns) {
    const m = text.match(re);
    const p = m?.[1]?.trim().replace(/\s+/g, " ");
    if (p && !NOT_PAYEE.test(p)) return p.slice(0, MAX_PAYEE);
  }
  return null;
}

/**
 * @param {string} raw the SMS text
 * @param {{ cards?: { id: string, last4?: string | null }[], today: string }} opts
 * @returns {{ skip: string } | { kind: "debit" | "card" | "credit", amount: number, currency: string,
 *   payee: string | null, last4: string | null, cardId: string | null, upiRef: string | null, date: string }}
 */
export function parseBankSms(raw, { cards = [], today }) {
  const normalized = String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return { skip: "empty" };
  if (OTP.test(normalized)) return { skip: "otp" };
  const message = normalized.split(FRAUD_FOOTER, 1)[0];
  const text = message.split(BALANCE, 1)[0];
  const credit = CREDIT.test(text);
  const debit = DEBIT.test(text);
  if (credit && debit) return { skip: "ambiguous_transaction" };
  const format = !credit && BANK_FORMATS.find(({ bank }) => bank.test(normalized));
  const bankAmount = format ? text.match(format.debit) : null;
  const amounts = [...text.matchAll(AMOUNT)];
  if (!bankAmount && amounts.length > 1) return { skip: "ambiguous_transaction" };
  const currencyLabel = bankAmount?.[1] ?? bankAmount?.[3] ?? amounts[0]?.[1];
  const currency = currencyLabel && !/^(?:₹|rs\.?|inr)$/i.test(currencyLabel) ? currencyLabel.toUpperCase() : "INR";
  const numberText = bankAmount?.[2] ?? bankAmount?.[4] ?? amounts[0]?.[2] ?? text.match(BARE_AMOUNT)?.[1];
  const amount = toMinor(Number(numberText?.replace(/,/g, "")), currency);
  if (!Number.isSafeInteger(amount) || amount <= 0) return { skip: "no_amount" };
  if (!credit && !debit) return { skip: "not_a_transaction" };
  const account = text.match(LAST4);
  const last4 = account?.[2] ?? null;
  const card = last4 ? cards.find((c) => c.last4 === last4) : undefined;
  if (credit && (card || CREDIT_CARD.test(text) || account?.[1].toLowerCase() === "card"))
    return { skip: "card_credit" };
  const kind = credit ? "credit" : card || CREDIT_CARD.test(text) ? "card" : "debit";

  let date = smsDate(text) ?? today;
  if (date > today) date = today; // a misread or tomorrow's UTC date never lands in the future
  return {
    kind,
    amount,
    currency,
    payee: payeeOf(text, kind),
    last4,
    cardId: card?.id ?? null,
    upiRef: message.match(UPI_REF)?.[1] ?? null,
    date,
  };
}

/** One key per real transaction: the UPI ref when there is one, else a hash of the text. */
export async function dedupeKey(parsed, raw) {
  if (parsed.upiRef) return `upi:${parsed.upiRef}`;
  const norm = String(raw).toLowerCase().replace(/\s+/g, " ").trim();
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(norm));
  const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `sms:${hex.slice(0, 32)}`;
}

/** "SWIGGY@icici", "Swiggy" and "swiggy " all compare equal. */
export function normalizePayee(p) {
  return String(p ?? "")
    .toLowerCase()
    .replace(/@.*$/, "")
    .replace(/[^a-z0-9]/g, "");
}

/** The category last used for this payee within 180 days, or null. */
export function guessCategory(payee, transactions, today) {
  const key = normalizePayee(payee);
  if (!key) return null;
  const since = new Date(Date.parse(today) - 180 * 86_400_000).toISOString().slice(0, 10);
  let best = null;
  for (const t of transactions) {
    if (t.type !== "expense" || !t.category_id || t.date < since) continue;
    if (normalizePayee(t.payee) !== key && normalizePayee(t.note) !== key) continue;
    if (!best || t.date > best.date) best = t;
  }
  return best?.category_id ?? null;
}
