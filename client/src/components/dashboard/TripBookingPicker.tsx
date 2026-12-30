"use client";

import { useMemo, useRef, useState } from "react";
import { categoryChartColors } from "@/lib/chartColors.mjs";
import { shortDate } from "@/lib/cycle.mjs";
import { baseCurrency, cleanTyped, formatTrimmed, showTyped, toMajor, toMinor } from "@/lib/money.mjs";
import { canLinkTripReceipt, isSharedTripReceipt, tripReceiptShare } from "@/lib/tripSettlement.mjs";
import { bookable } from "@/lib/trips.mjs";
import { createClient } from "@/utils/supabase/client";
import Dialog from "../ui/Dialog";
import { categoryButtonStyle, FIELD, usePopupForm } from "./popups/parts";
import type { PopupContext } from "./popups/context";
import type { Category, Trip, Tx } from "./types";

export const tripReceipts = (trip: Trip, entries: Tx[]) => (bookable(trip, entries) as Tx[]).filter(canLinkTripReceipt);

export function receiptAmounts(booking: Tx, sourceCategory: string) {
  const total = tripReceiptShare(booking);
  const shared = isSharedTripReceipt(booking);
  const available = booking.split
    ? Math.min(total, Number(booking.split.find((part) => part.category_id === sourceCategory)?.amount ?? 0))
    : total;
  return { total, available, shared, currency: booking.recorded_currency ?? booking.base_currency ?? baseCurrency() };
}

