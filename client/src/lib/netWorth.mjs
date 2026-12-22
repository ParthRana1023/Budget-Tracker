// Net worth (plans/v12-handoff-plan.md D2, D3, D6). Amounts are integer minor units, entries in
// today's base (baseSwitch.mjs inTodaysBase), dates 'YYYY-MM-DD'. Built from the same figures as
// the dashboard: bank (accountBalance.mjs), cash in hand (cash.mjs), investments (invChart.mjs,
// month-end values), card dues (cards.mjs), loans (debts.mjs) and People balances (people.mjs).
// Goal money is already in the bank, so it is shown as part of it and never added (D6).
// History is worked out from these, not stored (D3). A day with no known bank balance has no
// total: before a starting balance is set, or before the first logged entry. Never a guess. A
// month the user filled in by hand (net_worth_months, plans/v12-ui-plan.md U3) is kept as typed.

import { bankSign, trackedBalance } from "./accountBalance.mjs";
import { bankEntries, cashInHand, cashSign, cashTracked, sinceCount } from "./cash.mjs";
import { cardsSummary } from "./cards.mjs";
import { addDaysStr } from "./cycle.mjs";
import { outstanding } from "./debts.mjs";
import { chartItem, valueAt } from "./invChart.mjs";
import { addMonths, bankMoves } from "./investments.mjs";
import { peopleBal, peopleItems } from "./people.mjs";

/**
 * @typedef {{ month: string, bank: number, investments?: number, cash?: number, cards?: number }} ManualMonth
 * @typedef {{ settings: any, entries: any[], investments?: any[], interest?: any[], values?: any[],
 *   cards?: any[], debts?: import("./debts.mjs").Debt[], payments?: import("./debts.mjs").Payment[],
 *   manualMonths?: ManualMonth[], goalMoney?: number, today: string }} Input
 * @typedef {{ date: string, total: number | null, withoutBank: number, bank: number | null, goals: number,
 *   assets: { bank: number, cash: number, investments: number, owedToYou: number },
 *   liabilities: { cards: number, loans: number, youOwe: number },
 *   assetsTotal: number, liabilitiesTotal: number }} NetWorth
 * @typedef {{ month: string, date: string, total: number | null, manual: boolean }} Point
 */

/** Last day of the month of `date`. */
const monthEnd = (/** @type {string} */ date) => addDaysStr(addMonths(`${date.slice(0, 7)}-01`, 1), -1);

/**
 * The bank balance at the end of `date`. From the starting balance forward as the Account balance
 * card does; before it, the starting balance less what the logged entries did in between. Null
 * with no starting balance, or before the first logged entry.
 * @param {any} settings @param {any[]} entries @param {any[]} investments @param {string} date
 */
export function bankOn(settings, entries, investments, date) {
  const asOf = settings?.balance_as_of;
  if (settings?.balance_amount == null || !asOf) return null;
  const be = bankEntries(entries, settings);
  if (date >= asOf)
    return trackedBalance(
      settings,
      be.filter((t) => t.date <= date),
      bankMoves(investments, asOf, date),
    );
  const first = entries.reduce((d, t) => (!d || t.date < d ? t.date : d), "");
  if (!first || date < first) return null;
  let b = Number(settings.balance_amount);
  for (const t of be) if (t.date > date && t.date < asOf) b -= bankSign(t) * Number(t.amount);
  b -= bankMoves(investments, addDaysStr(date, 1), addDaysStr(asOf, -1));
  return Math.round(b);
}

/**
 * Cash in hand at the end of `date`. 0 before tracking started (cash entries moved the bank then);
 * before the last count, that count less what the counted entries did after `date`.
 */
function cashOn(/** @type {any} */ settings, /** @type {any[]} */ entries, /** @type {string} */ date) {
  if (!cashTracked(settings) || date < (settings.cash_from ?? settings.cash_as_of)) return 0;
  if (date >= settings.cash_as_of)
    return (
      cashInHand(
        settings,
        entries.filter((t) => t.date <= date),
      ) ?? 0
    );
  const later = new Set(sinceCount(settings, entries));
  return Math.round(
    entries.reduce((cash, entry) => {
      const movement = cashSign(entry) * Number(entry.amount);
      if (later.has(entry)) return entry.date <= date ? cash + movement : cash;
      return entry.date > date ? cash - movement : cash;
    }, Number(settings.cash_amount)),
  );
}

/**
 * Net worth at the end of `date`. Investments are valued at the end of that month.
 * @param {Input} input @param {string} date @returns {NetWorth}
 */
export function netWorthOn(input, date) {
  const { settings, investments = [], interest = [], values = [], cards = [], debts = [], payments = [] } = input;
  const entries = input.entries.filter((t) => t.date <= date);
  const bank = bankOn(settings, input.entries, investments, date);
  const people = [...peopleBal(peopleItems(entries)).values()];
  const assets = {
    bank: bank ?? 0,
    cash: cashOn(settings, input.entries, date),
    investments: investments
      .map((v) => valueAt(chartItem(v, interest, values), date.slice(0, 7)))
      .reduce((s, x) => s + x, 0),
    owedToYou: people.reduce((s, p) => s + p.owed, 0),
  };
  const liabilities = {
    cards: cardsSummary(cards, entries, date).total,
    loans: debts.reduce((s, d) => s + outstanding(d, payments, date), 0),
    youOwe: people.reduce((s, p) => s + p.owe, 0),
  };
  const assetsTotal = Object.values(assets).reduce((s, x) => s + x, 0);
  const liabilitiesTotal = Object.values(liabilities).reduce((s, x) => s + x, 0);
  return {
    date,
    total: bank == null ? null : assetsTotal - liabilitiesTotal,
    // What it comes to with the bank left out ("Without the bank it's ₹x").
    withoutBank: assetsTotal - assets.bank - liabilitiesTotal,
    bank,
    goals: Math.max(0, Math.min(Number(input.goalMoney ?? 0), bank ?? 0)),
    assets,
    liabilities,
    assetsTotal,
    liabilitiesTotal,
  };
}

