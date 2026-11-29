"use client";

// "Review {Month}" (handoff v4 §8, as agreed in plans/v4-handoff-plan.md): how the cycle is going,
// limit suggestions for the next one (unticked), and how this cycle's leftover is placed at payday:
// carry + savings + goals = 100%. Nothing changes now; the payday job applies it to what's actually
// left then (lib/rollover.mjs, functions/cycle-rollover).

import { createClient } from "@/utils/supabase/client";
import { inr, toMinor } from "@/lib/money.mjs";
import { addDaysStr, shortDate } from "@/lib/cycle.mjs";
import { CARRY_ALL, projectedSpend, rolloverParts, suggestLimit, type Rule } from "@/lib/rollover.mjs";
import Dialog from "../../ui/Dialog";
import type { PopupContext } from "./context";
import { SAVE_FAILED, usePopupForm } from "./parts";

export type Review = { cycle_end: string; rule: Rule; limits: Array<{ category_id: string; monthly_limit: number }> };
export const monthName = (date: string) => new Date(`${date}T12:00:00`).toLocaleString("en-GB", { month: "long" });

const PCT_INPUT =
  "tabular h-10 w-[72px] rounded-[10px] border border-line-2 bg-tile px-2.5 text-right text-[15px] font-semibold text-ink outline-none focus:border-lime focus-visible:outline-none";

