// Money Split (handoff v6 §10): one "where should this money go" choice, shared by the cycle-end
// leftover, interest, closing an investment and a trip's leftover. Ported from the handoff's
// money-split.js with amounts in minor units; typed amounts stay as clean strings ("1234.5",
// lib/money.mjs cleanTyped) so the fields show what was typed.

import { shareOut } from "./goalSplit.mjs";
import { formatMoney, inr, toMajor, toMinor } from "./money.mjs";
import { setPref } from "./consent.mjs";

/**
 * @typedef {"equal" | "custom" | "ratio"} SplitMode
 * @typedef {{
 *   mode: string,
 *   goal: string,
 *   dests: string[],
 *   smode: SplitMode,
 *   vals: Record<string, string>,
 *   locked: string[],
 *   ratios: Record<string, string>,
 *   currency?: string,
 * }} SplitValue
 * mode: a place key, "goal" (one goal, `goal`) or "split" (`dests`). Goal keys are "g:<id>".
 */

const num = (/** @type {unknown} */ v) => parseFloat(String(v ?? "").replace(/,/g, "")) || 0;
/** Typed major amount -> minor units. */
const minor = (/** @type {unknown} */ v, /** @type {string | undefined} */ currency) => toMinor(num(v), currency);

/** @param {string} mode @param {string[]} [dests] @param {Partial<SplitValue>} [extra] @returns {SplitValue} */
export const init = (mode, dests, extra) => ({
  mode,
  goal: "",
  dests: dests ?? [],
  smode: "equal",
  vals: {},
  locked: [],
  ratios: {},
  ...extra,
});

/**
 * Split `total` by weights (any non-negative numbers, "1.5 parts" too); the last part takes the
 * rounding, so the parts add up exactly.
 * @param {number} total @param {number[]} weights @returns {number[]}
 */
export function byWeights(total, weights) {
  const W = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  return weights.map((w, i) => {
    const x = i === weights.length - 1 ? total - acc : W ? Math.round((total * w) / W) : 0;
    acc += x;
    return x;
  });
}

/**
 * How much goes where, in minor units: { [key]: amount }. Custom amounts are as typed (they may not
 * add up; `check` says so).
 * @param {SplitValue | null | undefined} v @param {number} total
 * @returns {Record<string, number>}
 */
export function plan(v, total) {
  const L = Math.round(total || 0);
  if (!v || L <= 0) return {};
  if (v.mode === "goal") return v.goal ? { [`g:${v.goal}`]: L } : {};
  if (v.mode !== "split") return { [v.mode]: L };
  const ks = v.dests ?? [];
  if (!ks.length) return {};
  if (v.smode === "custom") return Object.fromEntries(ks.map((k) => [k, minor(v.vals?.[k], v.currency)]));
  const w = ks.map((k) => (v.smode === "ratio" ? (v.ratios?.[k] === undefined ? 1 : num(v.ratios[k])) : 1));
  const parts = byWeights(L, w);
  return Object.fromEntries(ks.map((k, i) => [k, parts[i]]));
}

/**
 * Custom amounts: `key` was typed as `val` and is now "Set by you"; the other rows share what's
 * left evenly, the last taking the rounding. If every row is set by you, only `key` stays so.
 * With no key, the unlocked rows re-spread (the total or the places changed).
 * @param {SplitValue} v @param {number} total @param {string} [key] @param {string} [val]
 * @returns {SplitValue}
 */
export function rebalance(v, total, key, val) {
  const L = Math.round(total || 0),
    ks = v.dests ?? [],
    vals = { ...v.vals };
  let locked = new Set((v.locked ?? []).filter((k) => ks.includes(k)));
  if (key) {
    vals[key] = val ?? "";
    locked.add(key);
  }
  if (ks.every((k) => locked.has(k))) locked = new Set(key ? [key] : []);
  const free = ks.filter((k) => !locked.has(k));
  const rem = L - [...locked].reduce((a, k) => a + minor(vals[k], v.currency), 0);
  const each = free.length ? Math.floor(rem / free.length) : 0;
  free.forEach((k, i) => {
    vals[k] = String(toMajor(Math.max(0, i === free.length - 1 ? rem - each * (free.length - 1) : each), v.currency));
  });
  return { ...v, vals, locked: [...locked] };
}

/**
 * Why the choice can't be saved, or "" when it can. Sums may be off by up to one major unit.
 * @param {SplitValue} v @param {number} total @returns {string}
 */
export function check(v, total) {
  const L = Math.round(total || 0);
  if (L <= 0) return "";
  if (v.mode === "goal" && !v.goal) return "Pick a goal for it.";
  if (v.mode === "split" && (v.dests ?? []).length < 2) return "Pick at least two places, or choose one option above.";
  const amounts = Object.values(plan(v, L)),
    sum = amounts.reduce((a, b) => a + b, 0);
  const format = v.currency ? (/** @type {number} */ amount) => formatMoney(amount, null, v.currency) : inr;
  if (amounts.some((x) => x < 0)) return `Amounts can’t be below ${format(0)}.`;
  if (Math.abs(sum - L) > toMinor(1, v.currency)) return `The amounts add up to ${format(sum)}, not ${format(L)}.`;
  return "";
}

