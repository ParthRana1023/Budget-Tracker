// Savings goal progress analytics. Amounts in paise; dates are local YYYY-MM-DD.
// Read-only: simulation never touches stored contributions.

import { calculateNeededPerMonth } from "./goalMetrics.mjs";
import { parseLocalDate, toLocalDateString, toLocalMonthKey } from "./periods.mjs";

const DAYS_PER_MONTH = 365.25 / 12;
const PACE_WINDOW_DAYS = 90;

/**
 * When a goal completes at a given monthly contribution.
 * @param {number} remaining paise still needed
 * @param {number} monthlyContribution paise per month
 * @param {Date} [referenceDate]
 * @returns {{ monthsToGo: number, completionMonthKey: string, completionLabel: string } | null} null if it never completes
 */
export function simulateGoalCompletion(remaining, monthlyContribution, referenceDate = new Date()) {
  if (remaining <= 0) {
    return { monthsToGo: 0, completionMonthKey: toLocalMonthKey(referenceDate), completionLabel: "Completed" };
  }
  if (!(monthlyContribution > 0)) return null;
  const monthsToGo = Math.ceil(remaining / monthlyContribution);
  const done = new Date(referenceDate.getFullYear(), referenceDate.getMonth() + monthsToGo, 1);
  return {
    monthsToGo,
    completionMonthKey: toLocalMonthKey(done),
    completionLabel: done.toLocaleDateString("en-IN", { month: "short", year: "numeric" }),
  };
}

/**
 * @param {{
 *   targetAmount: number, targetDate: string | null,
 *   contributions: Array<{ amount: number, date?: string | null }>,
 *   startingAmount?: number,
 *   referenceDate?: Date
 * }} input contributions must already be filtered to this goal; startingAmount = saved before tracking (not part of the pace)
 */
export function analyzeGoal({
  targetAmount,
  targetDate,
  contributions,
  startingAmount = 0,
  referenceDate = new Date(),
}) {
  const today = toLocalDateString(referenceDate);
  // Negative rows are money used from the goal ("Use this money"): it holds less, but stays
  // reached once what was put in met the target.
  const recorded = contributions.filter((c) => !c.date || c.date <= today);
  const raised = Number(startingAmount) + recorded.reduce((s, c) => s + Math.max(0, Number(c.amount)), 0);
  const usedRows = recorded.filter((c) => Number(c.amount) < 0);
  const used = usedRows.reduce((s, c) => s - Number(c.amount), 0);
  const usedOn = usedRows.reduce(
    (/** @type {string | null} */ d, c) => (c.date && (!d || c.date > d) ? c.date : d),
    null,
  );
  const current = raised - used;
  const remaining = Math.max(0, targetAmount - current);
  const percent = targetAmount > 0 ? Math.min(100, (current / targetAmount) * 100) : 0;
  const needed = calculateNeededPerMonth(targetAmount, current, targetDate, referenceDate);

  // Current pace: contributions over the last 90 days (or since the first contribution
  // if more recent, but at least a month), scaled to a month.
  const dated = recorded.filter((c) => c.date && Number(c.amount) > 0);
  const firstDate = dated.reduce((/** @type {string | null} */ min, c) => (!min || c.date < min ? c.date : min), null);
  let monthlyPace = 0;
  let hasPace = false;
  if (firstDate) {
    const utcDay = (/** @type {Date} */ d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    const daysSinceFirst = Math.round((utcDay(referenceDate) - utcDay(parseLocalDate(firstDate))) / 86400000) + 1;
    const windowDays = Math.max(30, Math.min(PACE_WINDOW_DAYS, daysSinceFirst));
    const windowStart = toLocalDateString(
      new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate() - windowDays + 1),
    );
    const recent = dated
      .filter((c) => c.date >= windowStart)
      .map((c) => c.date)
      .sort();
    const span = Date.parse(recent.at(-1) ?? "") - Date.parse(recent[0] ?? "");
    hasPace = new Set(recent.map((date) => date.slice(0, 7))).size >= 2 && span >= 14 * 86400000;
    const inWindow = recorded
      .filter((c) => c.date && c.date >= windowStart)
      .reduce((sum, c) => sum + Number(c.amount), 0);
    monthlyPace = Math.max(0, Math.round((inWindow / windowDays) * DAYS_PER_MONTH));
  }

  /** @type {"completed" | "on_track" | "behind" | "learning"} */
  let status;
  if (needed.isCompleted || (used > 0 && targetAmount > 0 && raised >= targetAmount)) status = "completed";
  else if (needed.isPastDeadline) status = "behind";
  else if (targetDate && monthlyPace > 0 && !hasPace) status = "learning";
  else status = monthlyPace >= needed.neededPerMonth ? "on_track" : "behind";

  return {
    targetAmount,
    current,
    remaining,
    percent,
    targetDate,
    hasTargetDate: !!targetDate,
    requiredMonthly: needed.neededPerMonth,
    monthsRemaining: needed.monthsRemaining,
    isPastDeadline: needed.isPastDeadline,
    monthlyPace,
    estimatedCompletion: simulateGoalCompletion(remaining, hasPace ? monthlyPace : 0, referenceDate),
    status,
    /** Money used from the goal, and the latest day it was used. */
    used,
    usedOn,
  };
}

