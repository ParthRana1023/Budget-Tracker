"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { shortDate } from "@/lib/cycle.mjs";
import { convert, fetchRate } from "@/lib/fx.mjs";
import { baseCurrency, CURRENCIES, formatTrimmed, minorDigits, toMajor, toMinor } from "@/lib/money.mjs";
import { init, plan } from "@/lib/moneySplit.mjs";
import { PAYMENT_METHODS } from "@/lib/paymentMethods.mjs";
import {
  allocateTripShares,
  groupBalances,
  outstandingTripRefunds,
  suggestedPayments,
  type GroupEntry,
} from "@/lib/tripSettlement.mjs";
import { SplitAllocation } from "../MoneySplit";
import Dialog from "../ui/Dialog";
import ExpenseShareDetails from "./ExpenseShareDetails";
import TripBookingPicker, { receiptAmounts, tripReceipts, TripReceiptPortion } from "./TripBookingPicker";
import { categoryButtonStyle, FIELD } from "./popups/parts";
import { categoryChartColors } from "@/lib/chartColors.mjs";
import type { PopupContext } from "./popups/context";
import type { Trip, Tx } from "./types";

type BillDetails = {
  refund_due?: number;
  refund_of?: string;
  note?: string;
  category_id?: string;
  payee?: string;
  payment_method?: string | null;
  card_id?: string | null;
  original_currency?: string;
  original_amount?: number;
  fx_rate?: number;
  fx_date?: string;
  ledger_rate?: number;
  ledger_currency?: string;
  split_mode?: "equal" | "custom" | "ratio";
  ratios?: Record<string, string>;
};
type Entry = GroupEntry & { ledger_id: string | null; linked_booking: boolean; details: BillDetails };
type Snapshot = { members: Record<string, string>; revision: number; currency: string; entries: Entry[] };
type Payment = { from: string; to: string; amount: number; refundOf?: string; refundDate?: string };
const BUTTON =
  "min-h-10 cursor-pointer rounded-full border border-line-2 px-4 py-1 text-sm font-semibold text-ink hover:bg-tile-2 disabled:opacity-50";
const PANEL = "flex flex-col gap-4 rounded-[18px] border border-line bg-tile p-5";

function useGroup(trip: Trip) {
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState("");
  const request = useRef(0);
  const refresh = async () => {
    const version = ++request.current;
    const result = await createClient().rpc("read_trip_group", { p_trip: trip.id });
    if (version !== request.current) return;
    if (result.error || !result.data) setError(result.error?.message ?? "Trip balances are unavailable.");
    else {
      setData(result.data as Snapshot);
      setError("");
    }
  };
  useEffect(() => {
    void refresh();
    return () => {
      request.current++;
    };
  }, [trip.id, trip.group_revision]);
  return { data, error, refresh };
}

async function ledgerRate(ctx: PopupContext, tripCurrency: string, day: string) {
  const base = ctx.ledgerCurrencyOn?.(day) ?? baseCurrency();
  return base === tripCurrency ? 1 : (await fetchRate(tripCurrency, day, base)).rate;
}

function writeGroup(trip: Trip, snapshot: Snapshot, id: string, action: string, payload: object = {}) {
  return createClient().rpc("write_trip_group", {
    p_trip: trip.id,
    p_id: id,
    p_revision: snapshot.revision,
    p_action: action,
    p: payload,
  });
}

/** Link a Ledger expense without mounting the Trips page. */
export function GroupExpenseSheet({
  trip,
  ctx,
  booking,
  onClose,
}: {
  trip: Trip;
  ctx: PopupContext;
  booking: Tx;
  onClose: () => void;
}) {
  const { data, error, refresh } = useGroup(trip);
  if (!data) {
    return (
      <Dialog open onClose={onClose} eyebrow={trip.name} title="Link to trip">
        {error ? (
          <>
            <p role="alert" className="m-0">
              {error}
            </p>
            <button type="button" className={BUTTON} onClick={() => void refresh()}>
              Retry
            </button>
          </>
        ) : (
          <p role="status" className="m-0">
            Loading trip participants…
          </p>
        )}
      </Dialog>
    );
  }
  return (
    <GroupExpenseDialog
      trip={trip}
      ctx={ctx}
      data={data}
      entry={null}
      booking={booking}
      directLink
      onClose={onClose}
      onSaved={async () => {
        onClose();
        await ctx.saved(`Linked expense to ${trip.name}`);
      }}
      onConflict={refresh}
    />
  );
}

