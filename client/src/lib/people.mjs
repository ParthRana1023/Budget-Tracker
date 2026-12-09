// People (handoff v8 §2, §1.6–1.7; plans/v8-handoff-plan.md D1–D5). Ported from the handoff's
// People.dc.html helpers (recSplits, shareFor, splitLive, peopleBal, peopleLate), but built on the
// real rows: who owes what is in transactions, keyed by name (D1). An item is one person's part of
// one expense: their share of one you paid (kind "owed"), or yours of one they paid ("owe").
// Payments are repayment / settlement rows; one payment for several items shares a pay_group (D3).
// Recurring splits live on recurring_items.split, months as cycle keys (D5). Amounts are minor
// units; dates 'YYYY-MM-DD'.

import { backByTx, outByTx, owedBy, iOwe, YOU } from "./trips.mjs";
import { addDaysStr } from "./cycle.mjs";

/**
 * @typedef {{ dir: "me" | "them", mode?: "equal" | "custom" | "ratio", ratios?: Record<string, number> | null,
 *   people: string[], shares: Record<string, number>, mine: number, start: string, end?: string | null,
 *   paused?: string[] | null, changes?: Array<{ from: string, shares: Record<string, number>, mine: number }> | null }} RecSplit
 * @typedef {import("./trips.mjs").Entry & { note?: string | null, external_id?: string | null,
 *   pay_group?: string | null }} Tx
 * @typedef {{ id: string, tx: Tx, name: string, ctx: string, rule: string | null, cycle: string | null,
 *   date: string, note: string, total: number, kind: "owed" | "owe", amount: number, left: number }} Item
 * @typedef {{ id: string, name: string, dir: "in" | "out", date: string, amount: number, pm: string,
 *   rows: Tx[], for: Array<{ item: string, amount: number }> }} Payment
 */

/** The days a share can sit unpaid before it's late (§1.3). */
export const LATE_DAYS = 7;
/** Context of everyday splits (no trip, no recurring item). */
export const DAY = "day";

/** Same person: names match ignoring case and spaces at the ends. */
export const same = (/** @type {string} */ a, /** @type {string} */ b) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The shares for a cycle: the latest change from on or before it, else the base shares.
 * @param {RecSplit} sp @param {string} cycle
 */
export function shareFor(sp, cycle) {
  const c = (sp.changes ?? [])
    .filter((x) => x.from <= cycle)
    .sort((a, b) => (a.from < b.from ? -1 : 1))
    .pop();
  return c ? { shares: c.shares, mine: Number(c.mine) } : { shares: sp.shares, mine: Number(sp.mine) };
}

/** Split in this cycle: started, not ended, not paused. @param {RecSplit | null | undefined} sp @param {string} cycle */
export const splitLive = (sp, cycle) =>
  !!sp && cycle >= sp.start && !(sp.end && cycle >= sp.end) && !(sp.paused ?? []).includes(cycle);

/**
 * What recording a split item in `cycle` does, as the database's rec_split_for does: null when it
 * isn't split then, else who pays and the shares.
 * @param {RecSplit | null | undefined} sp @param {string} cycle
 */
export const splitFor = (sp, cycle) => (sp && splitLive(sp, cycle) ? { ...sp, ...shareFor(sp, cycle) } : null);

/** The recurring item and cycle an entry was recorded from (external_id 'recurring:<id>:<cycle>'). @param {Tx} t */
export function recOf(t) {
  const m = /^recurring:([0-9a-f-]{36}):(.+)$/.exec(t.external_id ?? "");
  return m ? { rule: m[1], cycle: m[2] } : null;
}

/** An entry's context: its trip, `rec:<item id>` for a recurring item, else everyday. @param {Tx} t */
export function ctxOf(t) {
  if (t.trip_id) return t.trip_id;
  const r = recOf(t);
  return r ? `rec:${r.rule}` : DAY;
}

/** The trips (and everyday, id null) that have entries. @param {Tx[]} entries */
const contexts = (entries) =>
  [...new Set(entries.map((t) => t.trip_id ?? null))].map(
    (id) => /** @type {import("./trips.mjs").Trip} */ (/** @type {unknown} */ ({ id, people: [] })),
  );

