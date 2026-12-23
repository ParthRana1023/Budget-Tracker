"use client";

import { useMemo } from "react";
import { formatExact, inr } from "@/lib/money.mjs";
import { shortDate } from "@/lib/cycle.mjs";
import Reveal from "../ui/Reveal";
import { CARD_H2, LINK_BUTTON, PILL_LINE, type Category } from "./types";
import { useNewRows } from "@/lib/motion";
import type { CategoryChartColor } from "@/lib/chartColors.mjs";

/** Budgets card: flexible categories, spent against their limits. */
export default function Budgets({
  flex,
  categoryColor,
  spentByCat,
  flexSpent,
  flexBudget,
  onManage,
  pending,
}: {
  /** Limits the review set for the next cycle, and the day they apply (handoff v4.1 C). */
  pending?: { limits: Map<string, number>; from: string };
  flex: Category[];
  categoryColor: CategoryChartColor;
  spentByCat: Map<string, number>;
  flexSpent: number;
  flexBudget: number;
  onManage: () => void;
}) {
  useNewRows(
    "data-row-cat",
    useMemo(() => flex.map((c) => c.id), [flex]),
  );
  return (
    <Reveal className="flex min-w-0 flex-[3_1_520px] flex-col rounded-[18px] border border-line bg-tile p-[clamp(18px,5vw,24px)]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line-2 pb-2.5">
        <h2 className={`${CARD_H2} flex items-baseline gap-3`}>
          Budgets
          <button type="button" onClick={onManage} className={`${LINK_BUTTON} font-sans`}>
            Manage
          </button>
        </h2>
        <span className="tabular text-[13px] whitespace-nowrap text-muted">
          {inr(flexSpent)} of {inr(flexBudget)}
        </span>
      </div>
      {flex.map((c, i) => {
        const spent = spentByCat.get(c.id) ?? 0,
          limit = Number(c.monthly_limit);
        const over = limit > 0 && spent > limit,
          hot = limit > 0 && spent / limit >= 0.75;
        const tone = over ? "var(--danger)" : hot ? "var(--warn)" : "var(--ink)";
        return (
          <div
            key={c.id}
            data-row-cat={c.id}
            className="flex flex-col gap-[7px] border-b border-line py-[11px]"
            data-testid="budget-row"
            data-name={c.name}
          >
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="flex items-center gap-1.5 font-medium">
                {c.name}
                {c.original_currency && (
                  <span className="rounded-md bg-tile-2 px-1.5 py-px text-[11px] font-bold text-ink-2">
                    {c.original_currency}
                  </span>
                )}
              </span>
              <span aria-hidden className="flex-[1_1_24px] -translate-y-1 border-b border-dotted border-line-2" />
              <span className="tabular text-sm">
                <strong className="font-semibold" style={{ color: tone }}>
                  {inr(spent)}
                </strong>
                <span className="text-muted">{limit ? ` / ${inr(limit)}` : " · no limit"}</span>
              </span>
            </div>
            {c.cycle_only && (
              <span className="tabular -mt-0.5 text-xs text-muted" data-testid="cycle-only">
                {inr(limit)} for this cycle only · usually {c.base_limit ? inr(c.base_limit) : "no limit"}
              </span>
            )}
            {c.original_currency && (
              <span className="tabular -mt-0.5 text-xs text-muted">
                {formatExact(Number(c.original_amount), c.original_currency)} a month · {inr(limit)} this cycle
              </span>
            )}
            {pending?.limits.has(c.id) && (
              <span className="tabular -mt-0.5 text-xs text-ink-2">
                {inr(pending.limits.get(c.id)!)} from {shortDate(pending.from)}
              </span>
            )}
            <div className="h-1 overflow-hidden rounded-full bg-track">
              <div
                className="rv-bar h-full rounded-full"
                style={{
                  width: limit ? `${Math.min(100, (spent / limit) * 100)}%` : "0%",
                  background: categoryColor(c.id),
                  transitionDuration: "1.1s",
                  transitionDelay: `${0.7 + i * 0.07}s`,
                }}
              />
            </div>
          </div>
        );
      })}
      {flex.length === 0 && (
        <div className="flex flex-col gap-2.5 pt-[18px] pb-1">
          <p className="m-0 font-serif text-xl text-pretty text-ink-2 italic">
            No flexible categories yet. Add groceries, dining or fuel to see where the rest of your salary goes.
          </p>
          <button type="button" onClick={onManage} className={`${PILL_LINE} h-9 self-start`}>
            Add a category
          </button>
        </div>
      )}
    </Reveal>
  );
}
