"use client";

// The Dashboard's Debts tile (design handoff v12, Dashboard › Debts tile): what's left on every
// loan, % paid, EMIs a month and the debt-free month with the saved payoff plan. An EMI that's due
// and not logged gets a warning line and a --warn border.

import { useMemo } from "react";
import { ArrowRight, CalendarClock } from "lucide-react";
import { payoff, payoffPlan } from "@/lib/debts.mjs";
import { monthLabel } from "@/lib/cycle.mjs";
import { inr } from "@/lib/money.mjs";
import type { Debt, DebtPayment } from "./types";

const MONTH = [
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

export default function DebtsCard({
  debts: all,
  payments,
  today,
  extra,
  method,
  onOpen,
}: {
  debts: Debt[];
  payments: DebtPayment[];
  today: string;
  /** The saved payoff plan. */
  extra: number;
  method: "avalanche" | "snowball";
  onOpen: () => void;
}) {
  const debts = useMemo(() => all.filter((d) => !d.closed_on), [all]);
  const rows = useMemo(() => debts.map((d) => ({ d, p: payoff(d, payments, today) })), [debts, payments, today]);
  const free = useMemo(
    () => payoffPlan(debts, payments, today, extra, method).debtFreeDate,
    [debts, payments, today, extra, method],
  );
  const left = rows.reduce((s, r) => s + r.p.left, 0);
  const borrowed = debts.reduce((s, d) => s + Number(d.principal), 0);
  const emis = rows.filter((r) => !r.p.done).reduce((s, r) => s + r.p.emi, 0);
  const late = rows.find((r) => r.p.late && r.p.nextDue);
  const pct = borrowed ? Math.round((1 - left / borrowed) * 100) : 0;

  return (
    <section
      aria-labelledby="debts-h"
      className="flex min-w-0 flex-[1_1_300px] flex-col gap-2.5 rounded-[18px] border bg-tile p-[22px]"
      style={{ animationDelay: ".64s", borderColor: late ? "var(--warn)" : "var(--line)" }}
    >
      <span id="debts-h" className="eyebrow">
        Debts
      </span>
      {debts.length ? (
        <>
          <span className="tabular flex flex-wrap items-baseline gap-x-2">
            <span className="font-serif text-[44px] leading-none">{inr(left)}</span>
            <span className="text-sm text-ink-2">left</span>
          </span>
          <span
            role="img"
            aria-label={`${pct}% paid`}
            className="block h-1.5 w-full overflow-hidden rounded-full bg-track"
          >
            <span className="block h-full rounded-full bg-lime" style={{ width: `${pct}%` }} />
          </span>
          <p className="tabular m-0 text-sm text-pretty text-ink-2">
            {debts.length} {debts.length === 1 ? "loan" : "loans"} · {inr(emis)} in EMIs a month.
            {free ? ` Debt-free ${monthLabel(free)}${extra > 0 ? " with your payoff plan" : ""}.` : ""}
          </p>
          {late && (
            <span className="flex items-center gap-1.5 text-[13px] font-semibold text-pretty text-warn">
              <CalendarClock size={14} aria-hidden className="flex-none" />
              {late.d.name}: {MONTH[Number(late.p.nextDue!.slice(5, 7)) - 1]} EMI not logged yet
            </span>
          )}
        </>
      ) : (
        <p className="m-0 text-sm text-pretty text-ink-2">
          Add a home, car or personal loan to see what’s left and plan to pay it off sooner.
        </p>
      )}
      <button
        type="button"
        onClick={onOpen}
        className="mt-auto -mb-2.5 -ml-0.5 flex min-h-11 cursor-pointer items-center gap-1.5 self-start border-0 bg-transparent px-0.5 text-[13px] font-semibold text-lime-text hover:text-ink"
      >
        {debts.length ? "Open Debts" : "Add a loan"}
        <ArrowRight size={14} aria-hidden />
      </button>
    </section>
  );
}