/** Net worth today. @param {Input} input */
export const netWorth = (input) => netWorthOn(input, input.today);

/**
 * Month-end points for the last `months` months, oldest first; the running month is as of today.
 * A month filled in by hand counts its bank, investments and cash less its card dues and the loans
 * at that month's end. A point's total is null where neither gives a bank balance (a gap).
 * @param {Input} input @param {number} [months] @returns {Point[]}
 */
export function netWorthHistory(input, months = 12) {
  const manual = new Map((input.manualMonths ?? []).map((m) => [m.month, m]));
  const out = [];
  for (let k = months - 1; k >= 0; k--) {
    const end = monthEnd(addMonths(`${input.today.slice(0, 7)}-01`, -k));
    const date = end > input.today ? input.today : end;
    const month = date.slice(0, 7);
    const m = manual.get(month);
    if (m) {
      const loans = (input.debts ?? []).reduce((s, d) => s + outstanding(d, input.payments ?? [], date), 0);
      const total = Number(m.bank) + Number(m.investments ?? 0) + Number(m.cash ?? 0) - Number(m.cards ?? 0) - loans;
      out.push({ month, date, total, manual: true });
    } else out.push({ month, date, total: netWorthOn(input, date).total, manual: false });
  }
  return out;
}

/**
 * The last point against the last tracked month before it ("+₹21,340 since October"). `skipped`
 * when that isn't the month just before (a gap in between). Null when either is unknown.
 * @param {Point[]} history
 */
export function changeSince(history) {
  const now = history.at(-1);
  if (now?.total == null) return null;
  const i = history.slice(0, -1).findLastIndex((p) => p.total != null);
  if (i < 0) return null;
  const was = history[i];
  return {
    month: now.month,
    now: now.total,
    from: was.month,
    before: /** @type {number} */ (was.total),
    change: now.total - /** @type {number} */ (was.total),
    skipped: i < history.length - 2,
  };
}

/**
 * What moved net worth between two dates, biggest first (for the reason line): each part's
 * change, signed by its effect on the total (a loan paid down is positive). Zero changes left out.
 * @param {NetWorth} a earlier @param {NetWorth} b later
 * @returns {Array<{ part: string, change: number }>}
 */
export function partChanges(a, b) {
  const parts = [
    ...Object.keys(b.assets).map((k) => ({
      part: k,
      change:
        b.assets[/** @type {keyof NetWorth["assets"]} */ (k)] - a.assets[/** @type {keyof NetWorth["assets"]} */ (k)],
    })),
    ...Object.keys(b.liabilities).map((k) => ({
      part: k,
      change:
        a.liabilities[/** @type {keyof NetWorth["liabilities"]} */ (k)] -
        b.liabilities[/** @type {keyof NetWorth["liabilities"]} */ (k)],
    })),
  ];
  return parts.filter((p) => p.change !== 0).sort((x, y) => Math.abs(y.change) - Math.abs(x.change));
}

/**
 * Last finished month against the last tracked month before it (the monthly push on the 1st).
 * Null while there's no bank balance, or when either month is unknown.
 * @param {Input} input
 */
export function lastMonthChange(input) {
  if (input.settings?.balance_amount == null) return null;
  const lastEnd = addDaysStr(`${input.today.slice(0, 7)}-01`, -1);
  return changeSince(netWorthHistory({ ...input, today: lastEnd }));
}

/** Each part's phrase for the reason line: [when it raised net worth, when it lowered it]. */
const PHRASE = {
  bank: ["more in the bank", "less in the bank"],
  investments: ["investments growing", "investments falling"],
  cash: ["more cash in hand", "less cash in hand"],
  owedToYou: ["more owed to you", "less owed to you"],
  cards: ["card dues paid down", "higher card dues"],
  loans: ["EMIs paying loans down", "more borrowed"],
  youOwe: ["paying people back", "owing people more"],
};

/**
 * The reason under the change chip ("Mostly more in the bank and EMIs paying loans down."): the
 * two biggest parts that moved the same way as the total. Null with no change or no such part.
 * @param {Array<{ part: string, change: number }>} parts from partChanges @param {number} change
 */
export function reasonLine(parts, change) {
  if (!change) return null;
  const top = parts
    .filter((p) => Math.sign(p.change) === Math.sign(change))
    .slice(0, 2)
    .map((p) => PHRASE[/** @type {keyof typeof PHRASE} */ (p.part)]?.[p.change > 0 ? 0 : 1])
    .filter(Boolean);
  return top.length ? `Mostly ${top.join(" and ")}.` : null;
}
