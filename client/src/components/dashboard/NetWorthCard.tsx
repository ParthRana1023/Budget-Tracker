"use client";

// The Dashboard's Net worth tile (design handoff v12, Dashboard › Net worth tile): the total, its
// change since the last tracked month, what you have against what you owe, and a 12-month
// sparkline that breaks at untracked months. Before a bank balance there's no total, only a way in.

import { ArrowRight, Plus, TrendingDown, TrendingUp } from "lucide-react";
import { monthLabel } from "@/lib/cycle.mjs";
import { currencySymbol, inr } from "@/lib/money.mjs";
import type { NetWorth as Worth, Point } from "@/lib/netWorth.mjs";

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

export default function NetWorthCard({
  worth,
  history,
  change,
  onOpen,
  onAddBalance,
  wide = false,
}: {
  worth: Worth;
  history: Point[];
  change: { from: string; change: number } | null;
  onOpen: () => void;
  /** Opens the Account balance tile's "Add my starting balance" sheet. */
  onAddBalance: () => void;
  /** No Trips tile, so Debts sits in row 3: span all three columns of row 4. */
  wide?: boolean;
}) {
  const noBank = worth.total == null;
  const down = !!change && change.change < 0;
  return (
    <section
      aria-labelledby="nw-h"
      className={`flex min-w-0 flex-[1_1_100%] flex-wrap gap-x-8 gap-y-4 rounded-[18px] border border-line bg-tile p-[22px] min-[720px]:row-[4] ${wide ? "min-[720px]:col-[1/span_3]" : "min-[720px]:col-[1/span_2]"}`}
      style={{ animationDelay: ".6s" }}
    >
      <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-2.5">
        <span id="nw-h" className="eyebrow">
          Net worth
        </span>
        {noBank ? (
          <>
            <span aria-label="Not known yet" className="font-serif text-[44px] leading-none text-line-2">
              {currencySymbol()} ——
            </span>
            <p className="m-0 text-sm text-pretty text-ink-2">
              Add your bank balance and your net worth fills in. Investments, cards, loans and splits are already
              counted.
            </p>
            <button
              type="button"
              onClick={onAddBalance}
              aria-haspopup="dialog"
              className="flex h-11 cursor-pointer items-center gap-1.5 self-start rounded-full border-0 bg-lime px-4 text-[13px] font-bold text-lime-ink"
            >
              <Plus size={14} aria-hidden />
              Add my balance
            </button>
          </>
        ) : (
          <>
            <span className="tabular font-serif text-[44px] leading-none">{inr(worth.total!)}</span>
            {change && (
              <span
                className="tabular flex h-8 items-center gap-1.5 self-start rounded-full px-3 text-[13px] font-bold"
                style={{
                  background: down ? "var(--warn-soft)" : "var(--lime-soft)",
                  color: down ? "var(--warn)" : "var(--lime-text)",
                }}
              >
                {down ? <TrendingDown size={14} aria-hidden /> : <TrendingUp size={14} aria-hidden />}
                {down ? "−" : "+"}
                {inr(Math.abs(change.change))} since {MONTH[Number(change.from.slice(5, 7)) - 1]}
              </span>
            )}
          </>
        )}
        <div className="tabular mt-1 grid grid-cols-2 gap-3 border-t border-line pt-2.5">
          <span className="flex flex-col">
            <span className="text-xs text-muted">You have</span>
            <b className="text-[15px]">{inr(worth.assetsTotal)}</b>
          </span>
          <span className="flex flex-col">
            <span className="text-xs text-muted">You owe</span>
            <b className="text-[15px] text-danger">{inr(worth.liabilitiesTotal)}</b>
          </span>
        </div>
      </div>
      <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-2.5">
        <Sparkline history={history} />
        <button
          type="button"
          onClick={onOpen}
          className="mt-auto -mb-2.5 -ml-0.5 flex min-h-11 cursor-pointer items-center gap-1.5 self-start border-0 bg-transparent px-0.5 text-[13px] font-semibold text-lime-text hover:text-ink"
        >
          See net worth
          <ArrowRight size={14} aria-hidden />
        </button>
      </div>
    </section>
  );
}

/** 84 px: tracked months joined, an untracked month a dashed box, today a 12 px dot. */
function Sparkline({ history }: { history: Point[] }) {
  const n = history.length;
  const vals = history.map((p) => p.total).filter((v): v is number => v != null);
  const lo = Math.min(...vals),
    hi = Math.max(...vals);
  const x = (i: number) => ((i + 0.5) / n) * 100;
  const y = (v: number) => (hi === lo ? 50 : 10 + (1 - (v - lo) / (hi - lo)) * 80);
  const gaps = history.filter((p) => p.total == null).length;
  const now = history[n - 1];
  return (
    <div className="flex flex-col gap-1.5">
      <div
        role="img"
        aria-label={`Net worth over 12 months${gaps ? `, ${gaps} not tracked` : ""}.`}
        className="relative h-[84px]"
      >
        {history.map((p, i) =>
          p.total == null ? (
            <span
              key={p.month}
              aria-hidden
              className="absolute inset-y-0 rounded-[4px] border border-dashed border-line-2 bg-tile-2"
              style={{ left: `calc(${(i / n) * 100}% + 2px)`, width: `calc(${100 / n}% - 4px)` }}
            />
          ) : null,
        )}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
          {history.slice(1).map((p, k) => {
            const a = history[k];
            return a.total != null && p.total != null ? (
              <line
                key={p.month}
                x1={x(k)}
                x2={x(k + 1)}
                y1={y(a.total)}
                y2={y(p.total)}
                stroke="var(--lime)"
                strokeWidth={2}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null;
          })}
        </svg>
        {now?.total != null && (
          <span
            aria-hidden
            className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-lime"
            style={{ left: `${x(n - 1)}%`, top: `${y(now.total)}%` }}
          />
        )}
      </div>
      <div className="flex justify-between gap-2 text-xs text-muted">
        <span>{history[0] ? monthLabel(history[0].date) : ""}</span>
        {gaps > 0 && <span>{gaps === 1 ? "1 month not tracked" : `${gaps} months not tracked`}</span>}
        <span>Now</span>
      </div>
    </div>
  );
}
