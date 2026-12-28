"use client";

// "Review {Month}" (handoff v4 §8 and v4.1 C): how the cycle is going, limit suggestions for the
// next one (unticked), and how this cycle's leftover is placed at payday, chosen with Money Split
// (handoff v6 §10) on the projected leftover and saved as shares (lib/moneySplit.mjs toRule).
// Nothing changes now; the payday job applies the shares to what's actually left then
// (lib/rollover.mjs, functions/cycle-rollover).

import { createClient } from "@/utils/supabase/client";
import { inr } from "@/lib/money.mjs";
import { addDaysStr, shortDate } from "@/lib/cycle.mjs";
import { CARRY_ALL, type Rule } from "@/lib/rollover.mjs";
import { cycleFor, parseLocalDate } from "@/lib/periods.mjs";
import { planFor } from "@/lib/plan.mjs";
import { learnForecast, remainingCategorySpend } from "@/lib/forecast.mjs";
import { forecastNext, planAheadHistory, recentSalary, suggestPlanLimits } from "@/lib/reports.mjs";
import { projectUntilPayday } from "@/lib/untilPayday.mjs";
import { CARRY, check, exact, fromRule, SAVINGS, toRule } from "@/lib/moneySplit.mjs";
import MoneySplit from "../../MoneySplit";
import Dialog from "../../ui/Dialog";
import type { PopupContext } from "./context";
import { SAVE_FAILED, usePopupForm } from "./parts";

export type Review = {
  cycle_end: string;
  rule: Rule;
  limits: Array<{ category_id: string; monthly_limit: number }>;
  allocation_chosen: boolean;
};
export const monthName = (date: string) => new Date(`${date}T12:00:00`).toLocaleString("en-GB", { month: "long" });