/**
 * The dashboard's on-track bar for an unfinished goal with a future target date
 * (design handoff): solid = saved, striped = where the current monthly pace gets to
 * by the target month, plus a tag. Null when there is no bar to show.
 * @param {ReturnType<typeof analyzeGoal>} goal
 * @returns {{ projected: number, tag: "on_track" | "nothing_yet" | "learning" | "late", monthsLate: number } | null}
 */
export function goalTrack(goal) {
  if (goal.status === "completed" || !goal.hasTargetDate || goal.isPastDeadline || !(goal.targetAmount > 0))
    return null;
  if (goal.status === "learning") return { projected: goal.current, tag: "learning", monthsLate: 0 };
  const months = goal.monthsRemaining,
    pace = goal.monthlyPace;
  const projected = Math.min(goal.targetAmount, goal.current + pace * months);
  if (pace >= goal.requiredMonthly) return { projected, tag: "on_track", monthsLate: 0 };
  if (!(pace > 0)) return { projected, tag: "nothing_yet", monthsLate: 0 };
  return { projected, tag: "late", monthsLate: Math.max(1, Math.ceil(goal.remaining / pace) - months) };
}

/**
 * A goal with sub-goals holds no money itself (split_goal moves it into them).
 * @param {{ id: string }} goal @param {Array<{ parent_id?: string | null }>} goals
 */
export const canTakeMoney = (goal, goals) => !goals.some((g) => g.parent_id === goal.id);

/**
 * analyzeGoal's inputs for a goal. A main goal adds up its sub-goals: their targets, "already saved"
 * and contributions; its date is its own, or else the latest sub-goal date (null if none has one).
 * @template {{ id: string, target_amount: number | string, target_date: string | null, saved_before?: number | string | null, parent_id?: string | null }} G
 * @template {{ goal_id: string }} C
 * @param {G} goal @param {G[]} goals @param {C[]} contributions
 */
export function goalInputs(goal, goals, contributions) {
  const subs = goals.filter((g) => g.parent_id === goal.id);
  const own = subs.length ? subs : [goal];
  const ids = new Set(own.map((g) => g.id));
  const latest = own.reduce(
    (/** @type {string | null} */ d, g) => (g.target_date && (!d || g.target_date > d) ? g.target_date : d),
    null,
  );
  return {
    targetAmount: own.reduce((s, g) => s + Number(g.target_amount), 0),
    targetDate: goal.target_date ?? latest,
    startingAmount: own.reduce((s, g) => s + Number(g.saved_before ?? 0), 0),
    contributions: contributions.filter((c) => ids.has(c.goal_id)),
  };
}
