// CSV import (Settings › Data): reads the same format lib/csvExport.mjs writes
// (Date, Type, Category, Amount, Currency, Note, Payment method; Currency and Payment method are optional) and checks every row before anything is saved.
// The database repeats the checks and skips exact duplicates (import_transactions).

/**
 * CSV text -> rows of cells. Handles quotes, "" inside quotes, CRLF and a leading BOM.
 * @param {string} text
 * @returns {string[][]}
 */
export function parseCsv(text) {
  const rows = [];
  let row = [],
    cell = "",
    quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') cell += s[++i];
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") (row.push(cell), (cell = ""));
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      ((row = []), (cell = ""));
    } else cell += ch;
  }
  if (cell || row.length) (row.push(cell), rows.push(row));
  return rows.filter((r) => r.some((c) => c.trim()));
}

import { parseMethod } from "./paymentMethods.mjs";
import { baseCurrency, currencySymbol, inr, minorDigits, toMinor } from "./money.mjs";

/** @typedef {{ date: string, type: "expense" | "income" | "card_payment", category: string, amount: number, note: string, payment_method?: import("./paymentMethods.mjs").PaymentMethod, card?: string }} ImportRow
 * card: the file's Card column, as written (credit-card spend and card payments only). */

/** 'YYYY-MM-DD' from 'YYYY-MM-DD' or a day-first 'D/M/YYYY' (also with - or .), else null. */
export function importDate(/** @type {string} */ raw) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);
  const [y, m, d] = iso
    ? [iso[1], iso[2], iso[3]]
    : dmy
      ? [dmy[3], dmy[2].padStart(2, "0"), dmy[1].padStart(2, "0")]
      : [];
  if (!y) return null;
  const t = new Date(Date.UTC(+y, +m - 1, +d));
  return t.getUTCFullYear() === +y && t.getUTCMonth() === +m - 1 && t.getUTCDate() === +d ? `${y}-${m}-${d}` : null;
}

/**
 * Checks a CSV for import (handoff v5 §7). Rows that can't go in are listed with the reason (line
 * numbers as a spreadsheet shows them). Exact duplicates of saved entries (`existing`) or of
 * earlier rows are counted, not imported. A category the user doesn't have is kept as
 * Uncategorised and counted in `unknownCategories`.
 * @param {string} text
 * @param {{ categories: { name: string }[], existing?: { date: string, type: string, category?: { name: string } | null, amount: number, note: string | null }[] }} ctx
 * @returns {{ rows: ImportRow[], skipped: { line: number, reason: string }[], duplicates: number, unknownCategories: number, error: string | null }}
 */
