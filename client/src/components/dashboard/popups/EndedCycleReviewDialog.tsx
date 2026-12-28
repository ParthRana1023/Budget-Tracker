"use client";

import { buildCycleModel } from "@/lib/cycleModel.mjs";
import { shortDate } from "@/lib/cycle.mjs";
import { formatTrimmed, inr } from "@/lib/money.mjs";
import { CARRY, check, init, plan, SAVINGS } from "@/lib/moneySplit.mjs";
import { cycleFor, parseLocalDate } from "@/lib/periods.mjs";
import { createClient } from "@/utils/supabase/client";
import MoneySplit from "../../MoneySplit";
import Dialog from "../../ui/Dialog";
import type { PopupContext } from "./context";
import { SAVE_FAILED, usePopupForm } from "./parts";
import { monthName } from "./ReviewDialog";

export type PendingLeftover = { cycle_end: string; leftover: number; leftover_currency: string };

export default function EndedCycleReviewDialog({
  ctx,
  settings,
  pending,
  live,
  onClose,
  onAllocated,
}: {
  ctx: PopupContext;
  settings: Parameters<typeof buildCycleModel>[0]["settings"];
  pending: PendingLeftover;
  live: Set<string>;
  onClose: () => void;
  onAllocated: (applied: boolean) => Promise<void>;
}) {
  const { cycle_end: end, leftover_currency: currency } = pending;
  const total = Number(pending.leftover);
  const period = cycleFor(parseLocalDate(end), ctx.schedule);
  const model = buildCycleModel({ ...ctx, settings, period, today: end });
  const { form, set, error, setError, busy, save, dirty } = usePopupForm({ split: init("", [], { currency }) });
  const goals = ctx.goals.filter((g) => live.has(g.id));
  const amount = formatTrimmed(total, currency);

  const submit = () => {
    if (!form.split.mode) return setError("Choose where the leftover goes.");
    const why = check(form.split, total);
    if (why) return setError(why);
    const parts = plan(form.split, total);
    if (Object.values(parts).reduce((sum, part) => sum + part, 0) !== total)
      return setError(`Assign the full ${amount} before continuing.`);
    const toGoals = Object.entries(parts)
      .filter(([key, part]) => key.startsWith("g:") && part > 0)
      .map(([key, part]) => ({ goal_id: key.slice(2), amount: part }));
    if (toGoals.some((g) => !live.has(g.goal_id))) return setError("Choose a goal that can still take money.");
    void save(
      () =>
        createClient().rpc("allocate_cycle_leftover", {
          p_cycle_end: end,
          p_carry: parts[CARRY] ?? 0,
          p_savings: parts[SAVINGS] ?? 0,
          p_goals: toGoals,
        }),
      (applied) => onAllocated(applied === true),
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={`Cycle ended ${shortDate(end)}`}
      title={`Review ${monthName(period.startStr)}`}
      size="lg"
      dirty={dirty}
      error={error}
      onSubmit={submit}
      busy={busy}
      cancelLabel="Review later"
      submitLabel={busy ? "Moving…" : error === SAVE_FAILED ? "Try again" : "Move leftover"}
    >
      <dl className="grid grid-cols-2 gap-2.5">
        <div className="rounded-xl bg-tile-2 p-3.5">
          <dt className="eyebrow">Flexible spending</dt>
          <dd className="tabular font-serif text-[28px]">{inr(model.flexSpent)}</dd>
        </div>
        <div className="rounded-xl bg-tile-2 p-3.5">
          <dt className="eyebrow">Safe to Spend left</dt>
          <dd className="tabular font-serif text-[28px]">{amount}</dd>
        </div>
      </dl>
      <MoneySplit
        total={total}
        places={[
          { key: CARRY, card: "Carry it forward", sub: "Add it to this cycle’s Safe to Spend", label: "Safe to Spend" },
          { key: SAVINGS, card: "Save it all", sub: "Move it to savings", label: "Savings" },
        ]}
        goals={goals.map(({ id, name }) => ({ id, name }))}
        goalCard="A goal"
        value={form.split}
        onChange={(split) => set({ split })}
      />
    </Dialog>
  );
}
