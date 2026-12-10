"use client";

import { useState } from "react";

// Edit recurring item (design handoff, Popups).

import { createClient } from "@/utils/supabase/client";
import { cleanTyped, inr, showTyped, toMajor } from "@/lib/money.mjs";
import Dialog from "../../ui/Dialog";
import type { RecurringItem } from "../types";
import type { PopupContext } from "./context";
import CardBox from "./CardBox";
import {
  CASH_WHOLE,
  FIELD,
  Labeled,
  notWhole,
  MethodPicker,
  SAVE_FAILED,
  SwitchRow,
  cleanDay,
  toField,
  useForeign,
  usePopupForm,
} from "./parts";
import { CurrencyChip, CurrencyList, RateLine } from "./currency";
import PeopleSplit, { splitFrom, splitState } from "../PeopleSplit";
import { cycleKeyFor } from "@/lib/cycle.mjs";
import { peopleItems, peopleList, shareFor, type RecSplit } from "@/lib/people.mjs";
import { YOU } from "@/lib/trips.mjs";

const DIRS = [
  ["me", "I pay the bill"],
  ["them", "Someone else pays"],
] as const;

export default function RecurringDialog({
  ctx,
  item,
  onClose,
}: {
  ctx: PopupContext;
  item: RecurringItem;
  onClose: () => void;
}) {
  const [cardMissing, setCardMissing] = useState(false);
  const cur = cycleKeyFor(ctx.today, ctx.schedule);
  const sp0 = item.split ?? null;
  // An ended split shows as off; turning it on again starts it afresh.
  const live0 = !!sp0 && !(sp0.end && sp0.end <= cur);
  const base0 = sp0 ? shareFor(sp0, cur) : null;
  const { form, set, dirty, error, setError, busy, save } = usePopupForm({
    name: item.name,
    // A foreign bill is edited in its own currency; its base amount follows each cycle's rate.
    amount: item.original_currency
      ? String(toMajor(Number(item.original_amount), item.original_currency))
      : toField(Number(item.amount)),
    day: item.day_of_month ? String(item.day_of_month) : "",
    method: item.payment_method ?? null,
    cardId: item.card_id ?? ctx.cards.find((c) => !c.archived_at)?.id ?? null,
    splitOn: live0,
    dir: (sp0?.dir ?? "me") as RecSplit["dir"],
    people: peopleList({ items: peopleItems(ctx.transactions), rules: [item] }).map((p) => p.name),
    owed: splitFrom(
      base0
        ? {
            amount: Number(item.amount),
            shares: base0.shares,
            split_mode: sp0!.mode ?? "equal",
            split_ratios: sp0!.ratios ?? null,
          }
        : undefined,
    ),
  });
  const isExpense = item.type === "expense";
  const them = form.dir === "them";
  const fx = useForeign(
    ctx.period.startStr,
    item.original_currency
      ? { currency: item.original_currency, rate: Number(item.fx_rate), date: item.fx_date ?? null }
      : null,
  );

  const billAmount = fx.toBase(form.amount).amount;
  const owed = splitState(form.owed, billAmount);
  const payer = owed.picked[0] ?? "They";
  const splitNote = them
    ? `${payer} pays the bill. Your share is added to what you owe ${owed.picked[0] ?? "them"} each month and counts against safe to spend. If it’s unpaid 7 days after it’s due, you get a reminder, then once a month until it’s paid.`
    : `Each time it’s recorded, their share is added on People and only yours counts against safe to spend.${form.day ? "" : " With no set day, you check the split each time you record it."} If a share is unpaid 7 days after it’s due, you get a reminder, then once a month until it’s paid.`;

  /** The split to save, or an error. Shares set here apply from the next time it's recorded. */
  const nextSplit = (amount: number): RecSplit | null | string => {
    if (!isExpense) return null;
    if (!form.splitOn)
      // Turned off: stop it from this cycle (past entries keep theirs); never recorded split: drop it.
      return live0 ? (sp0!.start >= cur ? null : { ...sp0!, end: cur }) : (sp0 ?? null);
    const st = splitState(form.owed, amount);
    if (them && st.picked.length !== 1) return "Pick the one person who pays the bill.";
    if (st.problem) return st.problem;
    if (them && st.sp.mine <= 0) return "Your share has to be more than zero.";
    const p = st.picked[0];
    return {
      dir: form.dir,
      mode: form.owed.smode,
      ratios:
        form.owed.smode === "ratio"
          ? Object.fromEntries(form.owed.dests.map((k) => [k, parseFloat(form.owed.ratios?.[k] ?? "1") || 0]))
          : null,
      people: st.picked,
      shares: them ? (st.sp.shares[p] > 0 ? { [p]: st.sp.shares[p] } : {}) : st.sp.shares,
      mine: st.sp.mine,
      start: live0 ? sp0!.start : cur,
      end: live0 && sp0!.end && sp0!.end > cur ? sp0!.end : null,
      paused: live0 ? (sp0!.paused ?? []) : [],
      // These shares replace earlier changes; ones from a later cycle still apply then.
      changes: live0 ? (sp0!.changes ?? []).filter((c) => c.from > cur) : [],
    };
  };

  const submit = () => {
    const name = form.name.trim(),
      { amount, original } = fx.toBase(form.amount),
      day = form.day ? +form.day : null;
    if (!name) return setError("Give it a name.");
    if (!fx.rateOk) return setError("Enter the exchange rate for this cycle.");
    if (amount <= 0) return setError(`Enter an amount above ${inr(0)}.`);
    if (form.method === "cash" && notWhole(amount)) return setError(CASH_WHOLE);
    if (day !== null && !(day >= 1 && day <= 28)) return setError("Pick a day from 1 to 28, or leave it blank.");
    if (isExpense && form.method === "credit_card" && !form.cardId) return setCardMissing(true);
    const split = nextSplit(amount);
    if (typeof split === "string") return setError(split);
    const db = createClient();
    save(
      () =>
        db
          .from("recurring_items")
          .update({
            name,
            amount,
            day_of_month: day,
            ...original,
            ...(isExpense && {
              payment_method: form.method,
              card_id: form.method === "credit_card" ? form.cardId : null,
              split,
            }),
          })
          .eq("id", item.id),
      async () => {
        onClose();
        await ctx.saved(`${name} updated`, () =>
          db
            .from("recurring_items")
            .update({
              name: item.name,
              amount: item.amount,
              day_of_month: item.day_of_month,
              payment_method: item.payment_method ?? null,
              card_id: item.card_id ?? null,
              original_amount: item.original_amount ?? null,
              original_currency: item.original_currency ?? null,
              fx_rate: item.fx_rate ?? null,
              fx_date: item.fx_date ?? null,
              ...(isExpense && { split: item.split ?? null }),
            })
            .eq("id", item.id),
        );
      },
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow="Repeats every month"
      title="Edit recurring item"
      dirty={dirty}
      error={error}
      onSubmit={submit}
      busy={busy}
      submitLabel={busy ? "Saving…" : error === SAVE_FAILED ? "Try again" : "Save changes"}
    >
      <Labeled id="ru-name" label="Name">
        <input
          id="ru-name"
          type="text"
          data-autofocus
          value={form.name}
          onChange={(e) => set({ name: e.target.value })}
          className={FIELD}
        />
      </Labeled>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-3.5">
        <Labeled id="ru-amt" label="Amount">
          <div className="flex gap-2">
            <input
              id="ru-amt"
              type="text"
              inputMode="decimal"
              value={showTyped(form.amount)}
              onChange={(e) => set({ amount: cleanTyped(e.target.value, undefined, fx.currency) })}
              className={`${FIELD} tabular`}
            />
            <CurrencyChip
              size={48}
              currency={fx.currency}
              open={fx.listOpen}
              onToggle={() => fx.setListOpen(!fx.listOpen)}
            />
          </div>
        </Labeled>
        <Labeled id="ru-day" label="Day (1–28)" optional>
          <input
            id="ru-day"
            type="text"
            inputMode="numeric"
            maxLength={2}
            placeholder="—"
            value={form.day}
            onChange={(e) => set({ day: cleanDay(e.target.value) })}
            className={FIELD}
          />
        </Labeled>
      </div>
      {fx.listOpen && (
        <CurrencyList
          value={fx.currency}
          onPick={(c) => {
            fx.setCurrency(c);
            set({ amount: "" });
          }}
          onClose={() => fx.setListOpen(false)}
        />
      )}
      {/* Bills are worked out again each cycle, so there's no "your own rate" here. */}
      <RateLine fx={fx} typed={form.amount} cycleStart={ctx.period.startStr} id="ru" />
      {isExpense && (
        <SwitchRow
          title="Split this every month"
          sub="With a flatmate, partner or anyone you share it with"
          on={form.splitOn}
          onToggle={() => set({ splitOn: !form.splitOn })}
        >
          <div className="flex flex-col gap-3 pt-3.5">
            <div
              role="radiogroup"
              aria-label="Who pays the bill"
              className="flex gap-0.5 rounded-full border border-line p-[3px]"
            >
              {DIRS.map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={form.dir === k}
                  onClick={() => set({ dir: k })}
                  className="min-h-9 min-w-0 flex-1 cursor-pointer rounded-full border-0 px-2 py-1 text-[13px] font-semibold transition-[background,color] duration-200"
                  style={{
                    background: form.dir === k ? "var(--ink)" : "transparent",
                    color: form.dir === k ? "var(--bg)" : "var(--muted)",
                  }}
                >
                  {l}
                </button>
              ))}
            </div>
            <PeopleSplit
              id="ru-split"
              amount={billAmount}
              people={form.people}
              value={form.owed}
              self={them ? "Add the person who pays the bill. You’re already included." : undefined}
              onChange={(c) => set({ ...(c.people && { people: c.people }), ...(c.value && { owed: c.value }) })}
              sub={(k) => (k === YOU ? (them ? "You owe this" : "Your share") : them ? "Pays the bill" : "Owes you")}
            />
            <span className="text-[13px] text-pretty text-muted">{splitNote}</span>
          </div>
        </SwitchRow>
      )}
      {isExpense && (
        <MethodPicker
          id="ru-method"
          label="Usually paid with"
          value={form.method}
          onChange={(method) => set({ method })}
          hint="Entries recorded from this item use it: Due notices, Record buttons and suggestions."
        />
      )}
      {isExpense && form.method === "credit_card" && (
        <CardBox
          ctx={ctx}
          id="ru-card"
          where="recurring"
          value={form.cardId}
          onChange={(cardId) => set({ cardId })}
          missing={cardMissing}
        />
      )}
      <span className="text-[13px] text-pretty text-muted">
        Changes apply from the next time it’s recorded. Past entries stay as they are.
      </span>
    </Dialog>
  );
}