export default function GroupTrip({
  trip,
  ctx,
  editId,
  onEditHandled,
  receiptId,
  onReceiptHandled,
  add,
  closeAdd,
  openBooking,
  closeBooking,
}: {
  trip: Trip;
  ctx: PopupContext;
  editId?: string | null;
  onEditHandled?: () => void;
  receiptId?: string | null;
  onReceiptHandled?: () => void;
  add?: boolean;
  closeAdd?: () => void;
  openBooking?: boolean;
  closeBooking?: () => void;
}) {
  const { data, error, refresh } = useGroup(trip);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [booking, setBooking] = useState<{ entry: Tx; partial?: boolean } | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [removing, setRemoving] = useState<Entry | null>(null);
  const settle = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!data || !editId) return;
    const entry = data.entries.find((e) => e.id === editId);
    if (entry?.kind === "expense" && !trip.ended_at) setEditing(entry);
    else settle.current?.scrollIntoView({ block: "start" });
    onEditHandled?.();
  }, [data, editId, trip.ended_at]);
  useEffect(() => {
    if (!data || !receiptId) return;
    const receipt = tripReceipts(trip, ctx.transactions).find((entry) => entry.id === receiptId);
    if (receipt) setBooking({ entry: receipt, partial: true });
    onReceiptHandled?.();
  }, [data, receiptId, trip, ctx.transactions]);
  if (!data)
    return (
      <section className={PANEL} aria-label="Settle up" aria-busy={!error}>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button className={BUTTON} onClick={() => void refresh()}>
              Retry
            </button>
          </>
        ) : (
          "Loading trip balances…"
        )}
      </section>
    );

  const { currency } = data;
  const money = (amount: number) => formatTrimmed(amount, currency);
  const members = Object.entries(data.members).map(([id, name]) => ({ id, name }));
  const balances = groupBalances(members, data.entries, ctx.today);
  const suggestions = suggestedPayments(balances);
  const expenses = data.entries.filter((e) => e.kind === "expense");
  const payments = data.entries.filter((e) => e.kind === "payment");
  const refunds = outstandingTripRefunds(payments, ctx.today);
  const eligibleBookings = tripReceipts(trip, ctx.transactions);
  const saved = async (message: string) => {
    await Promise.all([ctx.saved(message), refresh()]);
  };
  const closeExpense = () => {
    setEditing(null);
    setBooking(null);
    closeAdd?.();
  };
  const expenseList = (list: Entry[], heading: string) => (
    <section className={PANEL} aria-label={heading}>
      <h2 className="m-0 font-serif text-[28px]">{heading}</h2>
      {list.length ? (
        <ul className="m-0 list-none p-0">
          {list.map((e) => {
            const shares = Object.entries(e.shares ?? {}).filter(([, share]) => share > 0);
            return (
              <li
                key={e.id}
                data-testid="trip-row"
                className="flex flex-wrap items-center gap-2 border-t border-line py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{e.details.note}</div>
                  <div className="text-sm text-muted">
                    {shortDate(e.date)} · Paid by {data.members[e.from_member]} · Yours {money(e.shares?.you ?? 0)}
                  </div>
                </div>
                <span className="tabular font-semibold">{money(e.amount)}</span>
                {!trip.ended_at && (
                  <>
                    <button className={BUTTON} aria-label={`Edit ${e.details.note}`} onClick={() => setEditing(e)}>
                      Edit
                    </button>
                    <button
                      className={BUTTON}
                      aria-label={`Remove ${e.details.note} from the trip`}
                      onClick={() => setRemoving(e)}
                    >
                      Remove
                    </button>
                  </>
                )}
                {shares.some(([id]) => id !== "you") && (
                  <div className="basis-full">
                    <ExpenseShareDetails
                      title="Cost shares"
                      total={`${shares.length} ${shares.length === 1 ? "person" : "people"}`}
                    >
                      <p className="m-0 py-1 text-sm text-muted">
                        {shares.map(([id, share]) => `${data.members[id]} ${money(share)}`).join(" · ")}
                      </p>
                    </ExpenseShareDetails>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="m-0 text-sm text-muted">
          {heading === "During the trip" ? "Nothing logged during the trip yet." : "No bookings yet."}
        </p>
      )}
    </section>
  );

  return (
    <>
      <section ref={settle} className={`${PANEL} scroll-mt-20`} aria-labelledby="group-settle-heading">
        <div>
          <h2 id="group-settle-heading" className="m-0 font-serif text-[28px]">
            Settle up
          </h2>
          <p className="m-0 text-sm text-muted">
            Group spending{" "}
            {money(expenses.filter((e) => e.date <= ctx.today).reduce((sum, e) => sum + Number(e.amount), 0))} ·{" "}
            {currency}
          </p>
        </div>
        {error && (
          <p role="alert" className="m-0 text-danger">
            {error}
          </p>
        )}
        <ul aria-label="Participant balances" className="m-0 grid list-none gap-1 p-0 sm:grid-cols-2">
          {balances.map(({ id, name, balance }) => (
            <li key={id} className="flex justify-between gap-3 rounded-xl bg-tile-2 px-3 py-2">
              <span className="font-semibold">{name}</span>
              <span className="tabular text-sm text-ink-2">
                {balance === 0 ? "Settled" : `${balance < 0 ? "Owes" : "Gets back"} ${money(Math.abs(balance))}`}
              </span>
            </li>
          ))}
        </ul>
        <div>
          <h3 className="m-0 text-base font-semibold">Suggested payments</h3>
          {suggestions.length ? (
            <ul className="m-0 list-none p-0">
              {suggestions.map((row) => (
                <li key={`${row.from}:${row.to}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    {data.members[row.from]} pays {data.members[row.to]}{" "}
                    <strong className="tabular">{money(row.amount)}</strong>
                  </span>
                  <button className={BUTTON} onClick={() => setPayment(row)}>
                    Record payment
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-sm text-muted">
              {refunds.length ? "Group expenses are settled." : "Everyone is settled."}
            </p>
          )}
          {suggestions.length > 0 && (
            <button className={BUTTON} onClick={() => setPayment({ ...suggestions[0], amount: 0 })}>
              Record another payment
            </button>
          )}
        </div>
        {refunds.length > 0 && (
          <div>
            <h3 className="m-0 text-base font-semibold">Refunds you owe</h3>
            <ul className="m-0 list-none p-0">
              {refunds.map(({ entry, amount }) => (
                <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    You owe {data.members[entry.from_member]} <strong>{money(amount)}</strong>
                  </span>
                  <button
                    className={BUTTON}
                    onClick={() =>
                      setPayment({
                        from: "you",
                        to: entry.from_member,
                        amount,
                        refundOf: entry.id,
                        refundDate: entry.date,
                      })
                    }
                  >
                    Record refund
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {payments.length > 0 && (
          <div>
            <h3 className="m-0 text-base font-semibold">Recorded payments</h3>
            <ul className="m-0 list-none p-0">
              {payments.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2">
                  <span>
                    {data.members[e.from_member]} {e.details.refund_of ? "refunded" : "paid"}{" "}
                    {data.members[e.to_member!]} <strong className="tabular">{money(e.amount)}</strong> ·{" "}
                    {shortDate(e.date)}
                    {!!e.details.refund_due && ` · ${money(e.details.refund_due)} overpaid`}
                  </span>
                  <button className={BUTTON} onClick={() => setRemoving(e)}>
                    Undo payment
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      {expenseList(
        expenses.filter((e) => e.date < trip.start_date),
        "Booked before the trip",
      )}
      {expenseList(
        expenses.filter((e) => e.date >= trip.start_date),
        "During the trip",
      )}
      {openBooking && (
        <TripBookingPicker
          trip={trip}
          entries={eligibleBookings}
          title="Add a booking"
          onClose={() => closeBooking?.()}
          onPick={(entry) => {
            closeBooking?.();
            setBooking({ entry });
          }}
        />
      )}
      {(add || editing || booking) && (
        <GroupExpenseDialog
          key={booking?.entry.id ?? editing?.id ?? "new"}
          trip={trip}
          ctx={ctx}
          data={data}
          entry={editing}
          booking={booking?.entry ?? null}
          partOnly={booking?.partial}
          onPickBooking={add && !editing && !booking ? (entry) => setBooking({ entry }) : undefined}
          onClose={closeExpense}
          onSaved={async () => {
            closeExpense();
            await saved(editing ? "Expense updated" : "Expense added");
          }}
          onConflict={refresh}
        />
      )}
      {payment && (
        <GroupPaymentDialog
          trip={trip}
          ctx={ctx}
          data={data}
          balances={balances}
          payment={payment}
          onClose={() => setPayment(null)}
          onSaved={async () => {
            setPayment(null);
            await saved(payment.refundOf ? "Refund recorded" : "Payment recorded");
          }}
          onConflict={refresh}
        />
      )}
      {removing && (
        <GroupRemoveDialog
          trip={trip}
          data={data}
          entry={removing}
          onClose={() => setRemoving(null)}
          onSaved={async () => {
            setRemoving(null);
            await saved(removing.kind === "payment" ? "Payment undone" : "Expense removed");
          }}
          onConflict={refresh}
        />
      )}
    </>
  );
}

type SaveProps = {
  trip: Trip;
  data: Snapshot;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onConflict: () => Promise<void>;
};

function useGroupWrite(props: SaveProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const submit = async (write: () => PromiseLike<{ error: { message: string } | null }>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const { error } = await write();
      if (error) {
        setError(error.message);
        if (error.message.startsWith("Trip balances changed")) await props.onConflict();
      } else await props.onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t save. Try again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return { busy, error, setError, submit };
}

function GroupExpenseDialog(
  props: SaveProps & {
    ctx: PopupContext;
    entry: Entry | null;
    booking: Tx | null;
    partOnly?: boolean;
    directLink?: boolean;
    onPickBooking?: (entry: Tx) => void;
  },
) {
  const { trip, data, ctx, entry, booking, directLink, onPickBooking } = props;
  const categoryColor = useMemo(() => categoryChartColors(ctx.categories), [ctx.categories]);
  const groupCurrency = data.currency;
  const old = entry?.details;
  const linked = !!booking || !!entry?.linked_booking;
  const [picking, setPicking] = useState(false);
  const [partial, setPartial] = useState(!!props.partOnly);
  const [sourceCategory, setSourceCategory] = useState(booking?.split?.[0]?.category_id ?? "");
  const {
    total: bookingTotal,
    available,
    currency: bookingCurrency,
    shared: bookingShared,
  } = booking
    ? receiptAmounts(booking, sourceCategory)
    : { total: 0, available: 0, currency: baseCurrency(), shared: false };
  const initialCurrency =
    old?.original_currency ?? (entry ? groupCurrency : booking ? bookingCurrency : (trip.currency ?? groupCurrency));
  const initialRate = old?.fx_rate;
  const [form, setForm] = useState({
    amount: entry
      ? String(toMajor(old?.original_amount ?? entry.amount, initialCurrency))
      : booking
        ? partial
          ? ""
          : String(toMajor(bookingTotal, initialCurrency))
        : "",
    currency: initialCurrency,
    rate: initialRate ? String(initialRate) : "",
    note: old?.note ?? booking?.note ?? booking?.category?.name ?? "",
    payee: old?.payee ?? booking?.payee ?? "",
    date:
      entry?.date ??
      booking?.date ??
      (ctx.today < trip.pre_from ? trip.pre_from : ctx.today > trip.end_date ? trip.end_date : ctx.today),
    payer: entry?.from_member ?? "you",
    category: old?.category_id ?? booking?.category_id ?? "",
    method: old ? (old.payment_method ?? "") : booking ? (booking.payment_method ?? "") : "other",
    card: old?.card_id ?? booking?.card_id ?? "",
  });
  const [split, setSplit] = useState(() =>
    init("split", entry ? Object.keys(entry.shares ?? {}) : ["you"], {
      currency: groupCurrency,
      smode: old?.split_mode ?? (entry ? "custom" : "equal"),
      vals: Object.fromEntries(
        Object.entries(entry?.shares ?? {}).map(([id, amount]) => [id, String(toMajor(amount, groupCurrency))]),
      ),
      ratios: old?.ratios ?? {},
      locked: Object.keys(entry?.shares ?? {}),
    }),
  );
  const { busy, error, setError, submit } = useGroupWrite(props);
  const id = useRef(entry?.id ?? "");
  const foreign = form.currency !== groupCurrency;
  const raw = toMinor(Number(form.amount), form.currency);
  const total = foreign ? convert(raw, form.currency, Number(form.rate), groupCurrency) : raw;
  const shares = bookingShared
    ? { you: total }
    : split.smode === "custom"
      ? plan(split, total)
      : allocateTripShares(
          total,
          split.dests.map((key) => ({
            id: key,
            weight: split.smode === "ratio" ? Math.round(Number(split.ratios[key] ?? 1) * 10000) : 1,
          })),
        );
  const money = (amount: number) => formatTrimmed(amount, groupCurrency);
  const update = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((previous) => ({ ...previous, [key]: value }));
  const [rateError, setRateError] = useState("");
  const lookupRate = async () => {
    setRateError("");
    try {
      update("rate", String((await fetchRate(form.currency, form.date, groupCurrency)).rate));
    } catch {
      setRateError("Rate unavailable. Enter the rate for this expense.");
    }
  };
  useEffect(() => {
    if (foreign && !initialRate) void lookupRate();
  }, []);
  const save = () => {
    if (!form.note.trim() || !Number.isSafeInteger(total) || total <= 0 || !form.category)
      return setError("Enter an amount, note, and category.");
    if (booking && partial && (raw >= bookingTotal || raw > available))
      return setError(
        bookingShared
          ? "Enter a trip amount below your share and within the selected category."
          : "Enter a trip amount below the purchase total and within the selected category.",
      );
    if (bookingShared && raw > available) return setError("Choose a category with enough of your share.");
    if (!split.dests.length || Object.values(shares).reduce((sum, amount) => sum + amount, 0) !== total)
      return setError("Choose who shared the cost and make sure the shares add up to the bill.");
    if (form.payer === "you" && form.method === "credit_card" && !form.card) return setError("Choose a credit card.");
    if (!id.current) id.current = crypto.randomUUID();
    void submit(async () => {
      const affectsLedger = form.payer === "you" || (shares.you ?? 0) > 0;
      const priorRate =
        entry?.date === form.date && old?.ledger_currency === ctx.ledgerCurrencyOn?.(form.date)
          ? old?.ledger_rate
          : undefined;
      const rate =
        affectsLedger && !linked ? (priorRate ?? (await ledgerRate(ctx, groupCurrency, form.date))) : undefined;
      const payload = {
        amount: total,
        date: form.date,
        note: form.note.trim(),
        from_member: form.payer,
        shares,
        category_id: form.category || null,
        payee: form.payee.trim() || null,
        payment_method: form.payer === "you" ? form.method || null : null,
        card_id: form.payer === "you" && form.method === "credit_card" ? form.card : null,
        ledger_rate: rate,
        split_mode: split.smode,
        ratios: split.ratios,
        ...(foreign && {
          original_amount: raw,
          original_currency: form.currency,
          fx_rate: Number(form.rate),
          fx_date: form.date,
        }),
      };
      if (booking && (partial || bookingShared)) {
        return createClient().rpc("split_group_trip_booking", {
          p_trip: trip.id,
          p_id: id.current,
          p_revision: data.revision,
          p_booking: booking.id,
          p_updated_at: booking.updated_at ?? null,
          p_amount: raw,
          p_source_category: sourceCategory || null,
          p: payload,
        });
      }
      return writeGroup(
        trip,
        data,
        id.current,
        "expense",
        booking ? { ...payload, booking_id: booking.id, booking_updated_at: booking.updated_at ?? null } : payload,
      );
    });
  };
  if (picking && onPickBooking) {
    return (
      <TripBookingPicker
        trip={trip}
        entries={tripReceipts(trip, ctx.transactions)}
        onClose={() => setPicking(false)}
        onPick={onPickBooking}
      />
    );
  }
  return (
    <Dialog
      open
      onClose={props.onClose}
      eyebrow={trip.name}
      title={entry ? "Edit expense" : booking ? (directLink ? "Link to trip" : "Link booking") : "Add expense"}
      onSubmit={save}
      submitLabel={
        entry
          ? "Save changes"
          : booking
            ? partial
              ? "Add trip portion"
              : bookingShared
                ? "Link my share"
                : directLink
                  ? "Link expense"
                  : "Add booking"
            : "Add expense"
      }
      busy={busy}
      error={error}
    >
      {onPickBooking && (
        <button type="button" className={[BUTTON, "self-start"].join(" ")} onClick={() => setPicking(true)}>
          Link from Ledger
        </button>
      )}
      <label>
        Note
        <input className={FIELD} value={form.note} maxLength={200} onChange={(e) => update("note", e.target.value)} />
      </label>
      {booking && (
        <TripReceiptPortion
          booking={booking}
          categories={ctx.categories}
          partial={partial}
          sourceCategory={sourceCategory}
          amount={raw}
          onPartial={(next) => {
            setPartial(next);
            update("amount", next ? "" : String(toMajor(bookingTotal, bookingCurrency)));
          }}
          onSourceCategory={setSourceCategory}
        />
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <label>
          {booking && partial ? "Trip amount" : bookingShared ? "Your share" : "Amount"}
          <input
            className={FIELD}
            type="number"
            min="0"
            step={10 ** -minorDigits(form.currency)}
            value={form.amount}
            disabled={linked && !(booking && partial)}
            onChange={(e) => update("amount", e.target.value)}
          />
        </label>
        <label>
          Currency
          <select
            className={FIELD}
            value={form.currency}
            disabled={linked}
            onChange={(e) => setForm((previous) => ({ ...previous, currency: e.target.value, rate: "" }))}
          >
            {CURRENCIES.map((currency) => (
              <option key={currency}>{currency}</option>
            ))}
          </select>
        </label>
      </div>
      {foreign && (
        <div className="flex flex-wrap items-end gap-2">
          <label>
            {groupCurrency} per {form.currency}
            <input
              className={FIELD}
              type="number"
              min="0"
              step="any"
              value={form.rate}
              disabled={!!entry?.linked_booking}
              onChange={(e) => update("rate", e.target.value)}
            />
          </label>
          {!entry?.linked_booking && (
            <button type="button" className={BUTTON} onClick={() => void lookupRate()}>
              Get exchange rate
            </button>
          )}
          {rateError && (
            <span role="status" className="text-sm text-muted">
              {rateError}
            </span>
          )}
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <label>
          Date
          <input
            className={FIELD}
            type="date"
            min={trip.pre_from}
            max={trip.end_date}
            value={form.date}
            disabled={linked}
            onChange={(e) => update("date", e.target.value)}
          />
        </label>
        <label>
          Paid by
          <select
            className={FIELD}
            disabled={linked}
            value={form.payer}
            onChange={(e) => update("payer", e.target.value)}
          >
            {Object.entries(data.members).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex flex-col gap-2">
        <span className="eyebrow">{booking ? "Trip category" : "Category"}</span>
        <div role="group" aria-label={booking ? "Trip category" : "Category"} className="flex flex-wrap gap-1.5">
          {ctx.categories
            .filter((category) => category.id === form.category || category.is_active !== false)
            .map((category) => {
              const selected = form.category === category.id;
              const color = categoryColor(category.id);
              return (
                <button
                  key={category.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => update("category", category.id)}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4 py-2 text-left text-sm font-semibold disabled:cursor-default"
                  style={categoryButtonStyle(color, selected)}
                >
                  <span aria-hidden className="size-[7px] shrink-0 rounded-full" style={{ background: color }} />
                  {category.name}
                </button>
              );
            })}
        </div>
      </div>
      {form.payer === "you" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label>
            Payment method
            <select
              className={FIELD}
              value={form.method}
              disabled={linked}
              onChange={(e) => update("method", e.target.value)}
            >
              <option value="">Unspecified</option>
              {PAYMENT_METHODS.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {form.method === "credit_card" && (
            <label>
              Credit card
              <select
                className={FIELD}
                value={form.card}
                disabled={linked}
                onChange={(e) => update("card", e.target.value)}
              >
                <option value="">Choose a card</option>
                {ctx.cards
                  .filter((card) => !card.archived_at || card.id === form.card)
                  .map((card) => (
                    <option key={card.id} value={card.id}>
                      {card.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
        </div>
      )}
      {!bookingShared && (
        <SplitAllocation
          total={total || 0}
          value={split}
          onChange={setSplit}
          options={Object.entries(data.members).map(([key, label]) => ({ key, label }))}
          heading="Who shared this expense?"
          selectAll
          status={Object.entries(shares)
            .map(([key, share]) => `${data.members[key]} ${money(share)}`)
            .join(" · ")}
          formatAmount={money}
          allocation={shares}
        />
      )}
    </Dialog>
  );
}

function GroupPaymentDialog(
  props: SaveProps & {
    ctx: PopupContext;
    balances: ReturnType<typeof groupBalances>;
    payment: Payment;
  },
) {
  const { trip, data, ctx, balances, payment } = props;
  const [from, setFrom] = useState(payment.from);
  const [to, setTo] = useState(payment.to);
  const [amount, setAmount] = useState(payment.amount ? String(toMajor(payment.amount, data.currency)) : "");
  const [method, setMethod] = useState("upi");
  const [day, setDay] = useState(ctx.today);
  const id = useRef("");
  const { busy, error, setError, submit } = useGroupWrite(props);
  const refund = !!payment.refundOf;
  const maximum = refund
    ? (outstandingTripRefunds(data.entries, ctx.today).find(({ entry }) => entry.id === payment.refundOf)?.amount ?? 0)
    : Math.min(-(balances.find((m) => m.id === from)?.balance ?? 0), balances.find((m) => m.id === to)?.balance ?? 0);
  const minor = toMinor(Number(amount), data.currency);
  const overpayment = !refund && to === "you" && maximum > 0 ? Math.max(0, minor - maximum) : 0;
  const save = () => {
    if (!Number.isSafeInteger(minor) || minor <= 0 || maximum <= 0 || (minor > maximum && !overpayment))
      return setError("Enter an amount within the outstanding balance.");
    if (!id.current) id.current = crypto.randomUUID();
    void submit(async () =>
      writeGroup(trip, data, id.current, "payment", {
        from_member: from,
        to_member: to,
        amount: minor,
        payment_method: method,
        date: day,
        refund_of: payment.refundOf,
        ledger_rate: from === "you" || to === "you" ? await ledgerRate(ctx, data.currency, day) : undefined,
      }),
    );
  };
  return (
    <Dialog
      open
      onClose={props.onClose}
      eyebrow={trip.name}
      title={refund ? "Record refund" : "Record group payment"}
      onSubmit={save}
      submitLabel={refund ? "Record refund" : "Record payment"}
      busy={busy}
      error={error}
    >
      {refund ? (
        <p className="m-0">Refund to {data.members[to]}</p>
      ) : (
        <>
          <label>
            From
            <select className={FIELD} value={from} onChange={(e) => setFrom(e.target.value)}>
              {balances
                .filter((m) => m.balance < 0)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            To
            <select className={FIELD} value={to} onChange={(e) => setTo(e.target.value)}>
              {balances
                .filter((m) => m.balance > 0)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </label>
        </>
      )}
      <label>
        Amount ({data.currency})
        <input
          className={FIELD}
          type="number"
          min="0"
          step={10 ** -minorDigits(data.currency)}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      <p className="m-0 text-sm text-muted">Outstanding {formatTrimmed(Math.max(0, maximum), data.currency)}</p>
      {overpayment > 0 && (
        <p role="status" className="m-0 text-sm text-ink-2">
          You’ll owe {data.members[from]} {formatTrimmed(overpayment, data.currency)} back.
        </p>
      )}
      <label>
        Date
        <input
          className={FIELD}
          type="date"
          min={payment.refundDate ?? trip.pre_from}
          max={ctx.today}
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
      </label>
      <label>
        Payment method
        <select className={FIELD} value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="upi">UPI</option>
          <option value="cash">Cash</option>
          <option value="other">Other</option>
        </select>
      </label>
    </Dialog>
  );
}

function GroupRemoveDialog(props: SaveProps & { entry: Entry }) {
  const { busy, error, submit } = useGroupWrite(props);
  const { trip, data, entry } = props;
  const payment = entry.kind === "payment";
  return (
    <Dialog
      open
      onClose={props.onClose}
      eyebrow={trip.name}
      title={payment ? "Undo group payment?" : "Remove trip expense?"}
      onSubmit={() => void submit(() => writeGroup(trip, data, entry.id, "remove"))}
      submitLabel={payment ? "Undo payment" : "Remove expense"}
      busy={busy}
      error={error}
    >
      <p className="m-0">
        {entry.linked_booking
          ? "The booking will return to your regular Ledger."
          : "The group balances will be recalculated."}
      </p>
    </Dialog>
  );
}