export function checkImport(text, { categories, existing = [] }) {
  const out = { rows: /** @type {ImportRow[]} */ ([]), skipped: [], duplicates: 0, unknownCategories: 0, error: null };
  const [head, ...body] = parseCsv(text);
  const col = (/** @type {RegExp} */ re) => (head ?? []).findIndex((h) => re.test(h.trim()));
  const at = {
    date: col(/^date$/i),
    type: col(/^type$/i),
    category: col(/^category$/i),
    amount: col(/^amount/i),
    note: col(/^note$/i),
    method: col(/^payment method$/i),
    currency: col(/^currency$/i),
    card: col(/^card$/i),
  };
  if (at.date < 0 || at.amount < 0) {
    return { ...out, error: "This file needs Date and Amount columns, like a SaveFirst export." };
  }
  if (!body.length) return { ...out, error: "This file has no entries." };

  const names = new Map(categories.map((c) => [c.name.trim().toLowerCase(), c.name]));
  const key = (/** @type {{ date: string, type: string, category: string, amount: number, note: string }} */ r) =>
    [r.date, r.type, r.category.toLowerCase(), r.amount, r.note].join("|");
  const seen = new Set(
    existing.map((t) =>
      key({
        date: t.date,
        type: t.type,
        category: t.category?.name ?? "",
        amount: Number(t.amount),
        note: t.note ?? "",
      }),
    ),
  );

  body.forEach((cells, i) => {
    const line = i + 2;
    const get = (/** @type {number} */ k) => (k >= 0 ? (cells[k] ?? "").trim() : "");
    const skip = (/** @type {string} */ reason) => out.skipped.push({ line, reason });
    const date = importDate(get(at.date)),
      type = (get(at.type) || "expense").toLowerCase();
    if (!date) return skip("Date isn’t like 2026-11-14 or 14/11/2026");
    if (
      type === "savings_transfer" ||
      type === "reserve_transfer" ||
      type === "earlier_savings_to_goal" ||
      type === "investment_closed"
    )
      return skip("Savings and reserve moves aren’t imported");
    if (type === "cash_withdrawal" || type === "cash_correction") return skip("Cash moves aren’t imported");
    if (type === "repayment" || type === "trip_leftover") return skip("Trip moves aren’t imported");
    if (type !== "expense" && type !== "income" && type !== "card_payment")
      return skip(`Unknown type “${get(at.type)}”`);
    // Optional column (exports since the base currency could change): only today's base goes in.
    const cur = get(at.currency).toUpperCase();
    if (cur && cur !== baseCurrency()) return skip(`In ${cur}; only ${baseCurrency()} amounts can be imported`);
    // Amounts are in the base currency, as exported; a symbol or thousands commas are fine.
    const raw = get(at.amount)
      .replaceAll(currencySymbol(), "")
      .replace(/[₹,\s]/g, "");
    const amount = toMinor(parseFloat(raw));
    const d = minorDigits();
    if (!new RegExp(`^\\d+${d ? `(\\.\\d{1,${d}})?` : ""}$`).test(raw) || !(amount > 0))
      return skip(`Amount must be above ${inr(0)}`);
    let category = type === "expense" ? get(at.category) : "";
    if (category) {
      const known = names.get(category.toLowerCase());
      if (known) category = known;
      else {
        out.unknownCategories++;
        category = "";
      }
    }
    // Optional column; income and card payments never carry a method.
    const method = type === "expense" ? parseMethod(get(at.method)) : null;
    if (method === undefined) return skip(`Unknown payment method “${get(at.method)}”`);
    const card = type === "card_payment" || method === "credit_card" ? get(at.card).slice(0, 60) : "";
    const row = {
      date,
      type,
      category,
      amount,
      note: get(at.note).slice(0, 500),
      ...(method && { payment_method: method }),
      ...(card && { card }),
    };
    if (seen.has(key(row))) return void out.duplicates++;
    seen.add(key(row));
    out.rows.push(/** @type {ImportRow} */ (row));
  });
  return out;
}

/** Rows that must name a card: credit-card spend and card bill payments (set_entry_card). */
const onCard = (/** @type {ImportRow} */ r) => r.type === "card_payment" || r.payment_method === "credit_card";

/** Whether the import needs its Cards step. */
export const needsCard = (/** @type {ImportRow[]} */ rows) => rows.some(onCard);

/**
 * The Cards step (handoff v5 §7): one group per Card value in the file (case-insensitive; "" for
 * rows that name no card), each with its rows' count and total, and the card picked for it: the
 * live card with the same name, or the only card when the file names none.
 * @param {ImportRow[]} rows @param {Array<{ id: string, name: string, archived_at?: string | null }>} cards
 * @returns {Array<{ key: string, name: string, count: number, total: number, cardId: string | null, matched: boolean }>}
 */
export function cardGroups(rows, cards) {
  const live = cards.filter((c) => !c.archived_at);
  /** @type {Map<string, { key: string, name: string, count: number, total: number, cardId: string | null, matched: boolean }>} */
  const groups = new Map();
  for (const r of rows.filter(onCard)) {
    const name = (r.card ?? "").trim(),
      key = name.toLowerCase();
    let g = groups.get(key);
    if (!g) {
      const hit = key ? live.find((c) => c.name.trim().toLowerCase() === key) : live.length === 1 ? live[0] : undefined;
      g = { key, name, count: 0, total: 0, cardId: hit?.id ?? null, matched: !!hit };
      groups.set(key, g);
    }
    g.count++;
    g.total += r.amount;
  }
  return [...groups.values()];
}

/**
 * The rows as import_transactions takes them: each one that must name a card gets the card picked
 * for its group, `{ card_id }` for a card the user has or `{ card_new }` (a key into the new
 * cards sent with the import). The file's Card text is dropped.
 * @param {ImportRow[]} rows @param {Record<string, { cardId?: string | null, newKey?: string | null }>} picks by group key
 */
export function withCards(rows, picks) {
  return rows.map(({ card, ...r }) => {
    if (!onCard(r)) return r;
    const p = picks[(card ?? "").trim().toLowerCase()] ?? {};
    return p.newKey ? { ...r, card_new: p.newKey } : { ...r, card_id: p.cardId ?? null };
  });
}
