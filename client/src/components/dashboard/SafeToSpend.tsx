"use client";

import { useExampleMoney } from "@/components/site/ExampleMoney";
import { useMemo } from "react";
import { ChevronRight, Flame, History } from "lucide-react";
import Legend from "../MoneyLegend";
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
  daysLeft,
  carriedFrom,
  onLastCycle,
  invested = 0,
  transactions,
  today,
  cycleDays,
  cycleStart,
  onLogAgain,
  example = false,
  compact = false,
}: {
  model: Model;
  breakdown: ReturnType<typeof debtBreakdown>;
  /** All entries (the week chart's usual looks back 8 weeks, Log again 60 days). */
  transactions: Parameters<typeof weekVsUsual>[0]["transactions"];
  today: string;
  cycleDays: number;
  /** This cycle's first day: no-spend days this cycle count from it. */
  cycleStart: string;
  /** A Log again chip: opens Log expense pre-filled (handoff v9 §3.2). */
  onLogAgain?: (chip: ReturnType<typeof quickLogChips>[number]) => void;
  example?: boolean;
  compact?: boolean;
  /** This cycle's investment outflow (handoff v6 §1): shown apart from savings. */
  invested?: number;
  daysLeft: number;
  /** Last cycle's month, when its leftover was carried in (handoff v4.1 C). */
  carriedFrom?: string;
  /** Opens the list of changes to last cycle after its payday (handoff v5 §3). */
  onLastCycle?: () => void;
}) {
  const { inr, toMajor } = useExampleMoney();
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
  const chips = useMemo(
    () => (onLogAgain ? quickLogChips({ transactions, categories, today }) : []),
    [onLogAgain, transactions, categories, today],
  );
  const lc = model.lastCycleChange;
  const lcAmt = `${lc < 0 ? "−" : "+"}${inr(Math.abs(lc))}`;
  // The Invested segment takes its width out of this cycle's savings (D1: it can't be wider).
  const investedW = Math.min(Math.max(0, invested), Math.max(0, model.bar.savings));
  const { spent, unpaidSpent } = breakdown;
  const paidShare = spent > 0 ? ((spent - unpaidSpent) / spent) * 100 : 100;
  const spentColor = "var(--spent)";
  const spentFill =
    unpaidSpent > 0 ? `linear-gradient(to right, ${spentColor} ${paidShare}%, var(--debt) ${paidShare}%)` : spentColor;
  const bar: Array<[number, string]> = [
    [model.bar.savings - investedW, "var(--savings)"],
    [investedW, "var(--investment-chart)"],
    [breakdown.bills, "var(--bills)"],
    [spent, spentColor],
    [model.bar.safe, "var(--available)"],
  ];
  const barTotal = bar.reduce((s, [v]) => s + Math.max(0, v), 0);
  const base = Math.max(model.income, barTotal, 1);
  const pct = (v: number) => `${((Math.max(0, v) / base) * 100).toFixed(2)}%`;

  return (
    <Reveal
      byPage={!example}
      immediate={example}
      className={`flex min-w-0 flex-col rounded-[18px] border border-line bg-tile ${
        compact
          ? "w-full gap-4 p-5 [@media(max-height:640px)]:gap-3 [@media(max-height:640px)]:p-4"
          : "flex-[2_1_420px] gap-[22px] p-[30px] max-[480px]:p-[22px]"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="eyebrow">{example && "Example · "}Safe to spend this cycle</span>
        {model.fundedSavings > 0 && (
          <span className="rounded-full bg-lime-soft px-2.5 py-[3px] text-xs font-semibold text-lime-text">
            Savings set aside first
          </span>
        )}
      </div>
      <div className="flex flex-col gap-2.5">
        <span
          className={`tabular font-serif leading-[.86] tracking-[-0.025em] ${
            compact
              ? "text-[clamp(58px,13svh,100px)] [@media(max-height:640px)]:text-[clamp(54px,11svh,72px)]"
              : "text-[clamp(58px,17vw,128px)]"
          }`}
          data-testid="safe-to-spend"
          data-log-bounce={example ? undefined : true}
        >
          {example ? inr(model.safe) : <CountUp value={toMajor(model.safe)} />}
        </span>
        {model.cardDebtCarry > 0 && (
          <span className="tabular text-sm font-semibold text-ink-2">
            <span className="text-debt">{inr(model.cardDebtCarry)}</span> in card debt carried over
          </span>
        )}
        {carriedFrom && model.carryIn > 0 && (
          <span className="tabular text-sm font-semibold text-ink-2">
            Includes {inr(model.carryIn)} carried from {carriedFrom}
          </span>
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
          That’s <em className="text-ink">{inr(model.perDay)} a day</em> for the next {daysLeft} days
          {model.fundedSavings < model.savedTotal
            ? `. ${inr(breakdown.unpaidBills)} in bills still due.`
            : `, after ${inr(model.fundedSavings)} to savings and ${inr(breakdown.unpaidBills)} in bills still due.`}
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
      {onLogAgain && <LogAgain chips={chips} onLog={onLogAgain} />}
      <div className="@container flex min-w-0 flex-col gap-2.5">
        <div aria-hidden className={`flex h-3.5 gap-[3px] overflow-hidden ${example ? "sf-example-budget-bar" : ""}`}>
          {bar.map(([v, c], i) => (
            <div
              key={c}
              className="rv-bar rounded-md"
              style={{
                width: pct(v),
                flexGrow: example && barTotal > 0 ? Math.max(0, v) / barTotal : undefined,
                background: c === spentColor ? spentFill : c,
                transitionDelay: `${[0.3, 0.38, 0.45, 0.6, 0.75][i]}s`,
              }}
            />
          ))}
        </div>
        <Legend
          items={[
            ["var(--savings)", "Savings", inr(Math.max(0, model.fundedSavings - invested))],
            ["var(--investment-chart)", "Invested", inr(Math.max(0, invested))],
            ["var(--bills)", "Bills", inr(breakdown.bills)],
            [
              spentColor,
              "Spent",
              inr(spent),
              unpaidSpent > 0 ? (
                <>
                  {" ("}
                  <span aria-hidden className="mx-1 inline-block size-1.5 rounded-full bg-debt align-middle" />
                  <span className="me-1">{inr(unpaidSpent)} unpaid</span>)
                </>
              ) : undefined,
            ],
            ["var(--available)", "Safe", inr(model.safe)],
          ]}
        >
          <span className="ms-2.5">
            Income <strong className="font-semibold text-ink">{inr(model.income)}</strong>
          </span>
        </Legend>
      </div>
    </Reveal>
  );
}
