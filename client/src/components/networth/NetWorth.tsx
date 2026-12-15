"use client";

// Net worth (design handoff v12): the total and its change since the last tracked month. The
// split bar, chart, fill-a-gap sheet and breakdown build on this (plans/v12-ui-plan.md UI-3).

import { monthLabel } from "@/lib/cycle.mjs";
import { inr } from "@/lib/money.mjs";

type Worth = { total: number | null; withoutBank: number; assetsTotal: number; liabilitiesTotal: number };
type Change = { from: string; change: number } | null;

export default function NetWorth({
  worth,
  change,
}: {
  worth: Worth;
  history: Array<{ month: string; total: number | null }>;
  change: Change;
}) {
  return (
    <section className="flex flex-col gap-3.5">
      <span className="eyebrow px-1">Net worth</span>
      <div className="flex flex-col items-start gap-2 rounded-[18px] border border-line bg-tile p-6">
        <span
          className={`tabular font-serif text-[clamp(60px,13vw,124px)] leading-none ${worth.total == null ? "text-line-2" : ""}`}
        >
          {worth.total == null ? "₹ ——" : inr(worth.total)}
        </span>
        {worth.total == null ? (
          <p className="m-0 text-ink-2">
            Add what’s in your bank and your net worth fills in. Everything else is already counted.
          </p>
        ) : (
          change && (
            <span className="tabular text-sm text-ink-2">
              {change.change >= 0 ? "+" : "−"}
              {inr(Math.abs(change.change))} since {monthLabel(change.from).split(" ")[0]}
            </span>
          )
        )}
        <span className="tabular text-sm text-muted">
          You have {inr(worth.assetsTotal)} · You owe {inr(worth.liabilitiesTotal)}
        </span>
      </div>
    </section>
  );
}
