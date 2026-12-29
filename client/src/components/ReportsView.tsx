"use client";

// Reports (design handoff, Reports): Overview, Spending habits, Categories, Plan ahead.
// Most figures open a side panel listing the entries behind them.

import { InvestmentsReport } from "./dashboard/Investments";
import type { Investment, InvestmentInterest } from "./dashboard/types";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createClient } from "@/utils/supabase/client";
import { formatExact, inr, inrShort, toMinor } from "@/lib/money.mjs";
import { addDaysStr, dayLabel, effectiveDate, shortDate } from "@/lib/cycle.mjs";
import { cycleFor, paySchedule } from "@/lib/periods.mjs";
import { planFor, saveFirstAmount } from "@/lib/plan.mjs";
import { whatIf } from "@/lib/whatIf.mjs";
import { bankMoves, dueBetween, kindOf } from "@/lib/investments.mjs";
import {
  cycleHistory,
  comparisonPeriods,
  flexByDay,
  forecastNext,
  isNewSavings,
  monthOverMonth,
  overviewTotals,
  planAheadHistory,
  recentSalary,
  reportSchedule,
  spendingTier,
  suggestPlanLimits,
  topPayees,
  weekdayAverages,
  type Grouping,
} from "@/lib/reports.mjs";
import { spendByMethod } from "@/lib/paymentMethods.mjs";
import { paymentChartColor, type CategoryChartColor } from "@/lib/chartColors.mjs";
import { noSpendStreaks, streakIn, weekStartOf } from "@/lib/streaks.mjs";
import { Info } from "lucide-react";
import Drawer from "./ui/Drawer";
import { useToast } from "./ui/Toast";
import {
  type Category,
  type CreditCard,
  type CycleLimit,
  type Debt,
  type DebtPayment,
  type RecurringItem,
  type Settings,
  type Tx,
} from "./dashboard/types";
import CardsReport from "./CardsReport";
import { categoryParts } from "@/lib/split.mjs";
import { withCycleLimits } from "@/lib/cycleLimits.mjs";
import { everydayPace, hiddenKeys, learnForecast } from "@/lib/forecast.mjs";
import { recurringStatus } from "@/lib/recurringStatus.mjs";
import CountUp from "@/components/ui/CountUp";
import { REPORT_CARD as CARD, ReportHead as Head, ReportKey as Key } from "./ReportCard";
import MonthOverMonth from "./MonthOverMonth";
import PlanBreakdown from "./PlanBreakdown";

const SPENDING_PACE = "var(--spending-pace)";
const CHANGE_COLOR = { below: "var(--savings)", near: "var(--warn)", above: "var(--spent)" };
const monthCount = (n: number) => `${n} ${n === 1 ? "month" : "months"}`;
const average = <T,>(items: T[], value: (item: T) => number) =>
  items.length ? items.reduce((sum, item) => sum + value(item), 0) / items.length : 0;
const CALENDAR_SPENDING = [
  { label: "Low spend", color: "var(--calendar-low)", strength: 25 },
  { label: "Moderate spend", color: "var(--calendar-medium)", strength: 32 },
  { label: "High spend", color: "var(--calendar-high)", strength: 40 },
] as const;
const spendShade = (level: (typeof CALENDAR_SPENDING)[number], weekend = false) =>
  `color-mix(in srgb, ${level.color} ${level.strength + (weekend ? 20 : 0)}%, var(--tile))`;

type Cycle = ReturnType<typeof cycleHistory>[number];
type Suggestion = ReturnType<typeof suggestPlanLimits>[number];
type AppliedLimit = { suggestion: Suggestion; message: string; undo: () => PromiseLike<{ error: unknown }> };
const SUGGESTION_ACTION =
  "min-h-11 cursor-pointer rounded-full border border-line-2 px-4 text-sm font-semibold disabled:opacity-60";
const SUGGESTION_PRIMARY =
  "min-h-11 cursor-pointer rounded-full bg-lime px-4 text-sm font-bold text-lime-ink disabled:opacity-60";
type Tab = "overview" | "habits" | "categories" | "plan";
type DrillRow = { a: string; b: string; amt: number };

const TABS: Array<[Tab, string]> = [
  ["overview", "Overview"],
  ["habits", "Spending habits"],
  ["categories", "Categories"],
  ["plan", "Plan ahead"],
];
const EMPTY: Record<Tab, [string, string]> = {
  overview: [
    "Comparisons need more history.",
    "Log what you spend for a week or two. Month-over-month charts and your savings rate need one full cycle.",
  ],
  habits: [
    "Patterns need a few weeks of entries.",
    "The pace chart, calendar and weekday averages fill in as you log flexible spending.",
  ],
  categories: [
    "No month to compare yet.",
    "Once a cycle closes, each category is checked against its limit and your average.",
  ],
  plan: [
    "Forecasts start after your first cycle.",
    "Next month’s forecast and suggested limits are built from what you actually spent.",
  ],
};
const SUB = "text-[13px] text-muted";
const ROW_BUTTON_STYLE =
  "cursor-pointer items-center gap-x-4 gap-y-1.5 border-0 border-b border-line bg-transparent py-2.5 text-left";
const ROW_BTN = `flex flex-wrap ${ROW_BUTTON_STYLE}`;
const ROMAN = ["i", "ii", "iii", "iv"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Stats({ items }: { items: Array<{ label: string; value: string; note: string; color: string }> }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-3 border-t border-line pt-3.5">
      {items.map((s) => (
        <div key={s.label} className="flex flex-col gap-0.5">
          <span className={SUB}>{s.label}</span>
          <span className="tabular font-serif text-[28px] leading-none">
            <CountUp text={s.value} />
          </span>
          <span className="text-[13px] font-semibold" style={{ color: s.color }}>
            {s.note}
          </span>
        </div>
      ))}
    </div>
  );
}

