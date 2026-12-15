// Net worth (plans/v12-handoff-plan.md D2, D3, D6). Amounts are integer minor units, entries in
// today's base (baseSwitch.mjs inTodaysBase), dates 'YYYY-MM-DD'. Built from the same figures as
// the dashboard: bank (accountBalance.mjs), cash in hand (cash.mjs), investments (invChart.mjs,
// month-end values), card dues (cards.mjs), loans (debts.mjs) and People balances (people.mjs).
// Goal money is already in the bank, so it is shown as part of it and never added (D6).
// History is worked out from these, not stored (D3). A day with no known bank balance has no
// total: before a starting balance is set, or before the first logged entry. Never a guess.

import { bankSign, trackedBalance } from "./accountBalance.mjs";
import { bankEntries, cashInHand, cashSign, cashTracked, sinceCount } from "./cash.mjs";
import { cardsSummary } from "./cards.mjs";
import { addDaysStr } from "./cycle.mjs";
import { outstanding } from "./debts.mjs";
import { chartItem, valueAt } from "./invChart.mjs";
import { addMonths, bankMoves } from "./investments.mjs";
import { peopleBal, peopleItems } from "./people.mjs";

/**
 * @typedef {{ settings: any, entries: any[], investments?: any[], interest?: any[], values?: any[],
 *   cards?: any[], debts?: import("./debts.mjs").Debt[], goalMoney?: number, today: string }} Input
 * @typedef {{ date: string, total: number | null, bank: number | null, goals: number,
 *   assets: { bank: number, cash: number, investments: number, owedToYou: number },
 *   liabilities: { cards: number, loans: number, youOwe: number },
 *   assetsTotal: number, liabilitiesTotal: number }} NetWorth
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
    entries
      .filter((t) => t.date > date && !later.has(t))
      .reduce((c, t) => c - cashSign(t) * Number(t.amount), Number(settings.cash_amount)),
  );
}

/**
 * Net worth at the end of `date`. Investments are valued at the end of that month.
 * @param {Input} input @param {string} date @returns {NetWorth}
 */
export function netWorthOn(input, date) {
  const { settings, investments = [], interest = [], values = [], cards = [], debts = [] } = input;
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
    loans: debts.reduce((s, d) => s + outstanding(d, entries, date), 0),
    youOwe: people.reduce((s, p) => s + p.owe, 0),
  };
  const assetsTotal = Object.values(assets).reduce((s, x) => s + x, 0);
  const liabilitiesTotal = Object.values(liabilities).reduce((s, x) => s + x, 0);
  return {
    date,
    total: bank == null ? null : assetsTotal - liabilitiesTotal,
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
 * A point's total is null where the bank balance isn't known.
 * @param {Input} input @param {number} [months]
 * @returns {Array<{ month: string, date: string, total: number | null }>}
 */
export function netWorthHistory(input, months = 12) {
  const out = [];
  for (let k = months - 1; k >= 0; k--) {
    const end = monthEnd(addMonths(`${input.today.slice(0, 7)}-01`, -k));
    const date = end > input.today ? input.today : end;
    out.push({ month: date.slice(0, 7), date, total: netWorthOn(input, date).total });
  }
  return out;
}

/**
 * Change over the last finished month (the monthly nudge): the month-end before last to last
 * month's end. Null when either is unknown.
 * @param {Input} input
 */
export function lastMonthChange(input) {
  const lastEnd = addDaysStr(`${input.today.slice(0, 7)}-01`, -1);
  const prevEnd = addDaysStr(`${lastEnd.slice(0, 7)}-01`, -1);
  const now = netWorthOn(input, lastEnd).total;
  const before = netWorthOn(input, prevEnd).total;
  return now == null || before == null ? null : { month: lastEnd.slice(0, 7), now, before, change: now - before };
}
