// Recap story copy (handoff v10 §5.1): turns recap() from lib/recap.mjs into the 10 cards. Server-safe,
// so the pages format money once and the client viewer only steps through strings.

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MON_L = [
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
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const parts = (d: string) => ({ y: d.slice(0, 4), m: Number(d.slice(5, 7)) - 1, d: Number(d.slice(8, 10)) });
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

/** '9–15 Nov', '28 Oct – 3 Nov', '4 Nov'; `year` adds the end's year. */
export function dateRange(from: string, to: string, year = false) {
  const a = parts(from),
    b = parts(to);
  const tail = `${MON[b.m]}${year ? ` ${b.y}` : ""}`;
  if (from === to) return `${b.d} ${tail}`;
  if (a.m === b.m && a.y === b.y) return `${a.d}–${b.d} ${tail}`;
  return `${a.d} ${MON[a.m]}${a.y !== b.y && year ? ` ${a.y}` : ""} – ${b.d} ${tail}`;
}

type Period = { kind: "cycle" | "year"; start: string; end: string; label: string };

/** 'October cycle' or '2026'. */
export const recapTitle = (p: Period) => (p.kind === "year" ? p.label : `${MON_L[parts(p.start).m]} cycle`);
/** '1–31 Oct 2026'. */
export const recapRange = (p: Period) => dateRange(p.start, p.end, true);

export type Theme = "lime" | "dark" | "paper";
export type RecapCard = { theme: Theme; k: string; v: string; s: string; meter?: number };

// Shape of recap() in lib/recap.mjs (plain JS, so typed here for the cards only).
type Recap = Period & {
  partial: boolean;
  spent: number;
  count: number;
  saved: number;
  savingsRate: number | null;
  vsPrevious: { field: string; diff: number; label: string; samePoint: boolean } | null;
  bestWeek: { start: string; end: string; spent: number } | null;
  topCategoryChange: { name: string; diff: number; deltaPct: number } | null;
  closestGoal: { name: string; pct: number; toGo: number } | null;
  noSpendDays: number;
  bestStreak: number;
  bestStreakFrom: string | null;
  bestStreakTo: string | null;
  biggestDay: { date: string; spent: number; what: string } | null;
  topPayee: { name: string; amount: number; count: number } | null;
  trips: { name: string; share: number; total: number } | null;
};

const clamp = (n: number) => Math.max(0, Math.min(100, n));

/** The 10 cards, always 10 (the progress bar has 10 segments); a card with nothing to say gets a fallback. */
export function recapCards(r: Recap, money: (minor: number) => string): RecapCard[] {
  const sf = r.partial ? " so far" : "";
  const vsKey = r.kind === "year" ? "Against last year" : "Against last period";
  const vs = r.vsPrevious;
  const cg = r.topCategoryChange;
  const day = r.biggestDay ? parts(r.biggestDay.date) : null;
  return [
    {
      theme: "lime",
      k: `Saved${sf}`,
      v: money(r.saved),
      s: r.savingsRate != null ? `${r.savingsRate}% of what came in.` : "No income logged yet.",
      meter: r.savingsRate != null ? clamp(r.savingsRate) : undefined,
    },
    vs
      ? {
          theme: "dark",
          k: vsKey,
          v: `${money(Math.abs(vs.diff))} ${vs.diff < 0 ? "less" : "more"}`,
          s:
            vs.field === "saved"
              ? `saved ${vs.samePoint ? "by this point in" : "than in"} ${vs.label}.`
              : vs.samePoint
                ? `spent than this point in ${vs.label}.`
                : `spent than the ${vs.label} cycle.`,
        }
      : { theme: "dark", k: vsKey, v: "First one", s: "Nothing to compare with yet." },
    { theme: "dark", k: `Spent${sf}`, v: money(r.spent), s: `across ${plural(r.count, "expense")}.` },
    r.bestWeek
      ? {
          theme: "dark",
          k: `Best week${sf}`,
          v: dateRange(r.bestWeek.start, r.bestWeek.end),
          s: `Only ${money(r.bestWeek.spent)} spent. Your lightest week.`,
        }
      : { theme: "dark", k: `Best week${sf}`, v: "Not yet", s: "Your lightest full week shows up here." },
    cg
      ? {
          theme: "paper",
          k: "Biggest category change",
          v: `${cg.name} ${cg.deltaPct >= 0 ? "+" : "−"}${Math.abs(cg.deltaPct)}%`,
          s: `${money(Math.abs(cg.diff))} ${cg.diff >= 0 ? "more" : "less"} than your usual.`,
        }
      : { theme: "paper", k: "Biggest category change", v: "Steady", s: "Nothing to compare with yet." },
    {
      theme: "lime",
      k: "No-spend days",
      v: plural(r.noSpendDays, "day"),
      s:
        r.bestStreak > 0 && r.bestStreakFrom && r.bestStreakTo
          ? `Best streak: ${plural(r.bestStreak, "day")}, ${dateRange(r.bestStreakFrom, r.bestStreakTo)}.`
          : "Every day had some spending.",
    },
    r.biggestDay && day
      ? {
          theme: "dark",
          k: "Biggest day",
          v: `${WEEKDAY[new Date(Number(day.y), day.m, day.d).getDay()]} ${day.d} ${MON[day.m]}`,
          s: `${money(r.biggestDay.spent)}, ${r.biggestDay.what}.`,
        }
      : { theme: "dark", k: "Biggest day", v: "No spending", s: "Nothing logged yet." },
    r.topPayee
      ? {
          theme: "dark",
          k: "Top payee",
          v: r.topPayee.name,
          s: `${plural(r.topPayee.count, "payment")} · ${money(r.topPayee.amount)}.`,
        }
      : { theme: "dark", k: "Top payee", v: "No payees", s: "Nothing logged yet." },
    r.closestGoal
      ? {
          theme: "paper",
          k: "Closest goal",
          v: r.closestGoal.name,
          s: `${r.closestGoal.pct}% there. ${money(r.closestGoal.toGo)} to go.`,
          meter: clamp(r.closestGoal.pct),
        }
      : { theme: "paper", k: "Closest goal", v: "No goals", s: "Goals you add show up here." },
    r.trips
      ? {
          theme: "dark",
          k: "Trips",
          v: r.trips.name,
          s:
            r.trips.total !== r.trips.share
              ? `Your share: ${money(r.trips.share)} of ${money(r.trips.total)}.`
              : `Your share: ${money(r.trips.share)}.`,
        }
      : { theme: "dark", k: "Trips", v: "No trips", s: "Trips you add show up here." },
  ];
}
