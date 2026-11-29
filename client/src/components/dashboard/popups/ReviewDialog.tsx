"use client";

// "Review {Month}" (handoff v4 §8 and v4.1 C): how the cycle is going, limit suggestions for the
// next one (unticked), and how this cycle's leftover is placed at payday: carry it all, save it all,
// or split it (carry + savings + goals = 100%). Nothing changes now; the payday job applies it to
// what's actually left then (lib/rollover.mjs, functions/cycle-rollover).

import { ShieldCheck, X } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { inr, toMinor } from "@/lib/money.mjs";
import { addDaysStr, shortDate } from "@/lib/cycle.mjs";
import { CARRY_ALL, projectedSpend, suggestLimit, type Rule } from "@/lib/rollover.mjs";
import Dialog from "../../ui/Dialog";
import type { PopupContext } from "./context";
import { SAVE_FAILED, usePopupForm } from "./parts";

export type Review = { cycle_end: string; rule: Rule; limits: Array<{ category_id: string; monthly_limit: number }> };
export const monthName = (date: string) => new Date(`${date}T12:00:00`).toLocaleString("en-GB", { month: "long" });

const PCT_INPUT =
  "tabular h-10 w-[84px] rounded-[10px] border border-line-2 bg-tile px-2.5 text-right text-[15px] font-semibold text-ink outline-none focus:border-lime focus-visible:outline-none";
const RADIO =
  "flex min-w-0 cursor-pointer flex-col gap-0.5 rounded-xl border px-3.5 py-3 text-left transition-[border-color,background] duration-200";
const radioStyle = (on: boolean) => ({
  borderColor: on ? "var(--lime)" : "var(--line)",
  background: on ? "var(--lime-soft)" : "transparent",
  boxShadow: on ? "inset 0 0 0 1px var(--lime)" : "none",
});

