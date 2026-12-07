"use client";

// Edit entry (design handoff, Popups): amount, category, date, note (+ payee, paid with), or delete.

import { rescaleSplit } from "@/lib/split.mjs";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { baseCurrency, cleanTyped, formatExact, inr, showTyped, toMajor, toMinor } from "@/lib/money.mjs";
import { convert } from "@/lib/fx.mjs";
import { dayLabel, shortDate } from "@/lib/cycle.mjs";
import Dialog from "../../ui/Dialog";
import type { Tx } from "../types";
import type { PopupContext } from "./context";
import CardBox from "./CardBox";
import {
  AmountField,
  DateField,
  FIELD,
  Labeled,
  MethodPicker,
  paise,
  Preview,
  safeAfterPreview,
  SAVE_FAILED,
  toField,
  usePopupForm,
  CASH_WHOLE,
  notWhole,
} from "./parts";
import { rateText } from "./currency";

const KIND = {
  income: "Income",
  savings_transfer: "Savings transfer",
  reserve_transfer: "Reserve",
  card_payment: "Card bill paid",
  cash_withdrawal: "Cash withdrawal",
  cash_correction: "Cash correction",
  repayment: "Paid back",
} as const;

export default function EditEntryDialog({
  ctx,
  entry,
  onClose,
}: {
  ctx: PopupContext;
  entry: Tx;
  onClose: () => void;
}) {
  const { model, today, period } = ctx;
  const isExpense = entry.type === "expense";
  const cur = entry.original_currency ?? null;
  const [cardMissing, setCardMissing] = useState(false);
  const { form, set, dirty, error, setError, busy, save } = usePopupForm({
    // A foreign entry is edited in what was typed; its rate stays the one it was saved with.
    amount: cur ? String(toMajor(Number(entry.original_amount), cur)) : toField(Number(entry.amount)),
    categoryId: entry.category_id ?? "",
    date: entry.date,
    note: entry.note ?? "",
    payee: entry.payee ?? "",
    method: entry.payment_method === "offset" ? null : (entry.payment_method ?? null),
    cardId: entry.card_id ?? ctx.cards.find((c) => !c.archived_at)?.id ?? null,
  });
  const cardId = form.method === "credit_card" ? form.cardId : null;
  const originalMinor = cur ? toMinor(parseFloat(form.amount) || 0, cur) : null;
  // A foreign entry's base amount follows the saved rate, unless typed over (bank fees).
  const [charged, setCharged] = useState("");
  const atRate = cur ? convert(originalMinor!, cur, Number(entry.fx_rate)) : 0;
  const amount = cur ? (charged ? paise(charged) : atRate) : paise(form.amount);
  const label = isExpense
    ? (model.byId.get(entry.category_id ?? "")?.name ?? entry.category?.name ?? "Uncategorised")
    : KIND[entry.type as keyof typeof KIND];
  // A split keeps its parts (rescaled to a new amount) until another category is picked.
  const keepsSplit = !!entry.split?.length && form.categoryId === (entry.category_id ?? "");
  const after = ctx.previewSafe(
    [
      {
        ...entry,
        amount,
        date: form.date,
        category_id: isExpense ? form.categoryId || null : entry.category_id,
        split: keepsSplit && amount > 0 ? rescaleSplit(entry.split!, amount) : null,
      },
    ],
    entry.id,
  );

  const restore = async () => {
    const db = createClient();
    const r = await db.rpc("update_financial_transaction", {
      p_transaction_id: entry.id,
      p_amount: Number(entry.amount),
      p_date: entry.date,
      p_category_id: entry.category_id,
      p_note: entry.note,
    });
    if (r.error || !isExpense) return r;
    return db
      .from("transactions")
      .update({
        payee: entry.payee ?? null,
        payment_method: entry.payment_method ?? null,
        card_id: entry.card_id ?? null,
        ...(cur && { original_amount: entry.original_amount }),
        ...(entry.split?.length && { split: entry.split }),
      })
      .eq("id", entry.id);
  };

  const submit = () => {
    if (amount <= 0) return setError(`Enter an amount above ${inr(0)}.`);
    if (form.method === "cash" && notWhole(amount)) return setError(CASH_WHOLE);
    if (form.date < ctx.earliest || form.date > today)
      return setError("Pick a date from last cycle’s first day up to today.");
    if (isExpense && form.method === "credit_card" && !cardId) return setCardMissing(true);
    const supabase = createClient();
    save(
      async () => {
        const r = await supabase.rpc("update_financial_transaction", {
          p_transaction_id: entry.id,
          p_amount: amount,
          p_date: form.date,
          p_category_id: isExpense ? form.categoryId || null : entry.category_id,
          p_note: form.note.trim() || entry.note,
        });
        const payee = form.payee.trim() || null;
        const unchanged =
          payee === (entry.payee ?? null) &&
          form.method === (entry.payment_method ?? null) &&
          cardId === (entry.card_id ?? null) &&
          originalMinor === (cur ? Number(entry.original_amount) : null);
        if (r.error || !isExpense || unchanged) return r;
        return supabase
          .from("transactions")
          .update({
            payee,
            payment_method: form.method,
            card_id: cardId,
            ...(cur && { original_amount: originalMinor }),
          })
          .eq("id", entry.id);
      },
      async () => {
        onClose();
        await ctx.saved("Entry updated", restore);
      },
    );
  };

  // Deleted at once, with Undo (handoff v4 §9). bulk_delete returns the entry with its linked rows
  // (income source, goal contribution), so restore_rows can put them all back. A recurring item stays.
  const remove = () => {
    const db = createClient();
    save(
      () => db.rpc("bulk_delete", { p_ids: [entry.id] }),
      async (snapshot) => {
        onClose();
        await ctx.saved(`Deleted ${entry.note || label}`, () => db.rpc("restore_rows", { p_rows: snapshot }));
      },
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={`${dayLabel(entry.date, today)} · ${label}`}
      title="Edit entry"
      dirty={dirty}
      error={error}
      onSubmit={submit}
      busy={busy}
      submitLabel={busy ? "Saving…" : error === SAVE_FAILED ? "Try again" : "Save changes"}
    >
      <AmountField id="ed-amt" value={form.amount} onChange={(v) => set({ amount: v })} currency={cur ?? undefined}>
        {cur && (
          <div className="flex flex-col gap-3 rounded-xl bg-tile-2 px-3.5 py-3">
            <span className="tabular text-sm">
              <span className="font-semibold">
                Paid {formatExact(originalMinor!, cur)} at {rateText(Number(entry.fx_rate), cur)}
              </span>
              <span className="text-muted"> · rate from {shortDate(entry.fx_date ?? entry.date)}</span>
            </span>
            <Labeled id="ed-charged" label={`Charged in ${baseCurrency()}`}>
              <input
                id="ed-charged"
                type="text"
                inputMode="decimal"
                placeholder={showTyped(toField(atRate))}
                value={showTyped(charged)}
                onChange={(e) => setCharged(cleanTyped(e.target.value))}
                className={`${FIELD} tabular`}
              />
            </Labeled>
            <span className="-mt-1.5 text-xs text-muted">Change it to match your bank statement, fees included.</span>
          </div>
        )}
      </AmountField>
      {isExpense && (
        <Labeled id="ed-cat" label="Category">
          <select
            id="ed-cat"
            value={form.categoryId}
            onChange={(e) => set({ categoryId: e.target.value })}
            className={FIELD}
          >
            {[...model.flex, ...model.fixed].map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.type === "flexible" ? "flexible" : "fixed"}
              </option>
            ))}
          </select>
          {!!entry.split?.length && (
            <span className="text-[13px] text-pretty text-muted">
              {keepsSplit
                ? `Split: ${rescaleSplit(entry.split, Math.max(amount, 0))
                    .map((x) => `${model.byId.get(x.category_id)?.name ?? "Uncategorised"} ${inr(x.amount)}`)
                    .join(" · ")}. Picking another category removes the split.`
                : "Saving moves all of it to this category and removes the split."}
            </span>
          )}
        </Labeled>
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-3.5">
        <DateField ctx={ctx} id="ed-date" label="Date" value={form.date} onChange={(date) => set({ date })} />
        <Labeled id="ed-note" label="Note">
          <input
            id="ed-note"
            type="text"
            value={form.note}
            onChange={(e) => set({ note: e.target.value })}
            className={FIELD}
          />
        </Labeled>
        {isExpense && (
          <Labeled id="ed-payee" label="Payee" optional>
            <input
              id="ed-payee"
              type="text"
              maxLength={120}
              value={form.payee}
              onChange={(e) => set({ payee: e.target.value })}
              className={FIELD}
            />
          </Labeled>
        )}
      </div>
      {isExpense && (
        <MethodPicker
          id="ed-method"
          value={form.method}
          onChange={(method) => set({ method })}
          hint="Tracking only: it doesn’t change any numbers."
        />
      )}
      {isExpense && form.method === "credit_card" && (
        <CardBox
          ctx={ctx}
          id="ed-card"
          where="entry"
          value={form.cardId}
          onChange={(cardId) => set({ cardId })}
          missing={cardMissing}
          exceptId={entry.id}
        />
      )}
      <button
        type="button"
        onClick={remove}
        disabled={busy}
        className="flex cursor-pointer items-center gap-2 self-start border-0 bg-transparent py-1 text-sm font-semibold text-danger disabled:opacity-60"
      >
        <Trash2 size={14} />
        Delete this entry
      </button>
      <Preview {...safeAfterPreview(after, model.safe, period.daysRemaining, model.savingsTarget)} />
    </Dialog>
  );
}