export default function ReportsView({
  transactions,
  categories,
  categoryColor,
  settings,
  recurringItems,
  today,
  onChanged,
  grouping = "cycle",
  convertedNote = null,
  cards = [],
  debts = [],
  debtPayments = [],
  investments = [],
  interest = [],
  cycleLimits = [],
  userId,
  goals,
  onInvestments,
}: {
  /** Investments and their interest, for the Overview's Investments section (handoff v5 §6). */
  investments?: Investment[];
  interest?: InvestmentInterest[];
  /** One-cycle limits (v13): each cycle uses its own overrides when set. */
  cycleLimits?: CycleLimit[];
  userId: string;
  goals: NonNullable<Parameters<typeof whatIf>[0]["goals"]>;
  onInvestments?: () => void;
  transactions: Tx[];
  categories: Category[];
  categoryColor: CategoryChartColor;
  settings: Settings | null;
  recurringItems: RecurringItem[];
  today: string;
  onChanged: () => Promise<unknown>;
  /** Group every tab by pay-day cycle or by calendar month (no toggle yet: designed later). */
  grouping?: Grouping;
  /** After a base switch: how older cycles were converted ("Before 1 Dec, amounts are converted…"). */
  convertedNote?: string | null;
  /** Credit cards, for the Credit cards panel (Habits tab). */
  cards?: CreditCard[];
  debts?: Debt[];
  debtPayments?: DebtPayment[];
}) {
  const toast = useToast();
  const controlsRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const controls = controlsRef.current;
    const root = controls?.parentElement;
    if (!controls || !root) return;
    const header = root.parentElement?.querySelector<HTMLElement>("[data-app-header]");
    const measure = () => {
      root.style.setProperty("--reports-header-height", `${header?.offsetHeight ?? 0}px`);
      root.style.setProperty("--reports-controls-height", `${controls.offsetHeight}px`);
    };
    measure();
    const resize = new ResizeObserver(measure);
    if (header) resize.observe(header);
    resize.observe(controls);
    return () => resize.disconnect();
  }, []);
  const [tab, setActiveTab] = useState<Tab>("overview");
  const [preferredRange, setRange] = useState<number | "all">(6);
  const allTime = preferredRange === "all";
  // Decision B: averages, per day, categories and limits leave trips out unless this is on.
  const [includeTrips, setIncludeTrips] = useState(true);
  const [markerStarts, setMarkerStarts] = useState<Map<string, string>>(() => new Map());
  const rememberCategoryMarkers = () => {
    if (tab !== "categories" || !panelRef.current) return;
    const positions = new Map<string, string>();
    for (const marker of panelRef.current.querySelectorAll<HTMLElement>("[data-grow-marker][data-category-id]")) {
      const trackWidth = marker.parentElement?.clientWidth ?? 0;
      const categoryId = marker.dataset.categoryId;
      if (!categoryId || !trackWidth) continue;
      const left = getComputedStyle(marker).left;
      const amount = parseFloat(left);
      if (Number.isFinite(amount))
        positions.set(categoryId, `${left.endsWith("%") ? amount : (amount / trackWidth) * 100}%`);
    }
    if (positions.size) setMarkerStarts((previous) => new Map([...previous, ...positions]));
  };
  const setTab = (next: Tab) => {
    if (next !== tab) rememberCategoryMarkers();
    setActiveTab(next);
  };
  const hasTrips = transactions.some((t) => t.trip_id);
  const [calendarCycle, setCalendarCycle] = useState("");
  const [drill, setDrill] = useState<{ title: string; sub: string; rows: DrillRow[] } | null>(null);
  const [applyFor, setApplyFor] = useState<string | null>(null);
  const [applied, setApplied] = useState<Record<string, AppliedLimit>>({});
  const [savingSuggestion, setSavingSuggestion] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);
  const [jumpToSuggestions, setJumpToSuggestions] = useState(false);
  const [dismissals, setDismissals] = useState<
    Array<{ kind: string; ref: string; dismissed_on: string; score: number | null }>
  >([]);
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    if (query.get("rtab") === "plan" || query.get("scroll") === "sugg") setTab("plan");
    if (query.get("scroll") === "sugg") setJumpToSuggestions(true);
    void createClient()
      .from("forecast_dismissals")
      .select("kind, ref, dismissed_on, score")
      .then(({ data }) => setDismissals(data ?? []));
  }, []);
  useEffect(() => {
    if (!jumpToSuggestions || tab !== "plan") return;
    document.getElementById("sugg")?.scrollIntoView();
    setJumpToSuggestions(false);
  }, [jumpToSuggestions, tab]);
  const schedule = useMemo(() => paySchedule(settings), [settings]);

  const active = categories.filter((c) => c.is_active !== false);
  const flex = active.filter((c) => c.type === "flexible"),
    fixed = active.filter((c) => c.type === "fixed");
  const byId = new Map(categories.map((c) => [c.id, c]));
  const catsFor = (cycleStart: string) => withCycleLimits(active, cycleLimits, cycleStart);
  const limIn = (c: Category, cycleStart: string) =>
    Number(withCycleLimits([c], cycleLimits, cycleStart)[0].monthly_limit);
  const hist = useMemo(
    () =>
      cycleHistory({
        transactions,
        categories,
        schedule,
        settings,
        today,
        count: allTime ? undefined : 13,
        grouping,
        includeTrips,
      }),
    [transactions, categories, schedule, settings, today, grouping, includeTrips, allTime],
  );
  const cur = hist[hist.length - 1];
  const prior = hist.slice(0, -1);
  const ranges = [1, 3, 6, 12].filter((months) => {
    const window = prior.slice(-months);
    return months === 1 || (window.length === months && window.every((cy) => cy.entries.length > 0));
  });
  const selected =
    preferredRange === "all" ? preferredRange : (ranges.filter((months) => months <= preferredRange).at(-1) ?? 1);
  const range = selected === "all" ? prior.length : selected;
  const rangeStart = prior.at(-range)?.period.startStr;
  const rangeEnd = prior.at(-1)?.period.endStr;
  const rangeDates =
    rangeStart && rangeEnd
      ? `${shortDate(rangeStart)} ${rangeStart.slice(0, 4)} – ${shortDate(rangeEnd)} ${rangeEnd.slice(0, 4)}`
      : null;
  const comparison = comparisonPeriods(hist, range);
  const done = comparison.filter((c) => c.entries.length > 0);
  const hasComparison = comparison.length > 0;
  const comparisonName = allTime
    ? "All-time average"
    : comparison.length === 1
      ? comparison[0].labelLong
      : `${comparison.length}-month average`;
  // No-spend days (v10) for the calendar: no flexible spending, bills and trips don't count.
  const noSpend = useMemo(
    () =>
      new Set(
        noSpendStreaks({
          transactions,
          categories,
          today,
          cycleStart: cur.period.startStr,
          weekStart: weekStartOf(today, settings?.week_start ?? 1),
        }).days,
      ),
    [transactions, categories, today, cur.period.startStr, settings?.week_start],
  );
  /** No-spend days among the first n days from start. */
  const noSpendIn = (start: string, n: number) =>
    Array.from({ length: n }, (_, k) => addDaysStr(start, k)).filter((d) => noSpend.has(d)).length;
  const shown = [...comparison, cur];
  const DAY = cur.period.daysElapsed,
    N = cur.period.totalDays;
  const avgSame = average(comparison, (cy) => flexByDay(cy, DAY));
  const paceEntries =
    grouping === "month" ? transactions.map((entry) => ({ ...entry, counts_from: null })) : transactions;
  const paceSettings = grouping === "month" ? { month_start_day: 1 } : settings;
  const throughDay = (cy: Cycle, entry: Tx) =>
    (grouping === "month" ? entry.date : effectiveDate(entry)) <=
    addDaysStr(cy.period.startStr, Math.min(DAY, cy.period.totalDays) - 1);
  const curCats = catsFor(cur.period.startStr);
  const budget = curCats.filter((c) => c.type === "flexible").reduce((s, c) => s + Number(c.monthly_limit), 0);
  const fixedTotal = curCats.filter((c) => c.type === "fixed").reduce((s, c) => s + Number(c.monthly_limit), 0);
  // The plan in force for the current period (salary and save-first % can change per cycle).
  const curPlan = planFor(settings, cur.period.startStr);
  // A fixed amount saved first counts as its share of the salary.
  const target =
    curPlan.savings_amount != null
      ? curPlan.take_home_pay
        ? Math.round((curPlan.savings_amount / curPlan.take_home_pay) * 100)
        : 0
      : Number(curPlan.savings_pct ?? 0);
  const catName = (t: Tx) => byId.get(t.category_id ?? "")?.name;
  const rowsOf = (list: Tx[]): DrillRow[] =>
    [...list]
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .map((t) => ({
        a: t.note || t.payee || catName(t) || "Entry",
        b: `${shortDate(t.date)} · ${catName(t) ?? (t.type === "income" ? "Income" : "Savings")}${
          t.original_currency ? ` · ${formatExact(Number(t.original_amount), t.original_currency)}` : ""
        }${t.recorded_currency ? ` · ${formatExact(Number(t.recorded_amount), t.recorded_currency)}` : ""}`,
        amt: Number(t.amount),
      }));
  // A split expense shows as one row per part, each in its own category.
  const flexEntries = (cy: Cycle, filter: (t: Tx) => boolean = () => true) =>
    (cy.entries as Tx[])
      .filter((t) => t.type === "expense" && !t.from_reserve && (includeTrips || !t.trip_id))
      .flatMap((t) =>
        categoryParts(t)
          .filter((p) => p.amount > 0)
          .map((p) => ({ ...t, category_id: p.category_id, amount: p.amount, split: null })),
      )
      .filter((t) => byId.get(t.category_id ?? "")?.type !== "fixed" && filter(t));
  const open = (title: string, sub: string, rows: DrillRow[]) => setDrill({ title, sub, rows });
  const empty = tab === "habits" ? !shown.some((cy) => cy.spent > 0) : !hasComparison;

  const onTabKey = (e: KeyboardEvent) => {
    const i = TABS.findIndex(([k]) => k === tab);
    const next = ({ ArrowRight: (i + 1) % 4, ArrowLeft: (i + 3) % 4, Home: 0, End: 3 } as Record<string, number>)[
      e.key
    ];
    if (next === undefined) return;
    e.preventDefault();
    setTab(TABS[next][0]);
    document.getElementById(`rtab-${TABS[next][0]}`)?.focus();
  };

  // ------------------------------------------------------------------ Overview
  // Investments (handoff v5 §6): on Overview after Savings rate, once there are any.
  const invSection = onInvestments && (investments.length > 0 || interest.length > 0) && (
    <InvestmentsReport investments={investments} interest={interest} today={today} onOpen={onInvestments} />
  );
  const periodLabel = hasComparison
    ? `Last ${monthCount(comparison.length)} and ${cur.labelLong} so far`
    : `${cur.labelLong} so far`;
  const monthRowsFor = (cycles: Cycle[]) =>
    monthOverMonth(cycles, { transactions, categories, investments, cards, debts, payments: debtPayments, today });
  const financialSummary = (outstandingDebt: number) => {
    const totals = overviewTotals(shown, includeTrips);
    const savedRate = totals.income > 0 ? (totals.saved / totals.income) * 100 : null;
    const asShareOfIncome = (amount: number) =>
      totals.income > 0 ? `${Math.round((amount / totals.income) * 100)}%` : "—";
    const netInvested = 0 - bankMoves(investments, shown[0].period.startStr, today);
    const sections = [
      {
        label: "Income",
        value: inr(totals.income),
        color: "var(--income)",
        details: [
          ["Salary", inr(totals.salary)],
          ["Other income", inr(totals.otherIncome)],
          ...(hasComparison
            ? [["Average per completed month", inr(average(comparison, (cycle) => cycle.income))]]
            : []),
        ],
      },
      {
        label: "Spent",
        value: inr(totals.spent),
        color: "var(--spent)",
        details: [
          ["Fixed bills", inr(totals.fixed)],
          ["Flexible spending", inr(totals.flexible)],
          ...(includeTrips ? [["Trip spending", inr(totals.tripSpending)]] : []),
          ["Spending as a share of income", asShareOfIncome(totals.spent)],
          ["Fixed bills as a share of income", asShareOfIncome(totals.fixed)],
        ],
      },
      {
        label: "Saved",
        value: inr(totals.saved),
        color: "var(--lime-text)",
        details: [
          ["Set aside in completed cycles", inr(totals.setAside)],
          ["Rollover moved to savings", inr(totals.savedRollover)],
          ["Other additions to savings", inr(totals.otherSaved)],
          [`Savings rate · ${target}% target`, savedRate === null ? "—" : `${Math.round(savedRate)}%`],
        ],
      },
      {
        label: "Net invested",
        value: inr(netInvested),
        color: "var(--investment-chart)",
        note: "Contributions less principal returned",
        details: [
          ["Card payments", inr(totals.cardPayments)],
          ["Debt outstanding today", inr(outstandingDebt)],
        ],
      },
    ];

    return (
      <section className={`${CARD} @container flex-[3_1_480px]`}>
        <Head title="Income, spending and savings" sub={periodLabel} />
        <div className="grid flex-1 gap-3 @min-[470px]:grid-cols-2">
          {sections.map(({ label, value, color, note, details }) => (
            <div key={label} className="flex min-w-0 flex-col gap-3 rounded-xl border border-line bg-tile-2 p-3.5">
              <div className="flex flex-col gap-1">
                <h3 className="eyebrow m-0">{label}</h3>
                <span
                  className="tabular font-serif text-[clamp(24px,8cqw,34px)] leading-none wrap-anywhere"
                  style={{ color }}
                >
                  <CountUp text={value} />
                </span>
                {note && <span className="text-xs text-muted">{note}</span>}
              </div>
              <dl className="m-0 mt-auto grid gap-2.5 border-t border-line-2 pt-3 text-sm">
                {details.map(([name, amount]) => (
                  <div key={name} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <dt className="text-ink-2">{name}</dt>
                    <dd className="tabular m-0 font-semibold">{amount}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </section>
    );
  };
  const overview = () => {
    const soFar = flexByDay(cur, DAY);
    const delta = (v: number) =>
      soFar <= v
        ? { note: `${inr(v - soFar)} less now`, color: "var(--lime-text)" }
        : { note: `${inr(soFar - v)} more now`, color: "var(--warn)" };
    const rated = shown.filter((c) => !c.partial && c.rate !== null);
    const avgRate = rated.length ? rated.reduce((s, c) => s + c.rate!, 0) / rated.length : 0;
    const months = monthCount(comparison.length);
    const worst = flex
      .map((c) => ({
        c,
        lim: limIn(c, cur.period.startStr),
        n: comparison.filter((cy) => {
          const lim = limIn(c, cy.period.startStr);
          return lim > 0 && (cy.byCat.get(c.id) ?? 0) > lim;
        }).length,
      }))
      .filter((x) => x.n > 0 || x.lim > 0)
      .sort((a, b) => b.n - a.n)[0];
    const weekendOf = (cy: Cycle) =>
      cy.daily.reduce(
        (s, v, i) => s + ([0, 6].includes(new Date(`${addDaysStr(cy.period.startStr, i)}T12:00:00`).getDay()) ? v : 0),
        0,
      );
    const insights = [
      soFar <= avgSame
        ? {
            text: `You’ve spent ${inr(avgSame - soFar)} less on flexible items than ${comparisonName} by day ${DAY}.`,
            color: "var(--lime-text)",
            go: () => setTab("habits"),
          }
        : {
            text: `You’ve spent ${inr(soFar - avgSame)} more on flexible items than ${comparisonName} by day ${DAY}.`,
            color: "var(--warn)",
            go: () => setTab("habits"),
          },
      worst && worst.n > 0
        ? {
            text: `${worst.c.name} went over its ${worst.lim ? `${inr(worst.lim)} ` : ""}limit in ${worst.n} of the last ${months}.`,
            color: "var(--warn)",
            go: () => setTab("categories"),
          }
        : {
            text: `Every limit held across the last ${months}.`,
            color: "var(--lime-text)",
            go: () => setTab("categories"),
          },
      comparison.some((cy) => cy.flex > 0)
        ? {
            text: `Weekends made up ${Math.round((average(comparison, weekendOf) / average(comparison, (cy) => cy.flex)) * 100)}% of flexible spending over the last ${months}.`,
            color: "var(--ink-2)",
            go: () => setTab("habits"),
          }
        : null,
      rated.length && target
        ? Math.round(avgRate) >= target
          ? {
              text: `Your savings rate averaged ${Math.round(avgRate)}%, ${Math.round(avgRate) === target ? "right on" : "above"} your ${target}% target.`,
              color: "var(--lime-text)",
              go: () => setTab("plan"),
            }
          : {
              text: `Your savings rate averaged ${Math.round(avgRate)}%, ${target - Math.round(avgRate)} points under your ${target}% target.`,
              color: "var(--warn)",
              go: () => setTab("plan"),
            }
        : null,
    ].filter((x): x is { text: string; color: string; go: () => void } => !!x);
    const monthRows = monthRowsFor(shown);
    const dist = flex
      .map((c) => ({ c, v: shown.reduce((s, cy) => s + (cy.byCat.get(c.id) ?? 0), 0) }))
      .filter((d) => d.v > 0)
      .sort((a, b) => b.v - a.v);
    const distTotal = dist.reduce((s, d) => s + d.v, 0);
    const pts = shown.map((c, i) => [
      shown.length > 1 ? (i / (shown.length - 1)) * 600 : 300,
      200 - Math.min(100, Math.max(0, c.rate ?? 0)) * 2,
    ]);

    return (
      <>
        <div className="flex flex-wrap gap-3.5">
          <section className={`${CARD} flex-[3_1_520px]`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="eyebrow">This month so far · flexible spending</span>
              <button
                type="button"
                onClick={() => open(`${cur.labelLong} so far`, "Flexible spending", rowsOf(flexEntries(cur)))}
                className="cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-lime-text hover:text-ink"
              >
                See transactions
              </button>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className="tabular font-serif text-[clamp(56px,9vw,88px)] leading-[.9]" data-testid="so-far">
                <CountUp text={inr(soFar)} />
              </span>
              <span className="font-serif text-xl text-ink-2">
                of {inr(budget)} budget ·{" "}
                <em>
                  {budget ? Math.round((soFar / budget) * 100) : 0}% used, {Math.round((DAY / N) * 100)}% of the cycle
                  gone
                </em>
              </span>
            </div>
            <Stats
              items={[
                { label: `${comparisonName}, by day ${DAY}`, value: inr(avgSame), ...delta(avgSame) },
                {
                  label: "Fixed bills paid",
                  value: inr(cur.fixed),
                  note: fixedTotal - cur.fixed > 0 ? `${inr(fixedTotal - cur.fixed)} still due` : "All paid",
                  color: "var(--muted)",
                },
              ]}
            />
          </section>
          <section className={`${CARD} flex-[2_1_340px]`}>
            <Head title="What stands out" />
            {insights.slice(0, 4).map((x, i) => (
              <button
                key={x.text}
                type="button"
                onClick={x.go}
                className="flex cursor-pointer gap-3 rounded-xl border-0 bg-transparent p-2 text-left hover:bg-tile-2"
              >
                <span className="w-5 font-serif text-lg text-muted italic">{ROMAN[i]}</span>
                <span className="font-serif text-lg leading-[1.3] text-pretty" style={{ color: x.color }}>
                  {x.text}
                </span>
              </button>
            ))}
          </section>
        </div>

        <MonthOverMonth
          monthRows={monthRows}
          currentLabel={cur.labelLong}
          currentDay={DAY}
          onMonth={(c) =>
            open(
              `${c.labelLong} ${c.year}`,
              `${c.entries.length} entries`,
              rowsOf((c.entries as Tx[]).filter((t) => t.type !== "income")),
            )
          }
        />

        <section className={CARD}>
          <Head
            title="Savings rate"
            sub="Includes money set aside from income in completed cycles and money moved to savings."
          >
            <span className={SUB}>
              Target <strong className="text-ink">{target}%</strong>
            </span>
          </Head>
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="tabular font-serif text-[44px] leading-none">
              <CountUp text={`${Math.round(avgRate)}%`} />
            </span>
            <span className={SUB}>average · last {months}</span>
            <span
              className="text-[13px] font-semibold"
              style={{ color: avgRate >= target ? "var(--lime-text)" : "var(--warn)" }}
            >
              {Math.round(avgRate) === target
                ? "Right on target"
                : avgRate >= target
                  ? `${Math.round(avgRate - target)} points above target`
                  : `${Math.round(target - avgRate)} points below target`}
            </span>
          </div>
          <div className="relative h-[200px]">
            <span
              className="absolute inset-x-0 border-t border-dashed border-lime"
              style={{ top: `${100 - Math.min(100, target)}%` }}
            />
            <svg
              viewBox="0 0 600 200"
              preserveAspectRatio="none"
              aria-hidden
              className="absolute inset-0 h-full w-full overflow-visible"
            >
              <polyline
                points={pts.map((p) => p.join(",")).join(" ")}
                fill="none"
                stroke="var(--ink)"
                strokeWidth="2"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            {shown.map((c, i) => (
              <button
                key={c.key}
                type="button"
                onClick={() =>
                  open(
                    `${c.labelLong} savings`,
                    c.rate === null ? "No income recorded" : `${Math.round(c.rate)}% of income`,
                    [
                      ...(c.setAside > 0
                        ? [{ a: "Savings set aside", b: "Funded from income in completed cycles", amt: c.setAside }]
                        : []),
                      ...rowsOf((c.entries as Tx[]).filter(isNewSavings)),
                    ],
                  )
                }
                aria-label={`${c.labelLong}: ${c.rate === null ? "no income" : `${Math.round(c.rate)}% saved`}`}
                data-chart-point
                className="absolute -mt-1.5 -ml-1.5 h-3 w-3 cursor-pointer rounded-full border-2 border-tile bg-ink p-0"
                style={{ left: `${(pts[i][0] / 600) * 100}%`, top: `${(pts[i][1] / 200) * 100}%` }}
              />
            ))}
          </div>
        </section>

        {invSection}

        <div className="flex flex-wrap gap-3.5">
          {financialSummary(monthRows.at(-1)?.debt ?? 0)}
          <section className={`${CARD} flex-[2_1_320px]`}>
            <Head
              title="Where flexible money went"
              sub={`Last ${months} and ${cur.labelLong} so far · ${inr(distTotal)} total`}
            />
            <div aria-hidden className="flex h-3 gap-[3px] overflow-hidden rounded-md">
              {dist.map((d) => (
                <span
                  key={d.c.id}
                  data-grow
                  style={{ width: `${(d.v / Math.max(1, distTotal)) * 100}%`, background: categoryColor(d.c.id) }}
                />
              ))}
            </div>
            <div className="flex flex-col">
              {dist.map((d) => (
                <button
                  key={d.c.id}
                  type="button"
                  onClick={() =>
                    open(
                      d.c.name,
                      `Last ${months} and ${cur.labelLong} so far`,
                      rowsOf(shown.flatMap((cy) => flexEntries(cy, (t) => t.category_id === d.c.id))),
                    )
                  }
                  aria-label={`${d.c.name}: ${inr(d.v)}`}
                  className="flex cursor-pointer items-center gap-2.5 border-0 border-b border-line bg-transparent py-2.5 text-left hover:text-lime-text"
                >
                  <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: categoryColor(d.c.id) }} />
                  <span className="flex-1 font-medium">{d.c.name}</span>
                  <span className="tabular font-semibold">{inr(d.v)}</span>
                  <span className="tabular w-10 text-right text-[13px] text-muted">
                    {Math.round((d.v / distTotal) * 100)}%
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>
      </>
    );
  };

  // ------------------------------------------------------------------ Spending habits
  const habits = () => {
    const cum = (cy: Cycle, upTo: number) => Array.from({ length: upTo + 1 }, (_, k) => flexByDay(cy, k));
    const curCum = cum(cur, DAY);
    const prevCum = hasComparison
      ? Array.from({ length: N + 1 }, (_, day) => average(comparison, (cy) => flexByDay(cy, day)))
      : [];
    const top = Math.max(1, budget, ...curCum, ...prevCum) * 1.05;
    const Y = (v: number) => 240 - (v / top) * 240;
    const pts = (arr: number[], n: number) =>
      arr.map((v, k) => `${((k / n) * 600).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
    const learned = learnForecast({
      entries: paceEntries,
      settings: paceSettings,
      categories,
      today,
    });
    const { remaining } = everydayPace({ entries: paceEntries, period: cur.period, today, byId, learned });
    const due =
      DAY < N
        ? recurringItems.reduce((sum, item) => {
            if (item.type !== "expense" || byId.get(item.category_id ?? "")?.type === "fixed") return sum;
            const { key } = recurringStatus(item, { cycleTransactions: cur.entries, period: cur.period, today });
            return key === "due" || key === "upcoming" ? sum + Number(item.amount) : sum;
          }, 0)
        : 0;
    const proj = remaining === null ? null : cur.flex + remaining + due;
    const cal = shown.find((cy) => cy.key === calendarCycle) ?? cur;
    // The line under the legend (v10 §4): up to yesterday; the running streak only for this period.
    const yesterday = addDaysStr(today, -1);
    const calNs = streakIn(
      [...noSpend],
      cal.period.startStr,
      cal.period.endStr < yesterday ? cal.period.endStr : yesterday,
    );
    // Week start (Settings › Preferences): 1 Monday, 0 Sunday. Weekday indexes below are Mon=0..Sun=6.
    const weekStart = settings?.week_start ?? 1;
    const order = weekStart === 1 ? [0, 1, 2, 3, 4, 5, 6] : [6, 0, 1, 2, 3, 4, 5];
    const lead = (new Date(`${cal.period.startStr}T12:00:00`).getDay() - weekStart + 7) % 7;
    const maxD = Math.max(1, ...cal.daily);
    const calBudget = withCycleLimits(flex, cycleLimits, cal.period.startStr).reduce(
      (s, c) => s + Number(c.monthly_limit),
      0,
    );
    const dayShare = calBudget / cal.period.totalDays;
    const wk = weekdayAverages(shown, today),
      wkMax = Math.max(1, ...wk);
    const weekday = (wk[0] + wk[1] + wk[2] + wk[3] + wk[4]) / 5,
      weekend = (wk[5] + wk[6]) / 2;
    const payees = topPayees(cur, comparison, 5, includeTrips, grouping),
      payMax = Math.max(1, ...payees.map((p) => Math.max(p.amount, p.previous ?? 0)));
    const methods = spendByMethod((cur.entries as Tx[]).filter((t) => includeTrips || !t.trip_id)),
      methodTotal = methods.reduce((s, m) => s + m.amount, 0) || 1;
    const dayRows = (cy: Cycle, k: number) =>
      rowsOf(flexEntries(cy, (t) => t.date === addDaysStr(cy.period.startStr, k - 1)));

    return (
      <>
        <section className={CARD}>
          <Head title="Spending pace" sub="Flexible spending added up day by day. Select a day for its entries.">
            <div className="flex flex-wrap gap-3">
              <Key color={SPENDING_PACE} label={cur.labelLong} />
              {hasComparison && <Key color="var(--ink-2)" label={comparisonName} />}
              <Key color="var(--muted)" label="Budget pace" dashed />
            </div>
          </Head>
          <div className="relative h-[240px]">
            <svg
              viewBox="0 0 600 240"
              preserveAspectRatio="none"
              aria-hidden
              className="absolute inset-0 h-full w-full"
            >
              <polyline
                points={`0,240 600,${Y(budget)}`}
                fill="none"
                stroke="var(--muted)"
                strokeWidth="1.5"
                strokeDasharray="5 5"
                vectorEffect="non-scaling-stroke"
              />
              {hasComparison && (
                <polyline
                  points={pts(prevCum, N)}
                  fill="none"
                  stroke="var(--ink-2)"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              )}
              <polygon
                points={`0,240 ${pts(curCum, N)} ${((DAY / N) * 600).toFixed(1)},240`}
                fill={SPENDING_PACE}
                fillOpacity={0.1}
              />
              <polyline
                points={pts(curCum, N)}
                fill="none"
                stroke={SPENDING_PACE}
                strokeWidth="3"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <div className="absolute inset-0 flex">
              {Array.from({ length: N }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={i + 1 > DAY}
                  onClick={() =>
                    open(shortDate(addDaysStr(cur.period.startStr, i)), "Flexible spending", dayRows(cur, i + 1))
                  }
                  aria-label={`Day ${i + 1}: ${inr(cur.daily[i])}`}
                  className="flex-1 cursor-pointer border-0 bg-transparent p-0 hover:bg-tile-2/40 disabled:cursor-default disabled:hover:bg-transparent"
                />
              ))}
            </div>
          </div>
          <div className="flex justify-between text-xs text-muted">
            <span>Day 1</span>
            <span>Day 10</span>
            <span>Day 20</span>
            <span>Day {N}</span>
          </div>
          <Stats
            items={[
              {
                label: grouping === "month" ? "Projected month-end" : "Projected by payday",
                value: proj === null ? "Learning" : inr(proj),
                note:
                  proj === null
                    ? "More spending history needed"
                    : budget <= 0
                      ? "Includes scheduled flexible bills"
                      : proj <= budget
                        ? `${inr(budget - proj)} under budget at this pace`
                        : `${inr(proj - budget)} over budget at this pace`,
                color:
                  proj === null || budget <= 0 ? "var(--muted)" : proj <= budget ? "var(--lime-text)" : "var(--warn)",
              },
              {
                label: hasComparison ? `${comparisonName} at day ${DAY}` : "Spending comparison",
                value: hasComparison ? inr(avgSame) : "—",
                note: hasComparison
                  ? `Full month ${inr(average(comparison, (cy) => cy.flex))}`
                  : "No earlier months yet",
                color: "var(--muted)",
              },
              {
                label: "No-spend days",
                value: `${noSpendIn(cur.period.startStr, DAY)} of ${DAY}`,
                note: hasComparison
                  ? `${comparisonName} had ${Number(average(comparison, (cy) => noSpendIn(cy.period.startStr, Math.min(DAY, cy.period.totalDays))).toFixed(1))} by day ${DAY}`
                  : "No earlier months yet",
                color: "var(--muted)",
              },
            ]}
          />
        </section>

        <div className="flex flex-wrap gap-3.5">
          <section className={`${CARD} flex-[3_1_440px]`}>
            <Head
              title="Spending calendar"
              sub={
                dayShare > 0
                  ? `The highest-spending day fills its tile. Colors follow your ${inr(dayShare)} daily budget pace.`
                  : "Tiles fill relative to the highest-spending day shown."
              }
            >
              {hasComparison && (
                <select
                  aria-label="Spending calendar month"
                  value={cal.key}
                  onChange={(event) => setCalendarCycle(event.target.value)}
                  className="min-h-9 cursor-pointer rounded-full border border-line-2 bg-tile px-3 text-xs font-semibold text-ink"
                >
                  {[...shown].reverse().map((cy) => (
                    <option key={cy.key} value={cy.key}>
                      {cy.labelLong} {cy.year}
                    </option>
                  ))}
                </select>
              )}
            </Head>
            <div key={cal.key} data-grow-group className="grid grid-cols-7 gap-1">
              {order.map((i) => (
                <span key={i} className="text-center text-xs text-muted">
                  {"MTWTFSS"[i]}
                </span>
              ))}
              {Array.from({ length: lead }, (_, i) => (
                <span key={`b${i}`} />
              ))}
              {cal.daily.map((v, i) => {
                const date = addDaysStr(cal.period.startStr, i);
                // Only finished days: today and later are never marked.
                const none = date < today && noSpend.has(date);
                const tier = spendingTier(v, { dailyBudget: dayShare, highest: maxD });
                const level = tier === null ? null : CALENDAR_SPENDING[tier];
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={date > today}
                    onClick={() => open(dayLabel(date, today), "Flexible spending", dayRows(cal, i + 1))}
                    aria-label={`${shortDate(date)}: ${none ? "no-spend day" : level ? `${inr(v)}, ${level.label.toLowerCase()}` : inr(v)}`}
                    data-no-spend={none || undefined}
                    className="relative isolate flex aspect-square min-h-9 cursor-pointer flex-col items-start justify-between overflow-hidden rounded-lg border p-1.5 text-left disabled:cursor-default disabled:opacity-40"
                    style={{
                      background: none ? "var(--lime-soft)" : "var(--track)",
                      borderColor: none ? "var(--lime)" : "var(--line)",
                    }}
                  >
                    {level && (
                      <span
                        aria-hidden
                        data-grow="liquid"
                        className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 origin-bottom border-t"
                        style={{
                          height: `${(v / maxD) * 100}%`,
                          background: spendShade(level),
                          borderColor: `color-mix(in srgb, ${level.color} 36%, transparent)`,
                        }}
                      >
                        <span data-water-surface className="absolute inset-x-0 top-0 h-2 overflow-hidden">
                          <span
                            className="block h-full w-[calc(100%+24px)] bg-[radial-gradient(ellipse_6px_3px_at_6px_0px,currentColor_95%,transparent)] bg-[length:12px_8px]"
                            style={{ color: `color-mix(in srgb, ${level.color} 36%, transparent)` }}
                          />
                        </span>
                      </span>
                    )}
                    {level && (
                      <span
                        aria-hidden
                        data-water-inlet
                        className="pointer-events-none absolute bottom-1 left-1/2 -z-10 size-1 -translate-x-1/2 rounded-full bg-current opacity-0 shadow-[-4px_2px_0_currentColor,4px_-2px_0_currentColor]"
                        style={{ color: level.color }}
                      />
                    )}
                    <span className="text-[10px]" style={{ color: none ? "var(--lime-text)" : "var(--muted)" }}>
                      {+date.slice(8)}
                    </span>
                    {none ? (
                      <span aria-hidden className="text-[10px] leading-none text-lime-text">
                        ●
                      </span>
                    ) : (
                      v > 0 && <span className="tabular text-[10px] font-semibold text-ink">{inrShort(v)}</span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {CALENDAR_SPENDING.map((level) => (
                <Key key={level.label} color={spendShade(level)} label={level.label} />
              ))}
              <span className="flex items-center gap-1.5 text-xs text-muted">
                <span className="h-3 w-[18px] rounded-[4px] border border-lime bg-lime-soft" />
                No-spend day
              </span>
            </div>
            {calNs.count > 0 && (
              <p data-testid="no-spend-line" className="m-0 text-[13px] text-ink-2">
                {calNs.count} no-spend {calNs.count === 1 ? "day" : "days"} · best streak {calNs.best}
                {cal.partial && calNs.current > 0 && ` · on a ${calNs.current}-day streak`}
              </p>
            )}
          </section>
          <section className={`${CARD} flex-[2_1_300px]`}>
            <Head title="By weekday" sub={`Average flexible spend, ${shown[0].label}–${cur.label}`} />
            {order.map((i) => {
              const tier = spendingTier(wk[i], { highest: wkMax });
              const level = tier === null ? null : CALENDAR_SPENDING[tier];
              return (
                <div key={i} className="flex items-center gap-3" title={level?.label}>
                  <span className="w-9 text-[13px] text-muted">{WEEKDAYS[i]}</span>
                  <div aria-hidden className="h-2.5 flex-1 overflow-hidden rounded-full bg-track">
                    <div
                      data-grow
                      className="h-full rounded-full"
                      style={{
                        width: `${(wk[i] / wkMax) * 100}%`,
                        background: level ? spendShade(level, i >= 5) : undefined,
                      }}
                    />
                  </div>
                  <span className="tabular w-16 text-right text-[13px] font-semibold">{inr(wk[i])}</span>
                  {level && <span className="sr-only">{level.label}</span>}
                </div>
              );
            })}
            <span className={SUB}>Colors compare the weekday averages shown here.</span>
            {weekday > 0 && (
              <span className={SUB}>
                A weekend day costs {Math.round(Math.abs(weekend / weekday - 1) * 100)}%{" "}
                {weekend >= weekday ? "more" : "less"} than a weekday on average.
              </span>
            )}
          </section>
        </div>

        <section className={CARD}>
          <Head
            title="Top payees"
            sub={`${cur.labelLong} so far${hasComparison ? ` compared with ${comparisonName} by day ${DAY}` : ""}`}
          >
            {hasComparison && (
              <div className="flex flex-wrap gap-3">
                <Key color={CHANGE_COLOR.below} label="Lower" />
                <Key color={CHANGE_COLOR.near} label="Within 5%" />
                <Key color={CHANGE_COLOR.above} label="Higher" />
                <Key color="var(--ink-2)" label={comparisonName} />
              </div>
            )}
          </Head>
          {payees.map((p) => {
            const diff = p.previous === null ? null : p.amount - p.previous;
            const change =
              diff === null ? null : Math.abs(diff) <= (p.previous ?? 0) * 0.05 ? "near" : diff < 0 ? "below" : "above";
            return (
              <button
                key={p.name}
                type="button"
                onClick={() =>
                  open(p.name, `${p.count} ${p.count === 1 ? "entry" : "entries"} this month`, rowsOf(p.entries))
                }
                aria-label={`${p.name}: ${inr(p.amount)}`}
                aria-description={
                  p.previous === null ? "No comparison yet" : `Average through day ${DAY}: ${inr(p.previous)}`
                }
                className={`grid grid-cols-[minmax(0,1fr)_auto] min-[640px]:grid-cols-[minmax(120px,0.8fr)_minmax(100px,2fr)_minmax(9rem,auto)] ${ROW_BUTTON_STYLE}`}
              >
                <span className="flex min-w-0 flex-col">
                  <span className="font-semibold wrap-anywhere">{p.name}</span>
                  <span className="text-xs text-muted">
                    {p.count} {p.count === 1 ? "entry" : "entries"}
                  </span>
                </span>
                <span
                  aria-hidden
                  className="col-span-2 row-start-2 flex flex-col gap-1.5 min-[640px]:col-span-1 min-[640px]:col-start-2 min-[640px]:row-start-1"
                >
                  <span className="relative h-2.5 rounded-full bg-track">
                    <span
                      data-grow
                      className="absolute inset-y-0 left-0 rounded-full"
                      style={{
                        width: `${(p.amount / payMax) * 100}%`,
                        background: change ? CHANGE_COLOR[change] : "var(--report-spending)",
                      }}
                    />
                  </span>
                  {p.previous !== null && (
                    <span className="relative h-2.5 rounded-full bg-track">
                      <span
                        data-grow
                        data-payee-average
                        className="absolute inset-y-0 left-0 rounded-full bg-ink-2"
                        style={{ width: `${((p.previous / payMax) * 100).toFixed(2)}%` }}
                      />
                    </span>
                  )}
                </span>
                <span className="tabular col-start-2 row-start-1 flex flex-col items-end gap-0.5 text-right min-[640px]:col-start-3">
                  <strong className="font-semibold">{inr(p.amount)}</strong>
                  <span className="text-xs text-muted">
                    {p.previous === null ? "No comparison yet" : `Average ${inr(p.previous)}`}
                  </span>
                  {diff !== null && (
                    <span className="text-xs text-muted">
                      {change === "near" ? "About the same" : `${inr(Math.abs(diff))} ${diff > 0 ? "more" : "less"}`}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
          {!payees.length && (
            <p className="m-0 font-serif text-xl text-ink-2 italic">No flexible spending logged this cycle yet.</p>
          )}
        </section>

        <section id="pm-card" className={CARD}>
          <Head
            title="Spend by payment method"
            sub={`${cur.partial ? `${cur.labelLong} so far` : cur.labelLong} · every expense, bills included · ${inr(methodTotal)}`}
          />
          {methods.length > 0 ? (
            <>
              <div
                role="img"
                aria-label={methods.map((m) => `${m.label} ${Math.round((m.amount / methodTotal) * 100)}%`).join(", ")}
                className="flex h-3.5 gap-[3px]"
              >
                {methods.map((m) => (
                  <span
                    key={m.label}
                    data-grow
                    className="rounded-md"
                    style={{
                      width: `${((m.amount / methodTotal) * 100).toFixed(2)}%`,
                      background: paymentChartColor(m.key),
                    }}
                  />
                ))}
              </div>
              <div className="flex flex-col">
                {methods.map((m) => {
                  const pct = Math.round((m.amount / methodTotal) * 100);
                  return (
                    <button
                      key={m.label}
                      type="button"
                      onClick={() => open(m.label, `${cur.labelLong} · ${inr(m.amount)}`, rowsOf(m.entries))}
                      aria-label={`${m.label}: ${inr(m.amount)}, ${pct}%`}
                      className="-mx-2 flex cursor-pointer items-center gap-3 rounded-[10px] border-0 border-b border-line bg-transparent px-2 py-3 text-left transition-colors duration-150 hover:bg-tile-2"
                    >
                      <span
                        aria-hidden
                        className="h-2.5 w-2.5 flex-none rounded-full"
                        style={{ background: paymentChartColor(m.key) }}
                      />
                      <span className="flex min-w-0 flex-auto flex-col">
                        <span className="font-semibold">{m.label}</span>
                        <span className="text-xs text-muted">
                          {m.count} {m.count === 1 ? "entry" : "entries"}
                        </span>
                      </span>
                      <span className="tabular font-serif text-2xl leading-none whitespace-nowrap">
                        {inr(m.amount)}
                      </span>
                      <span className="tabular w-12 flex-none text-right text-[13px] font-semibold text-ink-2">
                        {pct}%
                      </span>
                    </button>
                  );
                })}
              </div>
              <span className="flex items-center gap-2 text-xs text-muted">
                <Info size={13} aria-hidden className="flex-none" />
                Tracking only. Payment method never changes safe to spend or any total.
              </span>
            </>
          ) : (
            <>
              <div aria-hidden className="flex h-3.5 gap-[3px]">
                {[46, 24, 18, 12].map((w) => (
                  <span key={w} className="rounded-md bg-track" style={{ width: `${w}%` }} />
                ))}
              </div>
              <p className="m-0 mt-1.5 font-serif text-xl text-pretty text-ink-2 italic">No expenses yet.</p>
              <span className="text-sm text-pretty text-ink-2">
                Your expenses will appear here grouped by payment method.
              </span>
            </>
          )}
        </section>
        <CardsReport cards={cards} entries={transactions} today={today} />
      </>
    );
  };

  // ------------------------------------------------------------------ Categories
  const categoriesTab = () => {
    const cols = comparison;
    const historyLabel = `Last ${monthCount(cols.length)} and ${cur.labelLong} so far`;
    const sameDayCategories = cols.map((cy) => {
      const totals = new Map<string, number>();
      for (const entry of flexEntries(cy, (t) => throughDay(cy, t))) {
        const id = entry.category_id ?? "none";
        totals.set(id, (totals.get(id) ?? 0) + Number(entry.amount));
      }
      return totals;
    });
    const limited = flex.filter(
      (c) => Number(c.monthly_limit) > 0 || cols.some((cy) => limIn(c, cy.period.startStr) > 0),
    );
    return (
      <>
        <section className={CARD}>
          <Head
            title={`${cur.labelLong} against ${comparisonName}`}
            sub={`Spending through day ${DAY}. Select a category for its history.`}
          />
          {curCats
            .filter((c) => c.type === "flexible")
            .map((c) => {
              const v = cur.byCat.get(c.id) ?? 0,
                avg = average(sameDayCategories, (totals) => totals.get(c.id) ?? 0);
              const lim = Number(c.monthly_limit),
                series = shown.map((cy) => cy.byCat.get(c.id) ?? 0);
              const top = Math.max(1, lim, v, avg, ...series) * 1.1;
              const sy = (s: number) => 30 - (s / top) * 28;
              const spark = series
                .map((s, i) => `${series.length > 1 ? (i / (series.length - 1)) * 96 : 48},${sy(s)}`)
                .join(" ");
              const diff = v - avg;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() =>
                    open(
                      c.name,
                      historyLabel,
                      shown.map((cy) => {
                        const cLim = limIn(c, cy.period.startStr);
                        return {
                          a: `${cy.labelLong} ${cy.year}`,
                          b: cLim ? `limit ${inr(cLim)}` : "no limit",
                          amt: cy.byCat.get(c.id) ?? 0,
                        };
                      }),
                    )
                  }
                  className={ROW_BTN}
                >
                  <span className="flex min-w-[140px] flex-col">
                    <span className="font-semibold">{c.name}</span>
                    <span className="text-xs text-muted">{lim ? `limit ${inr(lim)}` : "no limit"}</span>
                  </span>
                  <span
                    role="img"
                    aria-label={`${c.name}, ${historyLabel.toLowerCase()}: ${series.map((s) => inr(s)).join(", ")}`}
                    className="h-[30px] w-24"
                  >
                    <svg
                      viewBox="0 0 96 30"
                      preserveAspectRatio="none"
                      aria-hidden
                      className="h-full w-full overflow-visible"
                    >
                      {lim > 0 && (
                        <line
                          x1="0"
                          x2="96"
                          y1={sy(lim)}
                          y2={sy(lim)}
                          stroke="var(--muted)"
                          strokeDasharray="3 3"
                          vectorEffect="non-scaling-stroke"
                        />
                      )}
                      <polyline
                        points={spark}
                        fill="none"
                        stroke={categoryColor(c.id)}
                        strokeWidth="1.5"
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>
                  </span>
                  <span data-grow-group className="relative h-2.5 min-w-[100px] flex-1 rounded-full bg-track">
                    <span
                      data-grow
                      className="absolute inset-y-0 left-0 rounded-full"
                      style={{
                        width: `${Math.min(100, (v / top) * 100)}%`,
                        background: categoryColor(c.id),
                      }}
                    />
                    <span
                      data-grow-marker
                      data-category-id={c.id}
                      data-grow-marker-start={markerStarts.get(c.id)}
                      title={`${comparisonName} by day ${DAY}`}
                      className="absolute -top-1 -bottom-1 w-0.5 bg-ink"
                      style={{ left: `${Math.min(100, (avg / top) * 100)}%` }}
                    />
                  </span>
                  <span className="tabular w-20 text-right font-semibold">{inr(v)}</span>
                  <span
                    className="w-[130px] text-right text-xs"
                    style={{
                      color: Math.abs(diff) < 100 ? "var(--muted)" : diff > 0 ? "var(--warn)" : "var(--lime-text)",
                    }}
                  >
                    {Math.abs(diff) < 100
                      ? "Same as usual"
                      : diff > 0
                        ? `${inr(diff)} above average`
                        : `${inr(-diff)} below average`}
                  </span>
                </button>
              );
            })}
        </section>

        <section className={`${CARD} overflow-x-auto`}>
          <Head
            title="Category by month"
            sub="Shaded by how much of the limit was used. Select a cell for its detail."
          />
          <div
            className="grid gap-1"
            style={{ gridTemplateColumns: `minmax(110px,1.4fr) repeat(${cols.length}, minmax(44px,1fr))` }}
          >
            <span />
            {cols.map((cy) => (
              <span key={cy.key} className="text-center font-serif text-sm text-muted italic">
                {cy.label}
              </span>
            ))}
            {flex.flatMap((c) => [
              <span key={c.id} className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium">
                <span
                  aria-hidden
                  className="size-2 flex-none rounded-full"
                  style={{ background: categoryColor(c.id) }}
                />
                <span className="truncate">{c.name}</span>
              </span>,
              ...cols.map((cy) => {
                const lim = limIn(c, cy.period.startStr),
                  v = cy.byCat.get(c.id) ?? 0,
                  r = lim ? v / lim : 0;
                return (
                  <button
                    key={c.id + cy.key}
                    type="button"
                    onClick={() =>
                      open(
                        `${c.name} · ${cy.labelLong}`,
                        lim ? `${Math.round(r * 100)}% of ${inr(lim)}` : "No limit",
                        rowsOf(flexEntries(cy, (t) => t.category_id === c.id)),
                      )
                    }
                    aria-label={`${c.name}, ${cy.labelLong}: ${inr(v)}`}
                    className="tabular h-9 cursor-pointer rounded-md border-0 text-[11px] font-semibold text-ink"
                    style={{
                      background: !v
                        ? "var(--track)"
                        : `color-mix(in srgb, ${categoryColor(c.id)} ${lim ? Math.round(12 + Math.min(1.2, r) * 24) : 20}%, var(--tile))`,
                      boxShadow: r > 1 ? "inset 0 0 0 1px var(--danger)" : undefined,
                    }}
                  >
                    {v ? <CountUp text={lim ? `${Math.round(r * 100)}%` : inr(v)} /> : null}
                  </button>
                );
              }),
            ])}
          </div>
        </section>

        <section className={CARD}>
          <Head title="Budget hit rate" sub={`How often each limit held over the last ${monthCount(cols.length)}.`} />
          {limited.map((c) => {
            const curLim = limIn(c, cur.period.startStr),
              checked = cols.filter((cy) => limIn(c, cy.period.startStr) > 0),
              held = checked.filter((cy) => (cy.byCat.get(c.id) ?? 0) <= limIn(c, cy.period.startStr));
            return (
              <button
                key={c.id}
                type="button"
                onClick={() =>
                  open(
                    c.name,
                    curLim ? `Limit ${inr(curLim)}` : "One-cycle limit",
                    cols.map((cy) => {
                      const cLim = limIn(c, cy.period.startStr);
                      return {
                        a: `${cy.labelLong} ${cy.year}`,
                        b: cLim ? ((cy.byCat.get(c.id) ?? 0) <= cLim ? "held" : "over") : "no limit",
                        amt: cy.byCat.get(c.id) ?? 0,
                      };
                    }),
                  )
                }
                className={ROW_BTN}
              >
                <span className="tabular w-14 font-serif text-[28px] leading-none">
                  <CountUp text={`${checked.length ? Math.round((held.length / checked.length) * 100) : 0}%`} />
                </span>
                <span className="flex min-w-[140px] flex-1 flex-col">
                  <span className="font-semibold">{c.name}</span>
                  <span className="text-xs text-muted">
                    held {held.length} of {checked.length} months ·{" "}
                    {curLim ? `limit ${inr(curLim)}` : "one-cycle limit"}
                  </span>
                </span>
                <span className="flex gap-1">
                  {cols.map((cy) => {
                    const cLim = limIn(c, cy.period.startStr);
                    const over = cLim > 0 && (cy.byCat.get(c.id) ?? 0) > cLim;
                    return (
                      <span
                        key={cy.key}
                        title={`${cy.labelLong} · ${!cLim ? "No limit" : over ? "Over limit" : "Within limit"}`}
                        className="h-2.5 w-2.5 rounded-full"
                        style={{
                          background: cLim ? categoryColor(c.id) : "var(--track)",
                          outline: over ? "1px solid var(--danger)" : undefined,
                        }}
                      />
                    );
                  })}
                </span>
              </button>
            );
          })}
          {!limited.length && (
            <p className="m-0 font-serif text-xl text-ink-2 italic">No limits set yet. Add one in Budgets → Manage.</p>
          )}
        </section>
      </>
    );
  };

  // ------------------------------------------------------------------ Plan ahead
  const plan = () => {
    const next = cycleFor(new Date(`${addDaysStr(cur.period.endStr, 1)}T12:00:00`), reportSchedule(schedule, grouping));
    const nextName = new Date(`${next.startStr}T12:00:00`).toLocaleDateString("en-GB", { month: "long" });
    const nextCats = catsFor(next.startStr);
    const nextFlex = nextCats.filter((c) => c.type === "flexible"),
      nextFixed = nextCats.filter((c) => c.type === "fixed");
    const history = planAheadHistory({
      transactions: paceEntries,
      settings: paceSettings,
      categories,
      recurringItems,
      today,
      next,
      range,
      since: comparison[0]?.period.startStr,
    });
    const f = forecastNext({
      settings: planFor(settings, next.startStr),
      fixed: nextFixed,
      recurringItems,
      flex: nextFlex,
      fullCycles: done,
      lastIncome: recentSalary(
        transactions,
        done.map(({ period }) => period),
      ),
      next,
      today,
      cards,
      transactions,
      debts,
      payments: debtPayments,
      typicalSpending: history.typical,
    });
    const hidden = hiddenKeys(dismissals, settings, today);
    const sugg = suggestPlanLimits(nextFlex, history, hidden, f.left).filter((s) => !applied[s.categoryId]);
    const suggestionCards = [...sugg, ...Object.values(applied).map((decision) => decision.suggestion)].sort(
      (a, b) => b.score - a.score,
    );
    const monthlyGain = (s: Suggestion) => (s.tag === "Lower" || s.tag === "Cut" ? Math.max(0, s.average - s.to) : 0);
    const goalOutcome = (monthly: number) => {
      if (!monthly || !goals.length) return undefined;
      const result = whatIf(
        {
          settings,
          entries: transactions,
          today,
          period: cur.period,
          safe: f.left,
          fixed: f.fixedTotal + f.subsTotal + f.debtTotal,
          goals,
          investmentsFor: (cycle) =>
            dueBetween(investments, cycle.startStr, cycle.endStr).reduce((sum, entry) => sum + entry.amount, 0),
        },
        { saveFirst: { amount: saveFirstAmount(planFor(settings, next.startStr)) + monthly } },
      );
      return result.goals.reduce<(typeof result.goals)[number] | undefined>(
        (best, goal) => ((goal.monthsSooner ?? 0) > (best?.monthsSooner ?? 0) ? goal : best),
        undefined,
      );
    };
    const combined = sugg.reduce((total, s) => total + monthlyGain(s), 0);
    const combinedGoal = goalOutcome(combined);
    const deferred = dismissals.filter(
      (d) =>
        (d.kind === "limit" || d.kind === "cut") &&
        hidden.has(`${d.kind}:${d.ref}`) &&
        byId.has(d.ref) &&
        !sugg.some((s) => s.categoryId === d.ref && s.kind === d.kind),
    );
    const hasPay = f.income > 0;
    const fits = hasPay && f.left >= 0 && (f.gap === null || f.gap >= 0);
    // SIP and RD instalments (and lump sums starting then) come out of savings, not safe to spend.
    const invDue = dueBetween(investments, next.startStr, next.endStr);
    const invTotal = invDue.reduce((s, x) => s + x.amount, 0);
    const rows = [
      {
        label: "Take-home pay",
        sub: planFor(settings, next.startStr).take_home_pay
          ? "From your setup"
          : f.income
            ? "From recent recorded salaries"
            : "No salary estimate yet",
        amount: f.income,
        color: "var(--income)",
        go: () => setTab("overview"),
      },
      {
        label: "Savings",
        sub: `${target}% set aside first`,
        amount: -f.savings,
        color: "var(--savings)",
        go: () => setTab("overview"),
      },
      {
        label: "Investments",
        sub: !invTotal
          ? "Nothing due · SIPs and RDs come from savings"
          : invTotal > f.savings
            ? `${inr(invTotal - f.savings)} more than you set aside`
            : "Paid from your savings",
        amount: invTotal,
        part: true,
        color: "var(--investment-chart)",
        go: () =>
          invDue.length
            ? open(
                `Investments · ${nextName}`,
                "Paid from your savings",
                invDue.map(({ inv, amount }) => ({ a: inv.name, b: kindOf(inv.kind).label, amt: amount })),
              )
            : onInvestments?.(),
      },
      {
        label: "Fixed bills",
        sub: "Rent, insurance and utilities",
        amount: -f.fixedTotal,
        color: "var(--bills)",
        go: () =>
          open(
            `Fixed bills · ${nextName}`,
            "From your categories",
            f.fixedBills
              .filter((c) => c.amount > 0)
              .map((c) => ({
                a: c.name,
                b: c.due_day ? `due day ${c.due_day}` : "no due day",
                amt: c.amount,
              })),
          ),
      },
      {
        label: "Subscriptions & other recurring",
        sub: "From your recurring list",
        amount: -f.subsTotal,
        color: "var(--bills)",
        go: () =>
          open(
            `Recurring · ${nextName}`,
            "From your recurring list",
            f.subs.map((r) => ({
              a: r.name,
              b: r.day_of_month ? `day ${r.day_of_month}` : "no fixed day",
              amt: Number(r.amount),
            })),
          ),
      },
      {
        label: "Debt",
        sub: "Unpaid credit cards and scheduled loan payments",
        amount: -f.debtTotal,
        color: "var(--debt)",
        go: () =>
          open(
            `Debt · ${nextName}`,
            "Card balances carry over if unpaid",
            f.debtRows.map((r) => ({
              a: r.name,
              b: r.note,
              amt: r.amount,
            })),
          ),
      },
      {
        label: "Left for flexible spending",
        sub: "Groceries, dining, fuel and the rest",
        amount: f.left,
        color: "var(--available)",
        go: () => setTab("categories"),
      },
    ];
    const saveSuggestion = async (write: () => PromiseLike<{ error: unknown }>, done: () => void | Promise<void>) => {
      if (savingSuggestion) return;
      setSavingSuggestion(true);
      try {
        const { error } = await write();
        if (error) toast("Couldn’t save. Check your connection and try again.", { error: true });
        else await done();
      } finally {
        setSavingSuggestion(false);
      }
    };
    const setLimit = async (s: Suggestion, oneCycle: boolean) => {
      const category = byId.get(s.categoryId);
      if (!category) return;
      const db = createClient();
      const key = { user_id: userId, category_id: s.categoryId, cycle_start: next.startStr };
      const prior = cycleLimits.find(
        (row) => row.category_id === key.category_id && row.cycle_start === key.cycle_start,
      );
      const setOverride = (monthly_limit: number) =>
        db.from("category_cycle_limits").upsert({ ...key, monthly_limit }, { onConflict: "category_id,cycle_start" });
      const setBase = (patch: Partial<Category>) => db.from("categories").update(patch).eq("id", s.categoryId);
      const undo = oneCycle
        ? () => (prior ? setOverride(prior.monthly_limit) : db.from("category_cycle_limits").delete().match(key))
        : () =>
            setBase({
              monthly_limit: category.monthly_limit,
              original_amount: category.original_amount ?? null,
              original_currency: category.original_currency ?? null,
              fx_rate: category.fx_rate ?? null,
              fx_date: category.fx_date ?? null,
            });
      await saveSuggestion(
        () =>
          oneCycle
            ? setOverride(s.to)
            : setBase({
                monthly_limit: s.to,
                original_amount: null,
                original_currency: null,
                fx_rate: null,
                fx_date: null,
              }),
        async () => {
          const message = `${s.name} limit set to ${inr(s.to)} ${oneCycle ? `for ${nextName} only` : "from now on"}.`;
          setApplied((values) => ({ ...values, [s.categoryId]: { suggestion: s, message, undo } }));
          setApplyFor(null);
          await onChanged();
        },
      );
    };

    return (
      <>
        <section className={CARD}>
          <Head title={`${nextName} forecast`} sub="Built from your savings target, bills, debt and planned limits.">
            {hasPay && (f.gap !== null || f.left < 0) && (
              <span
                className="rounded-full px-2.5 py-[3px] text-xs font-semibold"
                style={{
                  background: fits ? "var(--lime-soft)" : "var(--warn-soft)",
                  color: fits ? "var(--lime-text)" : "var(--warn)",
                }}
              >
                {fits ? "Fits your habits" : "Tight month"}
              </span>
            )}
          </Head>
          <div className="flex flex-wrap items-end gap-x-10 gap-y-3">
            <div className="flex flex-col gap-1">
              <span className="eyebrow">Projected safe to spend</span>
              <span className="tabular font-serif text-[clamp(48px,8vw,72px)] leading-[.9]">
                {hasPay ? <CountUp text={inr(f.left)} /> : "—"}
              </span>
              {hasPay && (
                <span className="font-serif text-lg text-ink-2">
                  About <em className="text-ink">{inr(Math.max(0, f.left) / next.totalDays)} a day</em> across{" "}
                  {next.totalDays} days.
                </span>
              )}
            </div>
            <div className="flex flex-col gap-1 text-sm text-ink-2">
              <div className="flex justify-between gap-6">
                <span>Your flexible limits</span>
                <strong className="tabular text-ink">{inr(f.plan)}</strong>
              </div>
              <div className="flex justify-between gap-6">
                <span>Usual everyday spending</span>
                <strong className="tabular text-ink">{f.typical === null ? "Learning" : inr(f.typical)}</strong>
              </div>
            </div>
          </div>
          <span className="text-sm font-semibold" style={{ color: fits ? "var(--lime-text)" : "var(--warn)" }}>
            {!hasPay
              ? "Set up your take-home pay or record a salary to estimate what will be left."
              : f.left < 0
                ? `Planned commitments exceed ${nextName}’s forecast income by ${inr(-f.left)}.`
                : f.gap === null
                  ? "A spending comparison needs three completed cycles with regular entries."
                  : f.gap >= 0
                    ? `Your usual spending fits with ${inr(f.gap)} to spare.`
                    : `Everyday spending would need to come down by ${inr(-f.gap)} to fit ${nextName}’s forecast.`}
          </span>
          <PlanBreakdown rows={rows} income={f.income} animateWaterfall />
        </section>

        <section
          id="sugg"
          className={`${CARD} scroll-mt-[calc(var(--reports-header-height,0px)+var(--reports-controls-height,0px)+16px)]`}
        >
          <Head
            title="Suggestions"
            sub="Uses completed cycles with regular entries, adjusted for next cycle’s length. One-off big buys are left out."
          >
            {combined > 0 && (
              <span className="rounded-full bg-tile-2 px-3 py-1 text-xs font-semibold">
                {combinedGoal
                  ? `${combinedGoal.name} could be ${combinedGoal.monthsSooner} months sooner`
                  : `Could free ${inr(combined * 12)} a year`}
              </span>
            )}
          </Head>
          <ol className="m-0 flex list-none flex-col gap-3 p-0">
            {suggestionCards.map((s, index) => {
              const decision = applied[s.categoryId];
              const max = Math.max(1, s.from, ...s.values);
              const monthly = monthlyGain(s);
              const goal = goalOutcome(monthly);
              return (
                <li
                  key={s.categoryId}
                  className={`flex flex-col gap-2 rounded-[14px] border p-4 transition-[border-color] duration-[250ms] motion-reduce:transition-none ${decision ? "border-lime" : "border-line"}`}
                  data-testid="suggestion"
                  data-name={s.name}
                >
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span
                      className={`inline-grid size-[30px] place-items-center rounded-full border text-xs font-bold ${index === 0 ? "border-lime bg-lime text-lime-ink" : "border-line"}`}
                    >
                      {index + 1}
                    </span>
                    <span className="font-semibold">{s.name}</span>
                    <span
                      className={`rounded-full border border-line-2 px-2 py-px text-[11px] font-semibold ${monthly ? "bg-lime-soft text-lime-text" : "text-ink-2"}`}
                    >
                      {s.tag}
                    </span>
                    <span className="tabular ml-auto font-serif text-2xl">
                      {s.from ? (
                        <del className="text-muted">{inr(s.from)}</del>
                      ) : (
                        <span className="text-muted">No limit</span>
                      )}{" "}
                      → {inr(s.to)}
                    </span>
                  </div>
                  <p className="m-0 text-sm text-pretty text-ink-2">
                    {s.from
                      ? `Over ${inr(s.from)} in ${s.overCount} of ${s.cycles} comparable cycles.`
                      : `No limit yet. Estimated spending is ${inr(s.average)} next cycle.`}{" "}
                    {s.rise && s.kind === "cut"
                      ? `Spending rose from ${inr(s.rise[0])} to ${inr(s.rise[1])} over three cycles.`
                      : `The new limit fits ${s.holds} of ${s.cycles} comparable cycles.`}
                  </p>
                  <div aria-hidden className="relative flex h-[34px] w-[132px] items-end gap-1">
                    {s.values.map((value, i) => (
                      <span
                        key={i}
                        className="min-h-px flex-1 rounded-t-sm"
                        style={{
                          height: `${(100 * value) / max}%`,
                          background: categoryColor(s.categoryId),
                          opacity: s.from && value > s.from ? 1 : 0.55,
                        }}
                      />
                    ))}
                    {s.from > 0 && (
                      <span
                        className="absolute inset-x-0 border-t border-dashed border-muted"
                        style={{ bottom: `${(100 * s.from) / max}%` }}
                      />
                    )}
                  </div>
                  <p className="m-0 rounded-xl bg-tile-2 p-3 text-sm">
                    <strong>What it buys</strong>{" "}
                    {s.tag === "Raise"
                      ? "More room in this category and less to budget elsewhere."
                      : s.tag === "Set a limit"
                        ? "A spending target so you can see when this category is running ahead."
                        : monthly === 0
                          ? "A tighter budget that reflects what you already tend to spend."
                          : goal
                            ? `${goal.name} could be ${goal.monthsSooner} months sooner if you put ${inr(monthly)} more aside each month.`
                            : `${inr(monthly * 12)} a year more toward your goals if spending comes down to the new limit.`}
                  </p>
                  {decision ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <span role="status" className="text-sm font-semibold">
                        {decision.message}
                      </span>
                      <button
                        type="button"
                        className={SUGGESTION_ACTION}
                        disabled={savingSuggestion}
                        onClick={() =>
                          void saveSuggestion(decision.undo, async () => {
                            setApplied(({ [s.categoryId]: _, ...rest }) => rest);
                            await onChanged();
                          })
                        }
                      >
                        Undo
                      </button>
                    </div>
                  ) : applyFor === s.categoryId ? (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={SUGGESTION_ACTION}
                        disabled={savingSuggestion}
                        onClick={() => void setLimit(s, true)}
                      >
                        {nextName} only
                      </button>
                      <button
                        type="button"
                        className={SUGGESTION_ACTION}
                        disabled={savingSuggestion}
                        onClick={() => void setLimit(s, false)}
                      >
                        Every month from now
                      </button>
                      <button
                        type="button"
                        className={SUGGESTION_ACTION}
                        disabled={savingSuggestion}
                        onClick={() => setApplyFor(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={SUGGESTION_PRIMARY} onClick={() => setApplyFor(s.categoryId)}>
                        Apply
                      </button>
                      <button
                        type="button"
                        className={SUGGESTION_ACTION}
                        disabled={savingSuggestion}
                        onClick={() => {
                          const row = {
                            user_id: userId,
                            kind: s.kind,
                            ref: s.categoryId,
                            dismissed_on: today,
                            score: s.score,
                          };
                          void saveSuggestion(
                            () =>
                              createClient()
                                .from("forecast_dismissals")
                                .upsert(row, { onConflict: "user_id,kind,ref" }),
                            () =>
                              setDismissals((rows) => [
                                ...rows.filter((d) => d.kind !== row.kind || d.ref !== row.ref),
                                row,
                              ]),
                          );
                        }}
                      >
                        Not now
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          {!sugg.length && !Object.keys(applied).length && (
            <p className="m-0 font-serif text-xl text-ink-2 italic">
              {history.typical === null
                ? "Suggestions start after three completed cycles with regular entries."
                : "No limit changes stand out from the cycles we can compare."}
            </p>
          )}
          {deferred.length > 0 && (
            <div>
              <button
                type="button"
                className={SUGGESTION_ACTION}
                aria-controls="deferred-suggestions"
                aria-expanded={showDismissed}
                onClick={() => setShowDismissed(!showDismissed)}
              >
                Not now · {deferred.length}
              </button>
              <ul id="deferred-suggestions" hidden={!showDismissed}>
                {deferred.map((d) => (
                  <li key={`${d.kind}:${d.ref}`} className="my-2 flex flex-wrap items-center gap-3">
                    <span>{byId.get(d.ref)?.name}</span>
                    <button
                      type="button"
                      className={SUGGESTION_ACTION}
                      disabled={savingSuggestion}
                      onClick={() =>
                        void saveSuggestion(
                          () =>
                            createClient()
                              .from("forecast_dismissals")
                              .delete()
                              .match({ user_id: userId, kind: d.kind, ref: d.ref }),
                          () => setDismissals((rows) => rows.filter((row) => row.kind !== d.kind || row.ref !== d.ref)),
                        )
                      }
                    >
                      Bring it back
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </>
    );
  };

  return (
    <div className="flex flex-col gap-3.5" data-chart>
      <div className="flex flex-col gap-1.5">
        <span className="eyebrow">
          Reports · day {DAY} of {N}
        </span>
        <h1 className="m-0 font-serif text-[clamp(40px,6vw,56px)] leading-none font-normal">
          Reports &amp; <em>analysis</em>
        </h1>
      </div>
      <div
        ref={controlsRef}
        className="sticky top-[var(--reports-header-height,0px)] z-40 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line bg-bg py-2"
      >
        <nav role="tablist" aria-label="Report sections" className="flex flex-wrap gap-1.5" onKeyDown={onTabKey}>
          {TABS.map(([k, label], i) => (
            <button
              key={k}
              id={`rtab-${k}`}
              type="button"
              role="tab"
              aria-selected={tab === k}
              aria-controls="rp-panel"
              tabIndex={tab === k ? 0 : -1}
              onClick={() => setTab(k)}
              className="flex h-10 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors"
              style={{
                background: tab === k ? "var(--ink)" : "transparent",
                color: tab === k ? "var(--bg)" : "var(--ink-2)",
                borderColor: tab === k ? "var(--ink)" : "var(--line)",
              }}
            >
              <span className="font-serif italic opacity-70">{ROMAN[i]}</span>
              {label}
            </button>
          ))}
        </nav>
        <div className="flex flex-wrap items-center gap-2">
          {hasTrips && (
            <button
              type="button"
              role="switch"
              aria-checked={includeTrips}
              onClick={() => {
                rememberCategoryMarkers();
                setIncludeTrips(!includeTrips);
              }}
              title="Trips always count in each cycle’s totals. This adds them to averages, categories and limits too."
              className="flex h-[38px] cursor-pointer items-center gap-2 rounded-full border border-line bg-transparent pr-3.5 pl-[5px] text-[13px] font-semibold text-ink-2 hover:text-ink"
            >
              <span
                aria-hidden
                className="relative h-[26px] w-11 flex-none rounded-full transition-[background] duration-[250ms] motion-reduce:transition-none"
                style={{ background: includeTrips ? "var(--lime)" : "var(--line-2)" }}
              >
                <span
                  className="absolute top-[3px] left-[3px] h-5 w-5 rounded-full bg-bg transition-transform duration-[250ms] ease-spring motion-reduce:transition-none"
                  style={{ transform: `translateX(${includeTrips ? 18 : 0}px)` }}
                />
              </span>
              Include trips
            </button>
          )}
          <div role="group" aria-label="Range" className="flex gap-0.5 rounded-full border border-line p-[3px]">
            {([...ranges, "all"] as const).map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={selected === r}
                onClick={() => {
                  if (selected !== r) rememberCategoryMarkers();
                  setRange(r);
                }}
                className="h-[30px] cursor-pointer rounded-full border-0 px-2.5 text-[13px] font-semibold whitespace-nowrap transition-colors duration-200 ease-soft sm:px-3.5"
                style={{
                  background: selected === r ? "var(--tile-2)" : "transparent",
                  color: selected === r ? "var(--ink)" : "var(--muted)",
                }}
              >
                {r === "all" ? "All time" : `${r}M`}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p role="status" className="m-0 text-[13px] text-muted">
        {allTime ? "All time" : `Previous ${monthCount(range)}`}
        {rangeDates && ` · ${rangeDates}`}
        {!hasComparison && <span> · No history in this range yet</span>}
      </p>

      {/* Replay chart entrances when the active report or its filters change. */}
      <div
        key={`${tab}:${selected}:${grouping}:${includeTrips}`}
        ref={panelRef}
        id="rp-panel"
        role="tabpanel"
        aria-labelledby={`rtab-${tab}`}
        className="flex flex-col gap-3.5"
      >
        {empty ? (
          <>
            <section className={CARD}>
              <span className="eyebrow">{TABS.find(([k]) => k === tab)![1]}</span>
              <h2 className="m-0 font-serif text-[clamp(32px,5vw,44px)] leading-none font-normal text-pretty">
                {EMPTY[tab][0]}
              </h2>
              <p className="m-0 max-w-[520px] text-ink-2">{EMPTY[tab][1]}</p>
              <a
                href="/dashboard?modal=expense"
                className="flex h-11 items-center self-start rounded-full bg-lime px-5 text-sm font-bold text-lime-ink"
              >
                Log an expense
              </a>
            </section>
            {tab === "overview" && invSection}
            {tab === "overview" &&
              (cur.entries.length > 0 || investments.length > 0 || debts.length > 0 || cards.length > 0) && (
                <div className="flex flex-wrap gap-3.5">{financialSummary(monthRowsFor([cur])[0].debt)}</div>
              )}
          </>
        ) : tab === "overview" ? (
          overview()
        ) : tab === "habits" ? (
          habits()
        ) : tab === "categories" ? (
          categoriesTab()
        ) : (
          plan()
        )}
      </div>
      {convertedNote && <p className="m-0 px-1 text-[13px] text-pretty text-muted">{convertedNote}</p>}

      <Drawer
        open={!!drill}
        onClose={() => setDrill(null)}
        eyebrow={drill?.sub ?? ""}
        title={drill?.title ?? ""}
        footer={
          <>
            <span className="eyebrow">Total</span>
            <span className="tabular font-serif text-[32px] leading-none">
              <CountUp text={inr((drill?.rows ?? []).reduce((s, r) => s + r.amt, 0))} />
            </span>
          </>
        }
      >
        {(drill?.rows ?? []).map((r, i) => (
          <div key={i} className="flex items-baseline gap-3 border-b border-line py-[13px]">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-semibold [overflow-wrap:anywhere]">{r.a}</span>
              <span className="text-[13px] text-muted">{r.b}</span>
            </span>
            <span className="tabular font-semibold whitespace-nowrap">{inr(r.amt)}</span>
          </div>
        ))}
        {drill && !drill.rows.length && (
          <p className="my-6 font-serif text-xl text-ink-2 italic">Nothing spent on this day.</p>
        )}
      </Drawer>
    </div>
  );
}
