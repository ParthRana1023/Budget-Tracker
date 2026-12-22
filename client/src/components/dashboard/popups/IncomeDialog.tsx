"use client";

// Record income (design handoff, Popups; v5 §8): Salary or Other income, always received.

import { useMemo } from "react";
import { createClient } from "@/utils/supabase/client";
import { cycleDayOf, cycleKeyFor, nextCycleOffer, shortDate } from "@/lib/cycle.mjs";
import { inr } from "@/lib/money.mjs";
import { peopleItems } from "@/lib/people.mjs";
import { recurringStatus } from "@/lib/recurringStatus.mjs";
import Dialog from "../../ui/Dialog";
import type { PopupContext } from "./context";
import { useKeyboardInset } from "../../ui/useKeyboardInset";
import {
  AddTabs,
  AmountField,
  DateField,
  DueDayField,
  FIELD,
  Labeled,
  paise,
  Preview,
  safeAfterPreview,
  SAVE_FAILED,
  Suggestions,
  Switch,
  SwitchRow,
  toField,
  type PreviewProps,
  useForeign,
  usePopupForm,
  CASH_WHOLE,
  notWhole,
} from "./parts";
import { CurrencyChip, CurrencyList, RateLine } from "./currency";

type IncomeType = "salary" | "other";
export type BankCredit = { id: string; payee: string | null; date: string; currency: string; reimburse: boolean };
const TYPES: Array<[IncomeType, string, string]> = [
  ["salary", "Salary", "Monthly salary"],
  ["other", "Other income", "Freelance payment"],
];