/**
 * The plan with any rounding gap (within `check`'s tolerance) put on the last place, so the parts
 * add up to `total` exactly. Use it to save.
 * @param {SplitValue} v @param {number} total @returns {Record<string, number>}
 */
export function exact(v, total) {
  const p = plan(v, total),
    ks = Object.keys(p);
  if (!ks.length) return p;
  const lastKey = ks[ks.length - 1];
  return { ...p, [lastKey]: p[lastKey] + Math.round(total) - ks.reduce((a, k) => a + p[k], 0) };
}

const LAST = "sf-split-last";

/** The last choice made in this context (a per-device default), or null. @param {string} ctx */
export function last(ctx) {
  try {
    return /** @type {SplitValue | null} */ ((JSON.parse(localStorage.getItem(LAST) ?? "{}") ?? {})[ctx] ?? null);
  } catch {
    return null;
  }
}

/**
 * Remember a choice for next time. Custom comes back as Equally, since the next total will differ.
 * @param {string} ctx @param {SplitValue} v
 */
export function remember(ctx, v) {
  try {
    const all = JSON.parse(localStorage.getItem(LAST) ?? "{}") ?? {};
    all[ctx] = { ...v, smode: v.smode === "custom" ? "equal" : v.smode, vals: {}, locked: [] };
    setPref(LAST, JSON.stringify(all));
  } catch {}
}

/**
 * A remembered choice made safe to reuse: goals that are gone are dropped; a goal choice whose goal
 * is gone, or a split left with fewer than two places, falls back to `fallback`.
 * @param {SplitValue | null} v @param {Set<string>} goalIds @param {SplitValue} fallback
 * @returns {SplitValue}
 */
export function revive(v, goalIds, fallback) {
  if (!v) return fallback;
  if (v.mode === "goal") return v.goal && goalIds.has(v.goal) ? v : fallback;
  const dests = (v.dests ?? []).filter((k) => !k.startsWith("g:") || goalIds.has(k.slice(2)));
  if (v.mode === "split" && dests.length < 2) return fallback;
  return { ...v, dests };
}

// ---- The cycle-end leftover rule (D20): Money Split <-> { carry, savings, goals: [{ goal_id, share }] }
// in basis points adding up to 10000 (rollover_rule_ok). Payday applies the shares to the real
// leftover (lib/rollover.mjs rolloverParts): that is the handoff's scale().

/** Place keys the leftover review uses. */
export const CARRY = "carry",
  SAVINGS = "savings";

/**
 * A planned split of a projected leftover -> the rule's shares, adding up to 10000. A goal whose
 * share rounds to 0 gives it to savings.
 * @param {Record<string, number>} p a plan (minor units)
 * @returns {import("./rollover.mjs").Rule}
 */
export function toRule(p) {
  const ks = Object.keys(p).filter((k) => p[k] > 0);
  if (!ks.length) return { carry: 10000, savings: 0, goals: [] };
  const bp = shareOut(
    10000,
    ks.map((k) => p[k]),
  );
  const share = new Map(ks.map((k, i) => [k, bp[i]]));
  const goals = ks.filter((k) => k.startsWith("g:") && (share.get(k) ?? 0) > 0);
  const dropped = ks
    .filter((k) => k.startsWith("g:") && !goals.includes(k))
    .reduce((s, k) => s + (share.get(k) ?? 0), 0);
  return {
    carry: share.get(CARRY) ?? 0,
    savings: (share.get(SAVINGS) ?? 0) + dropped,
    goals: goals.map((k) => ({ goal_id: k.slice(2), share: share.get(k) ?? 0 })),
  };
}

/**
 * A saved rule -> the Money Split value to start from. A goal that can't take money now gives its
 * share to savings (as at payday). A mixed rule comes back By ratio, its shares as parts.
 * @param {import("./rollover.mjs").Rule} rule @param {Set<string>} live goal ids
 * @returns {SplitValue}
 */
export function fromRule(rule, live) {
  const goals = (rule.goals ?? []).filter((g) => live.has(g.goal_id) && g.share > 0);
  const lost = (rule.goals ?? []).reduce((s, g) => s + (goals.includes(g) ? 0 : Number(g.share) || 0), 0);
  /** @type {Array<[string, number]>} */
  const parts = [
    [CARRY, Number(rule.carry) || 0],
    [SAVINGS, (Number(rule.savings) || 0) + lost],
    ...goals.map((g) => /** @type {[string, number]} */ ([`g:${g.goal_id}`, Number(g.share)])),
  ];
  const kept = parts.filter(([, s]) => s > 0);
  if (!kept.length) return init(CARRY);
  if (kept.length === 1) {
    const [k] = kept[0];
    return k.startsWith("g:") ? init("goal", [], { goal: k.slice(2) }) : init(k);
  }
  // Basis points as parts, in their simplest whole form (2500 / 7500 -> 1 / 3).
  const gcd = (/** @type {number} */ a, /** @type {number} */ b) => (b ? gcd(b, a % b) : a);
  const g = kept.reduce((a, [, s]) => gcd(a, s), 0);
  return init(
    "split",
    kept.map(([k]) => k),
    { smode: "ratio", ratios: Object.fromEntries(kept.map(([k, s]) => [k, String(s / g)])) },
  );
}