export default function ReviewDialog({
  ctx,
  own,
  last,
  live,
  onClose,
}: {
  ctx: PopupContext;
  /** This cycle's review, if one was saved; else the last one's choice is the starting point. */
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
  const startCarry = start.carry ?? 0,
    startSave = (start.savings ?? 0) + lost;
  const { form, set, dirty, error, setError, busy, save } = usePopupForm({
    mode: (startCarry === 10000 ? "carry" : startSave === 10000 ? "save" : "split") as "carry" | "save" | "split",
    carry: pct(startCarry),
    savings: pct(startSave),
    goals: Object.fromEntries(goals.map((g) => [g.id, startShares[g.id] ? pct(startShares[g.id]) : ""])) as Record<
      string,
      string
    >,
    chosen: goals.filter((g) => startShares[g.id] > 0).map((g) => g.id),
    adding: false,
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
  const chosen = goals.filter((g) => form.chosen.includes(g.id));
  const spare = goals.filter((g) => !form.chosen.includes(g.id));
  const placed = n(form.carry) + n(form.savings) + chosen.reduce((s, g) => s + n(form.goals[g.id] ?? ""), 0);
  const rule: Rule =
    form.mode === "carry"
      ? CARRY_ALL
      : form.mode === "save"
        ? { carry: 0, savings: 10000, goals: [] }
        : {
            carry: n(form.carry) * 100,
            savings: n(form.savings) * 100,
            goals: chosen
              .filter((g) => n(form.goals[g.id] ?? "") > 0)
              .map((g) => ({ goal_id: g.id, share: n(form.goals[g.id]) * 100 })),
          };
  const share = (v: string) => Math.round((leftover * n(v)) / 100);

  const submit = () => {
    if (form.mode === "split" && placed < 100) return setError(`Place the last ${100 - placed}% before saving.`);
    if (form.mode === "split" && placed > 100)
      return setError(`That’s ${placed - 100}% too much. Bring it down to 100%.`);
    const limits = rows
      .filter((r) => r.sug !== null && form.limits[r.c.id])
      .map((r) => ({ category_id: r.c.id, monthly_limit: r.sug! }));
    const db = createClient();
    const row = { user_id: ctx.userId, cycle_end: period.endStr, rule, limits };
    const said = limits.length
      ? `your leftover choice and ${limits.length} limit${limits.length === 1 ? "" : "s"} are saved`
      : "your leftover choice is saved";
    save(
      () => db.from("cycle_reviews").upsert(row, { onConflict: "user_id,cycle_end" }),
      async () => {
        onClose();
        await ctx.saved(`${next} is set up · ${said}`, () =>
          own
            ? db
                .from("cycle_reviews")
                .upsert({ ...row, rule: own.rule, limits: own.limits }, { onConflict: "user_id,cycle_end" })
            : db.from("cycle_reviews").delete().eq("user_id", ctx.userId).eq("cycle_end", period.endStr),
        );
      },
    );
  };

  const splitRow = (
    key: string,
    label: string,
    value: string,
    onChange: (v: string) => void,
    onRemove?: () => void,
  ) => (
    <div key={key} className="-mt-px flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-3.5 py-3">
      <span className="flex min-w-0 flex-[1_1_150px] items-center gap-1.5 font-semibold">
        <span className="truncate">{label}</span>
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${label}`}
            className="flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-muted hover:text-ink"
          >
            <X size={14} aria-hidden />
          </button>
        )}
      </span>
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
      <span className="tabular min-w-[88px] text-right font-serif text-2xl leading-none">{inr(share(value))}</span>
    </div>
  );
  const choices = [
    ["carry", `Carry it all to ${next}`, `${inr(leftover)} into safe to spend`],
    ["save", "Save it all", `${inr(leftover)} to savings`],
    ["split", "Split it", "Share it by percentage"],
  ] as const;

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
        {leftover > 0 ? (
          <>
            <span className="tabular font-serif text-[28px] leading-[1.1]">About {inr(leftover)} left by payday</span>
            <span className="text-[13px] text-pretty text-muted">A projection. The real amount is used at payday.</span>
            <div
              role="radiogroup"
              aria-label="Your leftover"
              className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,170px),1fr))] gap-2"
            >
              {choices.map(([k, label, sub]) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={form.mode === k}
                  onClick={() => set({ mode: k })}
                  className={RADIO}
                  style={radioStyle(form.mode === k)}
                >
                  <span className="text-sm font-semibold">{label}</span>
                  <span className="tabular text-[13px] text-muted">{sub}</span>
                </button>
              ))}
            </div>
            {form.mode === "split" && (
              <div className="flex flex-col rounded-[14px] border border-line">
                {splitRow("carry", "Next cycle’s safe to spend", form.carry, (v) => set({ carry: v }))}
                {splitRow("savings", "Savings", form.savings, (v) => set({ savings: v }))}
                {chosen.map((g) =>
                  splitRow(
                    g.id,
                    g.name,
                    form.goals[g.id] ?? "",
                    (v) => set({ goals: { ...form.goals, [g.id]: v } }),
                    () => set({ chosen: form.chosen.filter((x) => x !== g.id), goals: { ...form.goals, [g.id]: "" } }),
                  ),
                )}
                {spare.length > 0 && (
                  <div className="-mt-px flex flex-wrap items-center gap-2 border-t border-line px-3.5 py-3">
                    {form.adding ? (
                      spare.map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => set({ chosen: [...form.chosen, g.id], adding: false })}
                          className="h-8 cursor-pointer rounded-full border border-line-2 bg-transparent px-3 text-[13px] font-semibold hover:border-ink-2"
                        >
                          {g.name}
                        </button>
                      ))
                    ) : (
                      <button
                        type="button"
                        onClick={() => set({ adding: true })}
                        className="h-8 cursor-pointer rounded-full border border-dashed border-line-2 bg-transparent px-3 text-[13px] font-semibold hover:border-ink-2"
                      >
                        + Add a goal
                      </button>
                    )}
                  </div>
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
                    {placed === 100
                      ? "All placed"
                      : placed < 100
                        ? `${100 - placed}% left`
                        : `${placed - 100}% too much`}
                  </span>
                </div>
              </div>
            )}
            <div className="flex items-start gap-2.5 rounded-xl border border-line px-3.5 py-3 text-[13px] text-pretty text-ink-2">
              <ShieldCheck size={16} aria-hidden className="mt-px flex-none text-lime-text" />
              <span>
                We use these shares on the real leftover at payday. Next time we’ll use the same choice unless you
                change it.
              </span>
            </div>
          </>
        ) : (
          <p className="m-0 text-sm text-pretty text-ink-2">
            Nothing left over this cycle, so nothing carries. Your choice is kept for next time.
          </p>
        )}
      </div>
      <p className="m-0 text-[13px] text-pretty text-muted">
        Nothing changes until payday, and you can undo it straight after.
      </p>
    </Dialog>
  );
}
