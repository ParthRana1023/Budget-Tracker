"use client";

// Edit entry (design handoff, Popups): amount, category, date, note (+ payee, paid with), or delete.
// An everyday expense also has "Others owe me part of this" (handoff update), prefilled as saved.

import { rescaleSplit } from "@/lib/split.mjs";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { baseCurrency, cleanTyped, formatExact, inr, showTyped, toMajor, toMinor } from "@/lib/money.mjs";
import { convert } from "@/lib/fx.mjs";
import { dayLabel, shortDate } from "@/lib/cycle.mjs";
import { DEFAULT_PAYMENT_METHOD } from "@/lib/paymentMethods.mjs";
import Dialog from "../../ui/Dialog";
import type { Trip, Tx } from "../types";
import { backByTx, deleteArgs, EVERYDAY, owedBy, tiedExtras } from "@/lib/trips.mjs";
import { useExtraChoice } from "../ExtraChoice";
import PeopleSplit, {
  PaidBySplit,
  WhoPaid,
  payerSplitDetails,
  payerSplitFrom,
  splitFrom,
  splitState,
} from "../PeopleSplit";
import type { PopupContext } from "./context";
import CardBox from "./CardBox";
import {
  AmountField,
  DateField,
  SwitchRow,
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
  linkTrips = [],
  onLinkTrip,
  receiptTrips = [],
  onSplitReceipt,
}: {
  ctx: PopupContext;
  entry: Tx;
  onClose: () => void;
  linkTrips?: Trip[];
  onLinkTrip?: (trip: Trip) => void;
  receiptTrips?: Trip[];
  onSplitReceipt?: (tripId: string) => void;
}) {
  const { model, today, period } = ctx;
  const isExpense = entry.type === "expense";
  const cur = entry.original_currency ?? null;
  const [cardMissing, setCardMissing] = useState(false);
  const { choose, prompt } = useExtraChoice();
  const { form, set, dirty, error, setError, busy, save } = usePopupForm({
    // A foreign entry is edited in what was typed; its rate stays the one it was saved with.
    amount: cur ? String(toMajor(Number(entry.original_amount), cur)) : toField(Number(entry.amount)),
    categoryId: entry.category_id ?? "",
    date: entry.date,
    note: entry.note ?? "",
    payee: entry.payee ?? "",
    method:
      entry.payment_method === "offset" ? null : (entry.payment_method ?? (isExpense ? DEFAULT_PAYMENT_METHOD : null)),
    cardId: entry.card_id ?? ctx.cards.find((c) => !c.archived_at)?.id ?? null,
    owe: !!entry.shares && Object.keys(entry.shares).length > 0,
    other: !!entry.paid_by,
    payer: entry.paid_by ?? "",
    payerSplit: payerSplitFrom(entry),
    people: [
      ...new Set([
        ...(ctx.people ?? []).map((p) => p.name),
        ...Object.keys(entry.payer_split?.shares ?? {}),
        ...(entry.paid_by ? [entry.paid_by] : []),
        ...Object.keys(entry.shares ?? {}),
        ...owedBy(EVERYDAY as unknown as Trip, ctx.transactions)
          .filter((p) => p.left > 0)
          .map((p) => p.name),
      ]),
    ],
    // Edit prefills the saved shares as custom amounts.
    owed: splitFrom({ ...entry, split_mode: entry.shares ? "custom" : null }),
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
  // Not for trip expenses (the trip's own dialog), goal or reserve payments, or category splits.
  const canChoosePayer =
    isExpense &&
    !entry.trip_id &&
    !entry.from_goal &&
    !entry.from_reserve &&
    !entry.split?.length &&
    !entry.external_id?.startsWith("recurring:");
  const canOwe =
    !form.other && isExpense && !entry.trip_id && !entry.from_goal && !entry.from_reserve && !entry.split?.length;
  const payerWrite = canChoosePayer && (form.other || !!entry.paid_by);
  const external = payerSplitDetails(form.payerSplit, amount);
  const back = canOwe ? (backByTx(EVERYDAY as unknown as Trip, ctx.transactions).back[entry.id] ?? {}) : {};
  const owed = splitState(form.owed, amount, (p) => back[p] ?? 0);
  const shares = canOwe && form.owe ? owed.sp.shares : null;
  const after = ctx.previewSafe(
    [
      {
        ...entry,
        amount,
        date: form.date,
        category_id: isExpense ? form.categoryId || null : entry.category_id,
        split: keepsSplit && amount > 0 ? rescaleSplit(entry.split!, amount) : null,
        ...(canOwe && { shares }),
        ...(payerWrite && {
          paid_by: form.other ? form.payer : null,
          my_share: form.other ? external.mine : null,
          shares,
        }),
      },
    ],
    entry.id,
  );

  const restore = async () => {
    const db = createClient();
    if (payerWrite) {
      const {
        amount,
        date,
        category_id,
        note,
        payee,
        paid_by,
        my_share,
        payer_split,
        payment_method,
        card_id,
        original_amount,
        original_currency,
        fx_date,
        fx_rate,
        shares,
        split_mode,
        split_ratios,
      } = entry;
      return db
        .from("transactions")
        .update({
          amount,
          date,
          category_id,
          note,
          payee,
          paid_by,
          my_share,
          payer_split,
          payment_method,
          card_id,
          original_amount,
          original_currency,
          fx_date,
          fx_rate,
          shares,
          split_mode,
          split_ratios,
        })
        .eq("id", entry.id);
    }
    // Shares first, as in submit: the amount check reads them.
    if (canOwe) {
      const u = await db
        .from("transactions")
        .update({
          shares: entry.shares ?? null,
          split_mode: entry.split_mode ?? null,
          split_ratios: entry.split_ratios ?? null,
        })
        .eq("id", entry.id);
      if (u.error) return u;
    }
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
    if (!form.other && form.method === "cash" && notWhole(amount)) return setError(CASH_WHOLE);
    if (form.date < ctx.earliest || form.date > today)
      return setError("Pick a date from last cycle’s first day up to today.");
    if (!form.other && isExpense && form.method === "credit_card" && !cardId) return setCardMissing(true);
    if (payerWrite && form.other && (!form.payer || external.problem))
      return setError(!form.payer ? "Pick who paid." : external.problem);
    if (canOwe && form.owe && owed.problem) return setError(owed.problem);
    const paidBack = Object.keys(back).find((p) => back[p] > 0);
    if (canOwe && !form.owe && paidBack)
      return setError(`${paidBack} already paid you back for this. Keep their share, or undo their payment first.`);
    const owedCols = canOwe
      ? {
          shares,
          split_mode: shares ? form.owed.smode : null,
          split_ratios:
            shares && form.owed.smode === "ratio"
              ? Object.fromEntries(form.owed.dests.map((k) => [k, parseFloat(form.owed.ratios?.[k] ?? "1") || 0]))
              : null,
        }
      : null;
    const supabase = createClient();
    save(
      async () => {
        if (payerWrite)
          return supabase.rpc("save_payer_expense", {
            p_id: entry.id,
            p_trip: null,
            p: {
              amount,
              date: form.date,
              category_id: form.categoryId || null,
              note: form.note.trim() || entry.note,
              payee: form.payee.trim() || null,
              payment_method: form.other ? null : form.method,
              card_id: form.other ? null : cardId,
              paid_by: form.other ? form.payer : null,
              my_share: form.other ? external.mine : null,
              payer_split: form.other ? external.details : null,
              original_amount: originalMinor,
              original_currency: cur,
              fx_rate: entry.fx_rate,
              fx_date: entry.fx_date,
              ...owedCols,
            },
          });
        // Shares first: the amount check below reads them.
        if (owedCols) {
          const u = await supabase.from("transactions").update(owedCols).eq("id", entry.id);
          if (u.error) return u;
        }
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
  const remove = async () => {
    // An extra recorded from it: you choose what happens to that first (Cancel keeps the entry).
    const choice = await choose(tiedExtras([entry.id], ctx.transactions));
    if (!choice) return;
    const db = createClient();
    save(
      () => db.rpc("bulk_delete", deleteArgs([entry.id], ctx.transactions, choice)),
      async (snapshot) => {
        onClose();
        await ctx.saved(`Deleted ${entry.note || label}`, () => db.rpc("restore_rows", { p_rows: snapshot }));
      },
    );
  };

  return (
    <>
      {prompt}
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
        {canChoosePayer && <WhoPaid other={form.other} onChange={(other) => set({ other })} />}
        {canChoosePayer && form.other && (
          <PaidBySplit
            id="ed-external"
            amount={amount}
            payer={form.payer}
            people={form.people}
            value={form.payerSplit}
            onChange={(p) =>
              set({
                ...(p.payer && { payer: p.payer }),
                ...(p.people && { people: p.people }),
                ...(p.value && { payerSplit: p.value }),
              })
            }
          />
        )}
        {canOwe && (
          <SwitchRow
            title="Others owe me part of this"
            sub="Only your share counts toward your budget"
            on={form.owe}
            onToggle={() => set({ owe: !form.owe })}
          >
            <PeopleSplit
              id="ed-owe"
              amount={amount}
              people={form.people}
              value={form.owed}
              onChange={(c) => set({ ...(c.people && { people: c.people }), ...(c.value && { owed: c.value }) })}
              backOf={(p) => back[p] ?? 0}
            />
          </SwitchRow>
        )}
        {isExpense && !form.other && (
          <MethodPicker
            id="ed-method"
            value={form.method}
            required
            onChange={(method) => set({ method })}
            hint="Tracking only: it doesn’t change any numbers."
          />
        )}
        {isExpense && !form.other && form.method === "credit_card" && (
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
        {linkTrips.length > 0 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Link to a trip">
            {linkTrips.map((trip) => (
              <button
                key={trip.id}
                type="button"
                disabled={dirty || busy}
                className="min-h-10 cursor-pointer rounded-full border border-line-2 px-3 text-sm font-semibold disabled:cursor-default disabled:opacity-50"
                onClick={() => onLinkTrip?.(trip)}
              >
                Link to {trip.name}
              </button>
            ))}
          </div>
        )}
        {receiptTrips.length > 0 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Split with a trip">
            {receiptTrips.map((trip) => (
              <button
                key={trip.id}
                type="button"
                disabled={dirty || busy}
                className="min-h-10 cursor-pointer rounded-full border border-line-2 px-3 text-sm font-semibold disabled:cursor-default disabled:opacity-50"
                onClick={() => onSplitReceipt?.(trip.id)}
              >
                Split with {trip.name}
              </button>
            ))}
          </div>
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
    </>
  );
}
