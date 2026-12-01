// Date maths for the shared date picker (handoff v5 §1, components/ui/DatePicker.tsx). Dates are
// 'YYYY-MM-DD' strings throughout, worked out in UTC so no timezone can shift a day. Months are
// 0-based inside this file only.

const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
/** @param {number} y @param {number} m 0-based @param {number} d */
export const mk = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
/** @param {string} s */
export const parts = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return { y, m: m - 1, d };
};
/** Days in month m (0-based) of y. @param {number} y @param {number} m */
export const daysIn = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
/** @param {string} s @param {number} n */
export function addDays(s, n) {
  const { y, m, d } = parts(s);
  const t = new Date(Date.UTC(y, m, d + n));
  return mk(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate());
}
/** n months on, the day clamped to the month's end. @param {string} s @param {number} n */
export function addMonths(s, n) {
  const { y, m, d } = parts(s);
  const t = new Date(Date.UTC(y, m + n, 1));
  const Y = t.getUTCFullYear(),
    M = t.getUTCMonth();
  return mk(Y, M, Math.min(d, daysIn(Y, M)));
}
/** 0 = Sunday. @param {string} s */
export const weekday = (s) => {
  const { y, m, d } = parts(s);
  return new Date(Date.UTC(y, m, d)).getUTCDay();
};
export const isISO = (/** @type {unknown} */ s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

export const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
export const MON = MONTHS.map((m) => m.slice(0, 3));
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WD = WEEKDAYS.map((d) => d.slice(0, 3));

/** First day of the week for a locale (0 = Sunday); Monday when the browser can't say. @param {string} locale */
export function weekStartFor(locale) {
  try {
    const l = /** @type {any} */ (new Intl.Locale(locale));
    const wi = l.getWeekInfo ? l.getWeekInfo() : l.weekInfo;
    if (wi?.firstDay) return wi.firstDay % 7;
  } catch {}
  return 1;
}

/** Order of day / month / year and the separator in the locale's numeric date. @param {string} locale */
export function dateOrder(locale) {
  try {
    const p = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric" }).formatToParts(
      new Date(2026, 10, 24),
    );
    const o = p.filter((x) => ["day", "month", "year"].includes(x.type)).map((x) => x.type);
    const sep = (p.find((x) => x.type === "literal")?.value ?? "/").trim() || "/";
    if (o.length === 3) return { o, sep };
  } catch {}
  return { o: ["day", "month", "year"], sep: "/" };
}

/** "24/11/2026" in the locale's order. @param {string} s @param {string} locale */
export function numeric(s, locale) {
  const { o, sep } = dateOrder(locale);
  const { y, m, d } = parts(s);
  /** @type {Record<string, string>} */
  const map = { day: pad(d), month: pad(m + 1), year: String(y) };
  return o.map((k) => map[k]).join(sep);
}
/** "dd/mm/yyyy" in the locale's order. @param {string} locale */
export function placeholder(locale) {
  const { o, sep } = dateOrder(locale);
  /** @type {Record<string, string>} */
  const map = { day: "dd", month: "mm", year: "yyyy" };
  return o.map((k) => map[k]).join(sep);
}

/** "Today", "Yesterday", "Tomorrow", else "Tue 10 Nov" (with the year when not today's). @param {string} s @param {string} today */
export function friendly(s, today) {
  if (s === today) return "Today";
  if (s === addDays(today, -1)) return "Yesterday";
  if (s === addDays(today, 1)) return "Tomorrow";
  const { y, m, d } = parts(s);
  return `${WD[weekday(s)]} ${d} ${MON[m]}${y !== parts(today).y ? ` ${y}` : ""}`;
}
/** "today" or "16 Nov" (with the year when not today's). @param {string} s @param {string} today */
export function shortDay(s, today) {
  if (s === today) return "today";
  const { y, m, d } = parts(s);
  return `${d} ${MON[m]}${y !== parts(today).y ? ` ${y}` : ""}`;
}
/** "Monday 16 November 2026". @param {string} s */
export function longDay(s) {
  const { y, m, d } = parts(s);
  return `${WEEKDAYS[weekday(s)]} ${d} ${MONTHS[m]} ${y}`;
}

/**
 * What was typed in the field: the words today / yesterday / tomorrow, or a numeric date in the
 * locale's order (two-digit years are 20xx).
 * @param {string} text @param {string} today @param {string} locale
 * @returns {{ s: string } | { e: string }}
 */
export function parseTyped(text, today, locale) {
  const tx = text.trim().toLowerCase();
  if (tx === "today") return { s: today };
  if (tx === "yesterday") return { s: addDays(today, -1) };
  if (tx === "tomorrow") return { s: addDays(today, 1) };
  const bits = tx.split(/[/\-.\s,]+/).filter(Boolean);
  const { o } = dateOrder(locale);
  if (bits.length !== 3 || bits.some((b) => !/^\d+$/.test(b)))
    return { e: `Type the date like ${numeric(today, locale)}.` };
  /** @type {Record<string, number>} */
  const g = {};
  o.forEach((k, i) => (g[k] = Number(bits[i])));
  const y = bits[o.indexOf("year")].length <= 2 ? 2000 + g.year : g.year;
  if (g.month < 1 || g.month > 12 || g.day < 1 || y < 1900 || y > 2200 || g.day > daysIn(y, g.month - 1))
    return { e: "That date doesn’t exist. Check the day and month." };
  return { s: mk(y, g.month - 1, g.day) };
}

/**
 * The message for a date outside min..max (handoff §1 errors), or "" when it's in range.
 * @param {string} s @param {{ min?: string, max?: string, today: string, minMsg?: string, maxMsg?: string }} o
 */
export function rangeError(s, { min, max, today, minMsg, maxMsg }) {
  if (min && s < min) return minMsg || `Pick ${shortDay(min, today)} or later.`;
  if (max && s > max)
    return (
      maxMsg ||
      (max === today ? "That’s in the future. Pick today or earlier." : `Pick ${shortDay(max, today)} or earlier.`)
    );
  return "";
}

/**
 * The month grid: weeks of 7 cells starting on `weekStart`, blanks (null) before the 1st and
 * after the last day.
 * @param {number} y @param {number} m 0-based @param {number} weekStart
 * @returns {Array<Array<string | null>>}
 */
export function monthGrid(y, m, weekStart) {
  const off = (weekday(mk(y, m, 1)) - weekStart + 7) % 7;
  const n = daysIn(y, m);
  const cells = Array.from({ length: Math.ceil((off + n) / 7) * 7 }, (_, i) => {
    const d = i - off + 1;
    return d >= 1 && d <= n ? mk(y, m, d) : null;
  });
  return Array.from({ length: cells.length / 7 }, (_, r) => cells.slice(r * 7, r * 7 + 7));
}