export default function ReviewDialog({
  ctx,
  own,
  last,
  live,
  forecastInputs,
  hidden,
  onClose,
}: {
  ctx: PopupContext;
  /** This cycle's review, if one was saved; else the last one's choice is the starting point. */
  own: Review | null;
  last: Review | null;
  /** Goals that can take money (no sub-goals, not reached). */
  live: Set<string>;
  forecastInputs: Pick<Parameters<typeof forecastNext>[0], "settings" | "debts" | "payments">;
  hidden: Map<string, number>;
  onClose: () => void;
}) {
  const { model, period, categories, today, transactions, recurringItems } = ctx;
  const nextPeriod = cycleFor(parseLocalDate(addDaysStr(period.endStr, 1)), ctx.schedule);
  const next = monthName(nextPeriod.startStr);
  const start = (own ?? last)?.rule ?? CARRY_ALL;
  const goals = ctx.goals.filter((g) => live.has(g.id));
  const { form, set, dirty, error, setError, busy, save } = usePopupForm({
    split: fromRule(start, live),
    limits: Object.fromEntries((own?.limits ?? []).map((l) => [l.category_id, true])) as Record<string, boolean>,
  });

  const { settings } = forecastInputs;
  const learned = learnForecast({ entries: transactions, settings, categories, today });
  const projection = projectUntilPayday({ model, period, today, transactions, recurringItems, learned });
  const history = planAheadHistory({ transactions, settings, categories, recurringItems, today, next: nextPeriod });
  const future = forecastNext({
    ...forecastInputs,
    settings: planFor(settings, nextPeriod.startStr),
    fixed: model.fixed,
    flex: model.flex,
    fullCycles: [],
    lastIncome: recentSalary(
      transactions,
      learned.cycles.map(({ start, end }) => ({ startStr: start, endStr: end })),
    ),
    next: nextPeriod,
    today,
    transactions,
    recurringItems,
    cards: ctx.cards,
    typicalSpending: history.typical,
  });
  const suggested = new Map(
    suggestPlanLimits(model.flex, history, hidden, future.left).map((s) => [s.categoryId, s.to]),
  );
  const hasCategoryEstimate = !period.daysRemaining || learned.cycles.length >= 3;
  const rows = model.flex
    .filter((c) => Number(c.monthly_limit) > 0)
    .map((c) => {
      const limit = Number(c.monthly_limit),
        spent = model.spentByCat.get(c.id) ?? 0,
        proj = spent + (remainingCategorySpend(learned.cycles, c.id, period) ?? 0);
      // Limits set in another currency follow its rate, so they get no suggestion.
      const sug = (c as { original_currency?: string | null }).original_currency ? null : (suggested.get(c.id) ?? null);
      return { c, limit, proj, sug };
    });
  const over = rows.filter((r) => r.proj > r.limit).length;
  const leftover = Math.max(0, Math.round(projection.hasEstimate ? projection.finalValue : model.safe));

  const rule: Rule = leftover > 0 ? toRule(exact(form.split, leftover)) : start;

  const submit = () => {
    const why = check(form.split, leftover);
    if (why) return setError(why);
    const limits = rows
      .filter((r) => r.sug !== null && form.limits[r.c.id])
      .map((r) => ({ category_id: r.c.id, monthly_limit: r.sug! }));
    const db = createClient();
    const allocation_chosen = leftover > 0 || own?.allocation_chosen === true;
    const row = { user_id: ctx.userId, cycle_end: period.endStr, rule, limits, allocation_chosen };
    const limitLabel = `${limits.length} limit${limits.length === 1 ? "" : "s"}`;
    const said = allocation_chosen
      ? limits.length
        ? `your leftover choice and ${limitLabel} are saved`
        : "your leftover choice is saved"
      : limits.length
        ? `${limitLabel} saved`
        : "cycle review saved";
    save(
      () => db.from("cycle_reviews").upsert(row, { onConflict: "user_id,cycle_end" }),
      async () => {
        onClose();
        await ctx.saved(`${next} is set up · ${said}`, () =>
          own
            ? db.from("cycle_reviews").upsert({ user_id: ctx.userId, ...own }, { onConflict: "user_id,cycle_end" })
            : db.from("cycle_reviews").delete().eq("user_id", ctx.userId).eq("cycle_end", period.endStr),
        );
      },
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={`Cycle ends ${shortDate(period.endStr)} · ${period.daysRemaining} day${period.daysRemaining === 1 ? "" : "s"} left`}
      title={`Review ${monthName(period.startStr)}`}
      size="lg"
      dirty={dirty}
      error={error}
      onSubmit={submit}
      busy={busy}
      submitLabel={busy ? "Saving…" : error === SAVE_FAILED ? "Try again" : `Start ${next}`}
    >
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,150px),1fr))] gap-2.5">
        {(
          [
            [
              "Flexible",
              inr(model.flexSpent),
              model.flexBudget > 0
                ? `spent so far · ${inr(model.flexBudget)} in category limits`
                : "spent so far · no category limits set",
              "var(--muted)",
            ],
            [
              "Leftover",
              inr(leftover),
              projection.hasEstimate ? "estimated at payday" : "available now",
              "var(--muted)",
            ],
            [
              hasCategoryEstimate ? "Projected over limit" : "Already over limit",
              String(over),
              over === 1 ? "category" : "categories",
              over ? "var(--warn)" : "var(--muted)",
            ],
          ] as const
        ).map(([l, v, s, c]) => (
          <div key={l} className="flex min-w-0 flex-col gap-0.5 rounded-xl bg-tile-2 p-3.5">
            <span className="eyebrow">{l}</span>
            <span className="tabular truncate font-serif text-[28px] leading-[1.1]">{v}</span>
            <span className="text-xs" style={{ color: c }}>
              {s}
            </span>
          </div>
        ))}
      </div>

      {rows.length > 0 && (
        <div className="flex flex-col rounded-[14px] border border-line">
          {rows.map((r) => (
            <div key={r.c.id} className="-mt-px flex flex-col gap-2 border-t border-line px-3.5 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="font-semibold">{r.c.name}</span>
                <span
                  className="tabular text-[13px] font-semibold"
                  style={{
                    color: r.proj > r.limit ? "var(--danger)" : r.proj > r.limit * 0.85 ? "var(--warn)" : "var(--ink)",
                  }}
                >
                  {inr(r.proj)} <span className="font-normal text-muted">of {inr(r.limit)}</span>
                </span>
              </div>
              <span className="text-[13px] text-ink-2">
                {!hasCategoryEstimate
                  ? "Spent so far"
                  : r.proj > r.limit
                    ? `About ${inr(r.proj - r.limit)} over by payday.`
                    : `About ${inr(r.limit - r.proj)} left by payday.`}
              </span>
              {r.sug !== null && (
                <label
                  className="flex cursor-pointer items-center gap-2 self-start rounded-full border px-3 py-1.5 text-[13px] font-semibold"
                  style={{
                    borderColor: form.limits[r.c.id] ? "var(--lime)" : "var(--line-2)",
                    background: form.limits[r.c.id] ? "var(--lime-soft)" : "transparent",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={!!form.limits[r.c.id]}
                    onChange={(e) => set({ limits: { ...form.limits, [r.c.id]: e.target.checked } })}
                    className="h-4 w-4 accent-[var(--lime)]"
                  />
                  {r.sug > r.limit ? "Raise" : "Lower"} limit to {inr(r.sug)} (now {inr(r.limit)})
                </label>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-2.5">
        <span className="eyebrow">Your leftover</span>
        {leftover > 0 ? (
          <>
            <span className="tabular font-serif text-[28px] leading-[1.1]">
              {projection.hasEstimate ? `About ${inr(leftover)} left by payday` : `${inr(leftover)} available now`}
            </span>
            <span className="text-[13px] text-pretty text-muted">
              {projection.hasEstimate
                ? "The real amount is used at payday."
                : "There’s too little spending history to estimate the payday amount."}
            </span>
            <MoneySplit
              total={leftover}
              heading=""
              places={[
                {
                  key: CARRY,
                  card: `Carry it all to ${next}`,
                  sub: `${inr(leftover)} into safe to spend`,
                  label: `${next}’s safe to spend`,
                },
                { key: SAVINGS, card: "Save it all", sub: `${inr(leftover)} to savings`, label: "Savings" },
              ]}
              goals={goals.map((g) => ({ id: g.id, name: g.name }))}
              goalCard="A goal"
              value={form.split}
              onChange={(split) => set({ split })}
              note="At payday we use this split on the real leftover, scaling each amount to match. Next time we’ll start from the same choice unless you change it."
            />
          </>
        ) : (
          <p className="m-0 text-sm text-pretty text-ink-2">
            {projection.hasEstimate ? "No leftover is expected at payday." : "Nothing is available now."}{" "}
            {own?.allocation_chosen
              ? "Your saved choice will apply if money is left at payday."
              : "If money is left at payday, you’ll be asked where to move it."}
          </p>
        )}
      </div>
      <p className="m-0 text-[13px] text-pretty text-muted">
        Nothing changes until payday, and you can undo it straight after.
      </p>
    </Dialog>
  );
}