export default function TripBookingPicker({
  trip,
  entries,
  onPick,
  onClose,
  title = "Link from Ledger",
}: {
  trip: Trip;
  entries: Tx[];
  onPick: (entry: Tx) => void;
  onClose: () => void;
  title?: string;
}) {
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const found = entries.filter(
    (entry) =>
      !search || [entry.note, entry.payee, entry.category?.name].some((value) => value?.toLowerCase().includes(search)),
  );
  return (
    <Dialog open onClose={onClose} eyebrow={trip.name} title={title}>
      {entries.length > 0 && (
        <input
          type="search"
          className={FIELD}
          aria-label="Search Ledger expenses"
          placeholder="Search Ledger expenses"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {found.length ? (
        <ul className="m-0 list-none p-0">
          {found.map((entry) => {
            const { total, shared, currency } = receiptAmounts(entry, "");
            return (
              <li key={entry.id}>
                <button
                  type="button"
                  onClick={() => onPick(entry)}
                  className="flex min-h-12 w-full cursor-pointer flex-wrap items-center justify-between gap-1 border-b border-line px-2 py-2 text-left hover:bg-tile-2"
                >
                  <span>
                    {entry.note || entry.category?.name || "Ledger expense"} · {shortDate(entry.date)}
                  </span>
                  <span className="tabular font-semibold">
                    {shared && "Your share "}
                    {formatTrimmed(total, currency)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="m-0 text-sm text-muted">
          {entries.length ? "No expenses match your search." : "No eligible Ledger expenses in this trip’s date range."}
        </p>
      )}
    </Dialog>
  );
}

export function TripReceiptPortion({
  booking,
  categories,
  partial,
  sourceCategory,
  amount,
  onPartial,
  onSourceCategory,
}: {
  booking: Tx;
  categories: Category[];
  partial: boolean;
  sourceCategory: string;
  amount: number;
  onPartial: (partial: boolean) => void;
  onSourceCategory: (id: string) => void;
}) {
  const { total, available, shared, currency } = receiptAmounts(booking, sourceCategory);
  return (
    <div className="grid gap-2">
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={partial} onChange={(event) => onPartial(event.target.checked)} />
        {shared ? "Only part of my share was for the trip" : "Only part of this purchase was for the trip"}
      </label>
      {(partial || shared) && booking.split && (
        <label>
          Take the trip amount from
          <select className={FIELD} value={sourceCategory} onChange={(event) => onSourceCategory(event.target.value)}>
            {booking.split.map(({ category_id, amount }) => (
              <option key={category_id} value={category_id}>
                {categories.find((category) => category.id === category_id)?.name ?? "Category"} ·{" "}
                {formatTrimmed(amount, currency)}
              </option>
            ))}
          </select>
        </label>
      )}
      {partial && (
        <p className="m-0 text-sm text-muted">
          {shared ? "Your share" : "Purchase total"} {formatTrimmed(total, currency)}
          {amount > 0 &&
            amount < total &&
            amount <= available &&
            ` · ${formatTrimmed(total - amount, currency)} stays in everyday spending`}
        </p>
      )}
    </div>
  );
}

export function LegacyTripReceiptDialog({
  trip,
  ctx,
  booking,
  onClose,
  onSaved,
}: {
  trip: Trip;
  ctx: PopupContext;
  booking: Tx;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { form, set, dirty, error, setError, busy, save } = usePopupForm({
    partial: false,
    sourceCategory: booking.split?.[0]?.category_id ?? "",
    category: booking.category_id ?? "",
    amount: "",
  });
  const { total, available, shared, currency } = receiptAmounts(booking, form.sourceCategory);
  const amount = toMinor(Number(form.amount), currency);
  const tripAmount = form.partial ? amount : total;
  const categories = ctx.categories.filter((category) => category.is_active !== false || category.id === form.category);
  const categoryColor = useMemo(() => categoryChartColors(ctx.categories), [ctx.categories]);
  const receiptId = useRef("");
  const submit = () => {
    if (!form.category) return setError("Choose a trip category.");
    if (form.partial && (amount <= 0 || amount >= total || amount > available))
      return setError(
        shared
          ? "Enter a trip amount below your share and within the selected category."
          : "Enter a trip amount below the purchase total and within the selected category.",
      );
    if (shared && tripAmount > available) return setError("Choose a category with enough of your share.");
    if (!receiptId.current) receiptId.current = crypto.randomUUID();
    const db = createClient();
    void save(
      () =>
        form.partial || shared
          ? db.rpc("split_group_trip_booking", {
              p_trip: trip.id,
              p_id: receiptId.current,
              p_revision: trip.group_revision ?? 0,
              p_booking: booking.id,
              p_updated_at: booking.updated_at ?? null,
              p_amount: tripAmount,
              p_source_category: form.sourceCategory || null,
              p: {
                from_member: "you",
                category_id: form.category,
                date: booking.date,
                note: booking.note || booking.category?.name || "Trip expense",
              },
            })
          : db.rpc("link_legacy_trip_booking", {
              p_trip: trip.id,
              p_booking: booking.id,
              p_category: form.category,
              p_updated_at: booking.updated_at ?? null,
            }),
      async () => {
        onSaved();
        await ctx.saved(`Added ${formatTrimmed(tripAmount, currency)} to ${trip.name}`);
      },
    );
  };
  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={trip.name}
      title="Link to trip"
      dirty={dirty}
      onSubmit={submit}
      submitLabel={form.partial ? "Add trip portion" : shared ? "Link my share" : "Link expense"}
      busy={busy}
      error={error}
    >
      <p className="m-0 font-semibold">{booking.note || booking.category?.name || "Ledger expense"}</p>
      <TripReceiptPortion
        booking={booking}
        categories={ctx.categories}
        partial={form.partial}
        sourceCategory={form.sourceCategory}
        amount={amount}
        onPartial={(partial) => set({ partial })}
        onSourceCategory={(sourceCategory) => set({ sourceCategory })}
      />
      <label>
        {form.partial ? "Trip amount" : shared ? "Your share" : "Amount"}
        <input
          className={FIELD}
          type="text"
          inputMode="decimal"
          disabled={!form.partial}
          value={showTyped(form.partial ? form.amount : String(toMajor(total, currency)))}
          onChange={(event) => set({ amount: cleanTyped(event.target.value, undefined, currency) })}
        />
      </label>
      <div className="flex flex-col gap-2">
        <span className="eyebrow">Trip category</span>
        <div role="group" aria-label="Trip category" className="flex flex-wrap gap-1.5">
          {categories.map((category) => (
            <button
              key={category.id}
              type="button"
              aria-pressed={form.category === category.id}
              className="min-h-10 cursor-pointer rounded-full border px-3 text-sm font-semibold"
              style={categoryButtonStyle(categoryColor(category.id), form.category === category.id)}
              onClick={() => set({ category: category.id })}
            >
              {category.name}
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
