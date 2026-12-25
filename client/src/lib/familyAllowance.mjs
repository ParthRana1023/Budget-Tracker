const DAY_MS = 86_400_000;
const iso = (date) => date.toISOString().slice(0, 10);

/**
 * The most recent occurrence of a schedule, or its first date when it has not started.
 * @param {{ start: string; cadence: "weekly" | "monthly" }} schedule
 * @param {string} today
 */
export function allowanceOccurrence(schedule, today) {
  if (schedule.start >= today) return schedule.start;
  const reference = new Date(today);
  const start = new Date(schedule.start);
  if (schedule.cadence === "weekly") {
    const weeks = Math.floor((reference.getTime() - start.getTime()) / (7 * DAY_MS));
    return iso(new Date(start.getTime() + weeks * 7 * DAY_MS));
  }
  const due = (month) => {
    const days = new Date(Date.UTC(reference.getUTCFullYear(), month + 1, 0)).getUTCDate();
    return iso(new Date(Date.UTC(reference.getUTCFullYear(), month, Math.min(start.getUTCDate(), days))));
  };
  const current = due(reference.getUTCMonth());
  return current <= today ? current : due(reference.getUTCMonth() - 1);
}