/**
 * Every person's part of every expense, with what's left of it. Payments land as they do on Trips
 * and in the Ledger (backByTx / outByTx): on the expense they're for, the rest on that person's
 * oldest open shares. An extra (paid past what was owed, to be paid back) is an item too; it takes
 * what's paid past all of that person's expense shares.
 * @param {Tx[]} entries
 * @returns {Item[]} oldest first
 */
export function peopleItems(entries) {
  /** @type {Item[]} */
  const items = [];
  for (const trip of contexts(entries)) {
    const inn = backByTx(trip, entries).back,
      out = outByTx(trip, entries).back;
    /** @type {Item[]} */
    const here = [];
    for (const t of entries) {
      if ((t.trip_id ?? null) !== trip.id) continue;
      const r = recOf(t);
      const base = {
        tx: t,
        ctx: ctxOf(t),
        rule: r?.rule ?? null,
        cycle: r?.cycle ?? null,
        date: t.date,
        note: t.note ?? "",
        total: Number(t.amount),
      };
      if (t.type === "expense" && t.paid_by) {
        const a = Number(t.my_share ?? 0);
        here.push({ ...base, id: `${t.id}|${t.paid_by}`, name: t.paid_by, kind: "owe", amount: a, left: a - (out[t.id]?.[t.paid_by] ?? 0) });
      } else if (t.type === "expense")
        for (const [name, v] of Object.entries(t.shares ?? {})) {
          const a = Number(v);
          here.push({ ...base, id: `${t.id}|${name}`, name, kind: "owed", amount: a, left: a - (inn[t.id]?.[name] ?? 0) });
        }
      else if (t.extra === "owe" && t.payee && (t.type === "settlement" || t.type === "repayment")) {
        const a = Number(t.amount);
        const kind = t.type === "settlement" ? "owed" : "owe";
        here.push({ ...base, id: `${t.id}|${t.payee}`, name: t.payee, kind, amount: a, left: a });
      }
    }
    // Extras get what's left of each person's balance once their expense shares are counted.
    const totals = [
      ...owedBy(trip, entries).map((p) => ({ name: p.name, kind: "owed", left: p.left })),
      ...iOwe(trip, entries).map((p) => ({ name: p.name, kind: "owe", left: p.left })),
    ];
    for (const { name, kind, left } of totals) {
      const mine = here.filter((i) => i.name === name && i.kind === kind);
      let pool = left - mine.filter((i) => !i.tx.extra).reduce((s, i) => s + i.left, 0);
      for (const x of mine.filter((i) => i.tx.extra).sort((a, b) => (a.date < b.date ? -1 : 1))) {
        x.left = Math.max(0, Math.min(x.amount, pool));
        pool -= x.left;
      }
    }
    items.push(...here);
  }
  return items
    .map((i) => ({ ...i, left: Math.max(0, i.left) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * Payments (not extras), one per pay_group (or per row), with the items each went to.
 * @param {Tx[]} entries
 * @returns {Payment[]} newest first
 */
export function payments(entries) {
  /** uses[payment row id][item id]: how much of that row went to that item. */
  /** @type {Record<string, Record<string, number>>} */
  const uses = {};
  for (const trip of contexts(entries))
    for (const u of [backByTx(trip, entries).uses, outByTx(trip, entries).uses])
      for (const [rid, by] of Object.entries(u)) {
        const payee = entries.find((t) => t.id === rid)?.payee;
        for (const [x, v] of Object.entries(by)) (uses[rid] ??= {})[`${x}|${payee}`] = v;
      }
  /** @type {Map<string, Payment>} */
  const groups = new Map();
  for (const t of entries) {
    if ((t.type !== "repayment" && t.type !== "settlement") || !t.payee || t.extra) continue;
    const key = t.pay_group ?? t.id;
    /** @type {Payment} */
    const g = groups.get(key) ?? {
      id: key,
      name: t.payee,
      dir: t.type === "repayment" ? "in" : "out",
      date: t.date,
      amount: 0,
      pm: t.payment_method ?? "upi",
      rows: [],
      for: [],
    };
    g.amount += Number(t.amount);
    g.rows.push(t);
    for (const [item, amount] of Object.entries(uses[t.id] ?? {})) g.for.push({ item, amount });
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/**
 * Balance with each person: what they owe you, what you owe them, net (positive: to you).
 * @param {Item[]} items @returns {Map<string, { owed: number, owe: number, net: number }>}
 */
export function peopleBal(items) {
  /** @type {Map<string, { owed: number, owe: number, net: number }>} */
  const m = new Map();
  for (const i of items) {
    const b = m.get(i.name) ?? { owed: 0, owe: 0, net: 0 };
    if (i.kind === "owed") b.owed += i.left;
    else b.owe += i.left;
    b.net = b.owed - b.owe;
    m.set(i.name, b);
  }
  return m;
}

/**
 * Everyone, once each (names matched ignoring case): people added on the People page, anyone in a
 * split, a trip or a recurring split. Open balances first, by size of the net (§2.2).
 * @param {{ people?: Array<{ id?: string, name: string, note?: string, kept_apart?: string[] }>, items: Item[],
 *   trips?: Array<{ people?: string[] | null }>, rules?: Array<{ split?: RecSplit | null }> }} d
 */
export function peopleList({ people = [], items, trips = [], rules = [] }) {
  const bal = peopleBal(items);
  /** @type {Map<string, { name: string, row: (typeof people)[number] | null }>} */
  const byKey = new Map();
  const add = (/** @type {string} */ name, /** @type {(typeof people)[number] | null} */ row = null) => {
    const k = name.trim().toLowerCase();
    if (!k || k === YOU.toLowerCase()) return;
    const was = byKey.get(k);
    if (!was || (row && !was.row)) byKey.set(k, { name: row?.name ?? was?.name ?? name, row });
  };
  for (const p of people) add(p.name, p);
  for (const i of items) add(i.name);
  for (const t of trips) for (const n of t.people ?? []) add(n);
  for (const r of rules) for (const n of r.split?.people ?? []) add(n);
  return [...byKey.values()]
    .map(({ name, row }) => {
      const b = { owed: 0, owe: 0, net: 0 };
      for (const [n, x] of bal)
        if (same(n, name)) {
          b.owed += x.owed;
          b.owe += x.owe;
          b.net += x.net;
        }
      const last = items.filter((i) => same(i.name, name)).map((i) => i.date).sort().pop() ?? null;
      return { name, id: row?.id ?? null, note: row?.note ?? "", kept: row?.kept_apart ?? [], ...b, settled: !b.owed && !b.owe, last };
    })
    .sort(
      (a, b) =>
        Number(a.settled) - Number(b.settled) ||
        Math.abs(b.net) - Math.abs(a.net) ||
        b.owed + b.owe - a.owed - a.owe ||
        a.name.localeCompare(b.name),
    );
}

/**
 * Recurring shares still open `LATE_DAYS` after they were added, oldest first (§1.3, §7).
 * @param {Item[]} items @param {string} today
 */
export const peopleLate = (items, today) =>
  items.filter((i) => i.rule && i.left > 0 && i.date <= addDaysStr(today, -LATE_DAYS));

/**
 * A merge to suggest (§2.2): one name is the other plus a space and more ("Meera S" and "Meera"),
 * and neither was kept apart from the other. Keeps the shorter name.
 * @param {Array<{ name: string, kept?: string[] }>} list
 * @returns {{ keep: string, drop: string } | null}
 */
export function nearMatch(list) {
  for (const a of list)
    for (const b of list) {
      if (a === b || !b.name.toLowerCase().startsWith(`${a.name.toLowerCase()} `)) continue;
      const kept = [...(a.kept ?? []), ...(b.kept ?? [])].map((x) => x.toLowerCase());
      if (kept.includes(a.name.toLowerCase()) || kept.includes(b.name.toLowerCase())) continue;
      return { keep: a.name, drop: b.name };
    }
  return null;
}

/**
 * What a new name runs into (§2.4 Add person): "dup" when it's already there, "near" when one name
 * starts with the other, else null.
 * @param {string} name @param {Array<{ name: string }>} list
 * @returns {{ kind: "dup" | "near", name: string } | null}
 */
export function nameClash(name, list) {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  const dup = list.find((p) => same(p.name, n));
  if (dup) return { kind: "dup", name: dup.name };
  const near = list.find((p) => {
    const o = p.name.trim().toLowerCase();
    return (n.length >= 3 && o.startsWith(n)) || (o.length >= 3 && n.startsWith(o));
  });
  return near ? { kind: "near", name: near.name } : null;
}

/** Settle-up methods (D4). */
export const SETTLE_METHODS = /** @type {const} */ ([
  ["upi", "UPI"],
  ["cash", "Cash"],
  ["other", "Other"],
]);

/** An item's short name: its note up to " · " ("Electricity · Nov" is Electricity). @param {Item} i */
export const label = (i) => (i.note || "this").split(" · ")[0];

/**
 * Settle up (§2.4): the rows for a payment against picked items, all in one pay_group, or what's
 * wrong. "in": they paid you (repayments); "out": you paid them (settlements). Each row is tied to
 * its expense (repays) and its trip, so it lands on that item.
 * shortcut: an extra isn't an expense, so a payment for one goes untied and fills that person's
 * oldest open shares first (as an unlinked payment does today); tie it to the extra if that matters.
 * @param {Item[]} items @param {{ dir: "in" | "out", picks: Array<{ item: string, amount: number }>,
 *   how: string, date: string, group: string }} f @param {(minor: number) => string} money
 * @returns {{ error: string } | { error?: undefined, rows: Array<Record<string, unknown>>, total: number }}
 */
export function settleRows(items, f, money) {
  const picks = f.picks.filter((p) => p.amount > 0);
  if (!picks.length) return { error: "Pick what this payment is for." };
  if (!SETTLE_METHODS.some(([k]) => k === f.how)) return { error: "Pick how it was paid." };
  /** @type {Array<Record<string, unknown>>} */
  const rows = [];
  for (const p of picks) {
    const i = items.find((x) => x.id === p.item);
    if (!i || i.kind !== (f.dir === "in" ? "owed" : "owe")) return { error: "Pick what this payment is for." };
    const a = Math.round(p.amount);
    if (a > i.left) return { error: `${money(a)} is more than the ${money(i.left)} left on ${label(i)}.` };
    rows.push({
      type: f.dir === "in" ? "repayment" : "settlement",
      payee: i.name,
      amount: a,
      payment_method: f.how,
      date: f.date,
      trip_id: i.tx.trip_id ?? null,
      repays: i.tx.extra ? null : i.tx.id,
      pay_group: f.group,
    });
  }
  return { rows, total: rows.reduce((s, r) => s + Number(r.amount), 0) };
}

/**
 * A recurring split's shares from the bill (§1.6): equally (you take the rounding), custom amounts,
 * or by ratio. "them": the one person pays the bill and you owe them your part.
 * @param {{ dir: "me" | "them", mode: "equal" | "custom" | "ratio", people: string[], amount: number,
 *   custom?: Record<string, number>, ratios?: Record<string, number> }} f
 *   custom / ratios: by name, YOU for your own row
 * @returns {{ error: string } | { error?: undefined, shares: Record<string, number>, mine: number }}
 */
export function splitShares(f) {
  if (f.dir === "them" && f.people.length !== 1) return { error: "Pick the one person who pays the bill." };
  if (!f.people.length) return { error: "Pick who you split it with." };
  const all = [...f.people, YOU];
  /** @type {Record<string, number>} */
  let parts;
  if (f.mode === "custom") {
    parts = Object.fromEntries(all.map((n) => [n, Math.round(Number(f.custom?.[n] ?? 0))]));
    if (Object.values(parts).some((v) => v < 0)) return { error: "Amounts can't be below zero." };
    if (Object.values(parts).reduce((a, b) => a + b, 0) !== f.amount) return { error: "The amounts don't add up to the bill." };
  } else {
    const w = Object.fromEntries(all.map((n) => [n, f.mode === "ratio" ? Number(f.ratios?.[n] ?? 0) : 1]));
    const tw = Object.values(w).reduce((a, b) => a + b, 0);
    if (!(tw > 0) || Object.values(w).some((v) => !(v >= 0))) return { error: "Give each person a ratio." };
    parts = Object.fromEntries(f.people.map((n) => [n, Math.floor((f.amount * w[n]) / tw)]));
    parts[YOU] = f.amount - f.people.reduce((s, n) => s + parts[n], 0);
  }
  const mine = parts[YOU];
  if (f.dir === "them") {
    if (!(mine > 0)) return { error: "Your share has to be more than zero." };
    return { shares: parts[f.people[0]] > 0 ? { [f.people[0]]: parts[f.people[0]] } : {}, mine };
  }
  const shares = Object.fromEntries(f.people.filter((n) => parts[n] > 0).map((n) => [n, parts[n]]));
  if (!Object.keys(shares).length) return { error: "Someone besides you needs a share." };
  return { shares, mine };
}
