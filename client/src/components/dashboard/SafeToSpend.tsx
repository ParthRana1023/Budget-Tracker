"use client";

import { useMemo } from "react";
import { ChevronRight, Flame, History } from "lucide-react";
import { inr, toMajor } from "@/lib/money.mjs";
import { Legend } from "../DemoSplit";
import CountUp from "../ui/CountUp";
import Reveal from "../ui/Reveal";
import type { buildCycleModel } from "@/lib/cycleModel.mjs";
import type { debtBreakdown } from "@/lib/debtBreakdown.mjs";
import { quickLogChips, weekVsUsual } from "@/lib/weekSpend.mjs";
import { noSpendStreaks, weekStartOf } from "@/lib/streaks.mjs";
import LogAgain from "./LogAgain";
import WeekChart from "./WeekChart";

type Model = ReturnType<typeof buildCycleModel>;

/** Hero: safe to spend this cycle, the per-day line and the pay-yourself-first bar. */
export default function SafeToSpend({
  model,
  breakdown,
  outstandingDebt,
  daysLeft,
  carriedFrom,
  onLastCycle,
  invested = 0,
  transactions,
  today,
  cycleDays,
  cycleStart,
  onLogAgain,
}: {
  model: Model;
  breakdown: ReturnType<typeof debtBreakdown>;
  outstandingDebt: number;
  /** All entries (the week chart's usual looks back 8 weeks, Log again 60 days). */
  transactions: Parameters<typeof weekVsUsual>[0]["transactions"];
  today: string;
  cycleDays: number;
  /** This cycle's first day: no-spend days this cycle count from it. */
  cycleStart: string;
  /** A Log again chip: opens Log expense pre-filled (handoff v9 §3.2). */
  onLogAgain: (chip: ReturnType<typeof quickLogChips>[number]) => void;
  /** This cycle's investment outflow (handoff v6 §1): shown apart from savings. */
  invested?: number;
  daysLeft: number;
  /** Last cycle's month, when its leftover was carried in (handoff v4.1 C). */
  carriedFrom?: string;
  /** Opens the list of changes to last cycle after its payday (handoff v5 §3). */
  onLastCycle?: () => void;
}) {
  const categories = useMemo(() => [...model.byId.values()], [model.byId]);
  const week = useMemo(
    () => weekVsUsual({ transactions, categories, today, flexBudget: model.flexBudget, cycleDays }),
    [transactions, categories, today, model.flexBudget, cycleDays],
  );
  // No-spend streak (v10): Monday weeks, like the week chart above it.
  const streak = useMemo(
    () => noSpendStreaks({ transactions, categories, today, cycleStart, weekStart: weekStartOf(today) }),
    [transactions, categories, today, cycleStart],
  );
  // Best this cycle (handoff §4); a run reaching back before payday still counts in full.
  const cycleBest = Math.max(streak.bestThisCycle, streak.current);
  const streakText =
    streak.current > 0
      ? `${streak.current}-day no-spend streak · best ${cycleBest} this cycle`
      : cycleBest >= 2
        ? `Best no-spend streak · ${cycleBest} days`
        : null;
  const chips = useMemo(() => quickLogChips({ transactions, categories, today }), [transactions, categories, today]);
  const lc = model.lastCycleChange;
  const lcAmt = `${lc < 0 ? "−" : "+"}${inr(Math.abs(lc))}`;
  // The Invested segment takes its width out of this cycle's savings (D1: it can't be wider).
  const investedW = Math.min(Math.max(0, invested), Math.max(0, model.bar.savings));
  const debtBar: Array<[number, string]> = breakdown.debt > 0 ? [[breakdown.debt, "var(--debt)"]] : [];
  const debtLegend: Array<[string, string, string]> =
    breakdown.debt > 0 ? [["var(--debt)", "Debt", inr(breakdown.debt)]] : [];
  const bar: Array<[number, string]> = [
    [model.bar.savings - investedW, "var(--savings)"],
    [investedW, "var(--investment-chart)"],
    [breakdown.bills, "var(--bills)"],
    ...debtBar,
    [breakdown.spent, "var(--spent)"],
    [model.bar.safe, "var(--available)"],
  ];
  // Income can be below the parts (none recorded yet, or overspent): scale to whichever is bigger.
  const base = Math.max(
    model.income,
    bar.reduce((s, [v]) => s + Math.max(0, v), 0),
    1,
  );
  const pct = (v: number) => `${((Math.max(0, v) / base) * 100).toFixed(2)}%`;

  return (
    <Reveal
      byPage
      className="flex min-w-0 flex-[2_1_420px] flex-col gap-[22px] rounded-[18px] border border-line bg-tile p-[30px] max-[480px]:p-[22px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="eyebrow">Safe to spend this cycle</span>
        <span className="rounded-full bg-lime-soft px-2.5 py-[3px] text-xs font-semibold text-lime-text">
          Savings set aside first
        </span>
      </div>
      <div className="flex flex-col gap-2.5">
        <span
          className="tabular font-serif text-[clamp(58px,17vw,128px)] leading-[.86] tracking-[-0.025em]"
          data-testid="safe-to-spend"
          data-log-bounce
        >
          <CountUp value={toMajor(model.safe)} />
        </span>
        {carriedFrom && model.carryIn > 0 && (
          <span className="tabular text-sm font-semibold text-ink-2">
            Includes {inr(model.carryIn)} carried from {carriedFrom}
          </span>
        )}
        {model.cardDebtCarry > 0 && (
          <span className="tabular text-sm font-semibold text-ink-2">
            <span className="text-debt">{inr(model.cardDebtCarry)}</span> set aside for card debt carried into this
            cycle
          </span>
        )}
        {outstandingDebt > 0 && (
          <span className="tabular text-sm text-ink-2">{inr(outstandingDebt)} total debt outstanding</span>
        )}
        {onLastCycle && lc !== 0 && (
          <button
            type="button"
            onClick={onLastCycle}
            aria-haspopup="dialog"
            aria-label={`Changes to last cycle, ${lcAmt}. Show the entries`}
            className="tabular -my-1.5 -ml-2.5 flex min-h-11 cursor-pointer items-center gap-2 self-start rounded-[10px] border-0 bg-transparent px-2.5 text-sm font-semibold text-ink-2 hover:bg-tile-2 hover:text-ink"
          >
            <History size={15} aria-hidden className="flex-none text-warn" />
            Changes to last cycle <strong className="text-ink">{lcAmt}</strong>
            <ChevronRight size={14} aria-hidden className="flex-none" />
          </button>
        )}
        <p className="m-0 max-w-[540px] font-serif text-[clamp(20px,2.2vw,25px)] leading-[1.25] text-pretty text-ink-2">
          That’s <em className="text-ink">{inr(model.perDay)} a day</em> for the next {daysLeft} days, after{" "}
          {inr(model.savedTotal)} to savings and {inr(breakdown.unpaidBills)} in bills still due.
        </p>
        {streakText && (
          <span
            data-testid="no-spend-streak"
            title={`Days with no flexible spending. Bills, card payments and transfers don’t count. Longest ever: ${streak.best} ${streak.best === 1 ? "day" : "days"}.`}
            className="tabular flex min-h-[30px] items-center gap-1.5 self-start rounded-full bg-lime-soft px-3 text-[13px] font-semibold text-lime-text"
          >
            <Flame size={14} aria-hidden className="flex-none" />
            {streakText}
          </span>
        )}
      </div>
      <WeekChart week={week} />
      <LogAgain chips={chips} onLog={onLogAgain} />
      <div className="flex flex-col gap-2.5">
        <div aria-hidden className="flex h-3.5 gap-[3px] overflow-hidden">
          {bar.map(([v, c], i) => (
            <div
              key={c}
              className="rv-bar rounded-md"
              style={{
                width: pct(v),
                background: c,
                transitionDelay: `${[0.3, 0.38, 0.45, 0.52, 0.6, 0.75][i]}s`,
              }}
            />
          ))}
        </div>
        <Legend
          items={[
            ["var(--savings)", "Savings", inr(Math.max(0, model.savedTotal - invested))],
            ["var(--investment-chart)", "Invested", inr(Math.max(0, invested))],
            ["var(--bills)", "Bills", inr(breakdown.bills)],
            ...debtLegend,
            ["var(--spent)", "Spent", inr(breakdown.spent)],
            ["var(--available)", "Safe", inr(model.safe)],
          ]}
        >
          <span>
            of <strong className="font-semibold text-ink">{inr(model.income)}</strong> income
          </span>
        </Legend>
      </div>
    </Reveal>
  );
}