export default function ReviewDialog({
  ctx,
  own,
  last,
  live,
  onClose,
}: {
  ctx: PopupContext;
  /** This cycle's review, if one was saved; else the last one's split is the starting point. */
  own: Review | null;
  last: Review | null;
  /** Goals that can take money (no sub-goals, not reached). */
  live: Set<string>;
  onClose: () => void;
}) {
  const { model, period } = ctx;
  const next = monthName(addDaysStr(period.endStr, 1));
  const start = (own ?? last)?.rule ?? CARRY_ALL;
  const goals = ctx.goals.filter((g) => live.has(g.id));
  const startShares = Object.fromEntries((start.goals ?? []).map((g) => [g.goal_id, g.share]));
  // A goal that can't take money now starts in savings, so the split still adds up.
  const lost = (start.goals ?? []).filter((g) => !live.has(g.goal_id)).reduce((s, g) => s + g.share, 0);
  const pct = (bp: number) => String(Math.round(bp / 100));
  const { form, set, dirty, error, setError, busy, save } = usePopupForm({
    carry: pct(start.carry ?? 0),
    savings: pct((start.savings ?? 0) + lost),
    goals: Object.fromEntries(goals.map((g) => [g.id, startShares[g.id] ? pct(startShares[g.id]) : ""])) as Record<
      string,
      string
    >,
    limits: Object.fromEntries((own?.limits ?? []).map((l) => [l.category_id, true])) as Record<string, boolean>,
  });

  // The cycle so far, projected to payday at its pace.
  const rows = model.flex
    .filter((c) => Number(c.monthly_limit) > 0)
    .map((c) => {
      const limit = Number(c.monthly_limit),
        spent = model.spentByCat.get(c.id) ?? 0,
        proj = projectedSpend(spent, period);
      // Limits set in another currency follow its rate, so they get no suggestion.
      const sug = (c as { original_currency?: string | null }).original_currency
        ? null
        : suggestLimit(limit, spent, period, toMinor(500));
      return { c, limit, proj, sug };
    });
  const flexProj = rows.reduce((s, r) => s + r.proj, 0),
    flexLimit = rows.reduce((s, r) => s + r.limit, 0),
    over = rows.filter((r) => r.proj > r.limit).length;
  const pace = model.flexSpent / Math.max(1, period.daysElapsed);
  const leftover = Math.max(0, Math.round(model.safe - pace * period.daysRemaining));

  const n = (v: string) => Math.min(100, Math.max(0, parseInt(v, 10) || 0));
  const placed = n(form.carry) + n(form.savings) + goals.reduce((s, g) => s + n(form.goals[g.id] ?? ""), 0);
  const rule: Rule = {
    carry: n(form.carry) * 100,
    savings: n(form.savings) * 100,
    goals: goals
      .filter((g) => n(form.goals[g.id] ?? "") > 0)
      .map((g) => ({ goal_id: g.id, share: n(form.goals[g.id]) * 100 })),
  };
  const est = rolloverParts(leftover, placed === 100 ? rule : CARRY_ALL, live);
  const estOf = (key: string) =>
    placed !== 100
      ? null
      : key === "carry"
        ? est.carried
        : key === "savings"
          ? est.saved
          : (est.goals.find((g) => g.goal_id === key)?.amount ?? 0);
  const allInto = (key: string) =>
    set({
      carry: key === "carry" ? "100" : "0",
      savings: key === "savings" ? "100" : "0",
      goals: Object.fromEntries(goals.map((g) => [g.id, g.id === key ? "100" : "0"])),
    });

  const submit = () => {
    if (placed < 100) return setError(`Place the last ${100 - placed}% before saving.`);
    if (placed > 100) return setError(`That’s ${placed - 100}% too much. The parts add up to the whole leftover.`);
    const limits = rows
      .filter((r) => r.sug !== null && form.limits[r.c.id])
      .map((r) => ({ category_id: r.c.id, monthly_limit: r.sug! }));
    const db = createClient();
    const row = { user_id: ctx.userId, cycle_end: period.endStr, rule, limits };
    const said = [
      rule.carry ? `${rule.carry / 100}% carries over` : "",
      rule.savings ? `${rule.savings / 100}% to savings` : "",
      rule.goals?.length ? `${rule.goals.reduce((s, g) => s + g.share, 0) / 100}% to goals` : "",
      limits.length ? `${limits.length} limit${limits.length === 1 ? "" : "s"} updated` : "",
    ].filter(Boolean);
    save(
      () => db.from("cycle_reviews").upsert(row, { onConflict: "user_id,cycle_end" }),
      async () => {
        onClose();
        await ctx.saved(`${next} is set up · ${said.join(" · ")}`, () =>
          own
            ? db
                .from("cycle_reviews")
                .upsert({ ...row, rule: own.rule, limits: own.limits }, { onConflict: "user_id,cycle_end" })
            : db.from("cycle_reviews").delete().eq("user_id", ctx.userId).eq("cycle_end", period.endStr),
        );
      },
    );
  };

  const placeRow = (key: string, label: string, sub: string, value: string, onChange: (v: string) => void) => {
    const e = estOf(key);
    return (
      <div key={key} className="-mt-px flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-3.5 py-3">
        <div className="flex min-w-0 flex-[1_1_160px] flex-col">
          <span className="truncate font-semibold">{label}</span>
          <span className="tabular text-xs text-muted">
            {e !== null && leftover > 0 ? `About ${inr(e)} · ${sub}` : sub}
          </span>
        </div>
        <button
          type="button"
          onClick={() => allInto(key)}
          aria-label={`Put all of the leftover: ${label}`}
          className="h-8 cursor-pointer rounded-full border border-line-2 bg-transparent px-2.5 text-xs font-semibold whitespace-nowrap hover:border-ink-2"
        >
          All here
        </button>
        <span className="flex items-center gap-1">
          <input
            inputMode="numeric"
            aria-label={`${label}, percent of the leftover`}
            value={value}
            placeholder="0"
            onChange={(ev) => onChange(ev.target.value.replace(/\D/g, "").slice(0, 3))}
            className={PCT_INPUT}
          />
          <span className="text-muted">%</span>
        </span>
      </div>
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
              inr(flexProj),
              `projected, of ${inr(flexLimit)}`,
              flexProj > flexLimit ? "var(--danger)" : "var(--muted)",
            ],
            ["Leftover", inr(leftover), leftover ? "about, at payday" : "nothing left over", "var(--muted)"],
            ["Over limit", String(over), over === 1 ? "category" : "categories", over ? "var(--warn)" : "var(--muted)"],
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
                {r.proj > r.limit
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
        <span className="text-[13px] text-pretty text-ink-2">
          Whatever is left at payday is placed like this, all of it. If nothing is left, nothing moves.
        </span>
        <div className="flex flex-col rounded-[14px] border border-line">
          {placeRow("carry", "Carry to next cycle", "added to safe to spend", form.carry, (v) => set({ carry: v }))}
          {placeRow("savings", "Move to savings", "counted as extra savings", form.savings, (v) => set({ savings: v }))}
          {goals.map((g) =>
            placeRow(g.id, `Add to ${g.name}`, "a transfer to this goal", form.goals[g.id] ?? "", (v) =>
              set({ goals: { ...form.goals, [g.id]: v } }),
            ),
          )}
          <div
            role="status"
            aria-live="polite"
            className="tabular flex justify-between gap-3 border-t border-line-2 px-3.5 py-3 text-sm font-bold"
          >
            <span className="text-ink-2">Left to place</span>
            <span
              style={{
                color: placed === 100 ? "var(--lime-text)" : placed < 100 ? "var(--ink-2)" : "var(--danger)",
              }}
            >
              {placed === 100 ? "All placed" : placed < 100 ? `${100 - placed}% left` : `${placed - 100}% too much`}
            </span>
          </div>
        </div>
      </div>
      <p className="m-0 text-[13px] text-pretty text-muted">
        Nothing changes until you start the next cycle at payday. The split is applied to what’s actually left then, and
        you can undo this straight after.
      </p>
    </Dialog>
  );
}