export default function IncomeDialog({
  ctx,
  typed = "",
  draft,
  receivedInCash = false,
  onClose,
  onSwitch,
}: {
  ctx: PopupContext;
  /** The amount as typed, carried over from the Expense tab. */
  typed?: string;
  /** A bank SMS credit (v10): name and date to start with, and the draft to mark logged. */
  draft?: BankCredit;
  receivedInCash?: boolean;
  onClose: () => void;
  /** Opened from Add: the sheet shows Expense | Income tabs; switching passes the typed amount. */
  onSwitch?: (typed: string) => void;
}) {
  const { model, today, period } = ctx;
  const reimburse = !!draft?.reimburse;
  const keyboardOpen = useKeyboardInset() > 0;
  const { form, set, dirty, error, setError, busy, save } = usePopupForm({
    amount: typed,
    type: (draft || receivedInCash ? "other" : "salary") as IncomeType,
    name: draft?.payee ?? "",
    note: "",
    reimbursement: "",
    date: draft?.date ?? today,
    repeat: false,
    day: "",
    itemId: null as string | null,
    early: false,
    cash: receivedInCash,
  });
  // Income can be typed in another currency (saved in base at this cycle's rate).
  const fx = useForeign(period.startStr, null, draft?.currency);
  const inBase = fx.toBase(form.amount);
  const amount = fx.foreign ? inBase.amount : paise(form.amount);
  const openShares = useMemo(
    () =>
      reimburse
        ? peopleItems(ctx.transactions.filter((entry) => entry.date <= form.date)).filter(
            (share) => share.kind === "owed" && share.tx.type === "expense" && share.left > 0,
          )
        : [],
    [reimburse, ctx.transactions, form.date],
  );
  const share = openShares.find((item) => item.id === form.reimbursement);
  // Income 1-5 days before payday can count toward the next cycle (counts_from).
  const offer: string | null = nextCycleOffer(form.date, ctx.schedule);
  const early = form.early && !!offer;
  const daysBefore = offer ? cycleDayOf(offer, { startStr: form.date }) - 1 : 0;

  const statusCtx = { cycleTransactions: model.cycleTransactions, period, today };
  const suggestions = ctx.recurringItems
    .filter((r) => r.type === "income" && r.active)
    .map((r) => {
      const recorded = recurringStatus(r, statusCtx).key === "recorded";
      return {
        id: r.id,
        name: r.name,
        amount: Number(r.amount),
        recorded,
        when: recorded ? "recorded this month" : r.day_of_month ? `day ${r.day_of_month}` : "no fixed day",
      };
    });
  const pick = (id: string) => {
    if (form.itemId === id) return set({ itemId: null });
    const r = ctx.recurringItems.find((x) => x.id === id)!;
    set({
      itemId: id,
      amount: toField(Number(r.amount)),
      // Variable pay is gone (v5 §8); old schedules saved as it count as other income.
      type: r.income_type === "salary" ? "salary" : "other",
      name: r.name,
      date: today,
      repeat: false,
    });
  };
  const stop = (id: string) =>
    save(
      () => createClient().from("recurring_items").update({ active: false }).eq("id", id),
      async () => {
        const r = ctx.recurringItems.find((x) => x.id === id)!;
        await ctx.saved(`${r.name} stopped repeating · past entries kept`, () =>
          createClient().from("recurring_items").update({ active: true }).eq("id", id),
        );
      },
    );

  let preview: PreviewProps;
  if (reimburse) {
    preview = { label: "Safe to spend now", value: inr(model.safe), line: "A reimbursement settles an expense share" };
  } else if (amount > 0 && early) {
    preview = {
      label: `Counts from ${shortDate(offer!)}`,
      value: `+${inr(amount)}`,
      line: "added to next cycle’s income",
      sub: `safe to spend stays ${inr(model.safe)}`,
    };
  } else if (amount > 0) {
    preview = safeAfterPreview(
      ctx.previewSafe([{ type: "income", amount, date: form.date }]),
      model.safe,
      period.daysRemaining,
      model.savingsTarget,
    );
    preview.sub = `+${inr(amount)}`;
  } else {
    preview = { label: "Safe to spend now", value: inr(model.safe), line: "income adds to it once saved" };
  }

  const submit = () => {
    if (!fx.rateOk) return setError("Enter the exchange rate for this cycle.");
    if (amount <= 0) return setError(`Enter an amount above ${inr(0)}.`);
    if (ctx.cash && form.cash && notWhole(amount)) return setError(CASH_WHOLE);
    const name = form.name.trim() || TYPES.find(([k]) => k === form.type)![1];
    const supabase = createClient();
    if (form.date < ctx.earliest || form.date > today)
      return setError("Received income needs a date from last cycle’s first day up to today.");
    const day = form.day ? +form.day : null;
    if (form.repeat && day !== null && !(day >= 1 && day <= 28))
      return setError("Pick a day from 1 to 28, or leave it blank.");
    const viaRecurring = !!form.itemId || form.repeat;
    const countsFrom = early ? offer : null;
    if (draft) {
      if (reimburse && !share) return setError("Choose an expense and the person who paid you back.");
      if (share && amount > share.left) return setError(`Only ${inr(share.left)} is left on this share.`);
      return save(
        () =>
          supabase.rpc("confirm_bank_credit", {
            p_draft: draft.id,
            p_entry: {
              amount,
              date: form.date,
              payee: form.name.trim() || null,
              note: form.note.trim() || null,
              name,
              income_type: form.type,
              counts_from: countsFrom,
              item_id: form.itemId,
              repeat: form.repeat,
              day: form.itemId ? null : day,
              cycle_key: cycleKeyFor(countsFrom ?? form.date, ctx.schedule),
              repays: share?.tx.id ?? null,
              person: share?.name ?? null,
              ...inBase.original,
            },
          }),
        async (txId) => {
          onClose();
          await ctx.saved(
            share ? `Recorded ${inr(amount)} from ${share.name}` : `Recorded ${inr(amount)} in income`,
            typeof txId === "string"
              ? () => supabase.rpc("undo_bank_credit", { p_draft: draft.id, p_transaction: txId })
              : undefined,
          );
        },
      );
    }
    save(
      async () => {
        const r = await (viaRecurring
          ? supabase.rpc("record_entry_with_recurring", {
              p_type: "income",
              p_amount: amount,
              p_date: form.date,
              p_category_id: null,
              p_note: name,
              p_item_id: form.itemId,
              p_make_recurring: !form.itemId,
              p_day: form.itemId ? null : day,
              p_income_type: form.type,
              p_cycle_key: cycleKeyFor(countsFrom ?? form.date, ctx.schedule),
              p_counts_from: countsFrom,
            })
          : supabase.rpc("record_received_income", {
              p_name: name,
              p_amount: amount,
              p_date: form.date,
              p_type: form.type,
              p_counts_from: countsFrom,
            }));
        // The income RPCs take base amounts; keep what was typed on the new entry. Cash income
        // (v6 §5) goes into cash in hand, not the bank.
        const cash = !!ctx.cash && form.cash;
        if (!r.error && (fx.foreign || cash) && typeof r.data === "string") {
          const u = await supabase
            .from("transactions")
            .update({ ...(fx.foreign && inBase.original), ...(cash && { payment_method: "cash" }) })
            .eq("id", r.data);
          if (u.error) return { error: u.error, data: r.data };
        }
        return r;
      },
      async (txId) => {
        onClose();
        // The income row and its transaction are linked; deleting the transaction removes both.
        const undo = typeof txId === "string" ? () => supabase.from("transactions").delete().eq("id", txId) : undefined;
        await ctx.saved(
          countsFrom
            ? `Added ${inr(amount)} · counts toward the cycle starting ${shortDate(countsFrom)}`
            : `Added ${inr(amount)} to this cycle’s income${form.repeat && !form.itemId ? " · repeats monthly" : ""}`,
          undo,
        );
      },
    );
  };

  const month = new Date(`${today}T12:00:00`).toLocaleDateString("en-GB", { month: "long" });
  return (
    <Dialog
      open
      main
      onClose={onClose}
      eyebrow={reimburse ? "Bank messages" : `Income · ${month} cycle`}
      title={reimburse ? "Link reimbursement" : "Record income"}
      dirty={dirty}
      error={error}
      onSubmit={submit}
      busy={busy}
      submitLabel={
        busy ? "Saving…" : error === SAVE_FAILED ? "Try again" : amount > 0 ? `Save ${inr(amount)}` : "Save income"
      }
      sheetHeader={onSwitch && <AddTabs current="income" onSwitch={() => onSwitch(form.amount)} />}
    >
      {!reimburse && !keyboardOpen && (
        <Suggestions items={suggestions} selected={form.itemId} onPick={pick} onStop={stop} />
      )}
      <AmountField
        id="in-amt"
        value={form.amount}
        onChange={(v) => set({ amount: v })}
        currency={fx.currency}
        chip={<CurrencyChip currency={fx.currency} open={fx.listOpen} onToggle={() => fx.setListOpen(!fx.listOpen)} />}
      >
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
        <RateLine fx={fx} typed={form.amount} cycleStart={period.startStr} ownRate id="in" />
      </AmountField>
      {!reimburse && (
        <div className="flex flex-col gap-2.5">
          <span className="eyebrow">Type</span>
          <div
            role="radiogroup"
            aria-label="Income type"
            className="flex gap-0.5 rounded-full border border-line p-[3px]"
          >
            {TYPES.map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={form.type === k}
                onClick={() => set({ type: k })}
                className="min-h-[38px] min-w-0 flex-1 cursor-pointer rounded-full border-0 px-2 py-1 text-[13px] leading-[1.2] font-semibold transition-colors duration-200"
                style={{
                  background: form.type === k ? "var(--ink)" : "transparent",
                  color: form.type === k ? "var(--bg)" : "var(--muted)",
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      <Labeled id="in-name" label={reimburse ? "Received from" : draft ? "Payee" : "Source"} optional>
        <input
          id="in-name"
          type="text"
          placeholder={TYPES.find(([k]) => k === form.type)![2]}
          value={form.name}
          onChange={(e) => set({ name: e.target.value })}
          className={FIELD}
        />
      </Labeled>
      {draft && (
        <Labeled id="in-note" label="Note" optional>
          <input
            id="in-note"
            type="text"
            value={form.note}
            onChange={(e) => set({ note: e.target.value })}
            className={FIELD}
          />
        </Labeled>
      )}
      {reimburse && (
        <Labeled id="in-reimbursement" label="Expense to reimburse">
          <select
            id="in-reimbursement"
            value={form.reimbursement}
            onChange={(e) => set({ reimbursement: e.target.value })}
            className={FIELD}
          >
            <option value="">
              {openShares.length ? "Choose an expense" : "No expenses with an outstanding share"}
            </option>
            {openShares.map((item) => (
              <option value={item.id} key={item.id}>
                {item.name} · {item.note || item.tx.payee || "Expense"} · {shortDate(item.date)} · {inr(item.left)} left
              </option>
            ))}
          </select>
        </Labeled>
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] items-end gap-3.5">
        <DateField ctx={ctx} id="in-date" label="Received on" value={form.date} onChange={(date) => set({ date })} />
        {!reimburse && !form.itemId && (
          <div className="flex min-h-12 items-center gap-3 rounded-xl border border-line py-1.5 pr-2 pl-3.5">
            <span className="flex-1 text-sm font-semibold">Repeat every month</span>
            <Switch on={form.repeat} onToggle={() => set({ repeat: !form.repeat })} label="Repeat every month" />
          </div>
        )}
      </div>
      {!reimburse && !form.itemId && (
        <div
          className="-mt-3 grid transition-[grid-template-rows] duration-300 ease-soft"
          style={{ gridTemplateRows: form.repeat ? "1fr" : "0fr" }}
        >
          <div className="overflow-hidden">
            <DueDayField id="in-day" value={form.day} onChange={(v) => set({ day: v })} />
          </div>
        </div>
      )}
      {!reimburse && offer && (
        <SwitchRow
          title={`Count toward the cycle starting ${shortDate(offer)}`}
          sub={`This arrived ${daysBefore} day${daysBefore === 1 ? "" : "s"} before payday. Turn this on if it’s meant for next month: it stays out of this cycle’s safe to spend and is counted from ${shortDate(offer)}.`}
          on={form.early}
          onToggle={() => set({ early: !form.early })}
        />
      )}
      {!draft && ctx.cash && (
        <SwitchRow
          title="Received in cash"
          sub="Adds to cash in hand instead of your bank balance."
          on={form.cash}
          onToggle={() => set({ cash: !form.cash })}
        />
      )}
      <Preview {...preview} />
    </Dialog>
  );
}
