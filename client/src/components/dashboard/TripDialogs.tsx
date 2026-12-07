"use client";

// New / Edit trip (handoff v6 §7, screenshot 08) and Add / Edit trip expense with "I paid for others
// too" (screenshot 09). Saved with save_trip and save_trip_expense; only your share counts (D7).

import { useEffect, useRef, useState } from "react";
import { ChevronRight, Trash2, X } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { addDaysStr, monthLabel, shortDate } from "@/lib/cycle.mjs";
import { baseCurrency, currencySymbol, inr, showTyped, toMinor } from "@/lib/money.mjs";
import { goalHeld, overlapOf, peopleShares, YOU } from "@/lib/trips.mjs";
import { tripCharge } from "@/lib/cycleModel.mjs";
import { check, init, plan, rebalance, type SplitValue } from "@/lib/moneySplit.mjs";
import type { PaymentMethod } from "@/lib/paymentMethods.mjs";
import Dialog from "../ui/Dialog";
import DatePicker from "../ui/DatePicker";
import CardBox from "./popups/CardBox";
import { CashBox } from "./CashInHand";
import { CurrencyChip, CurrencyList, RateLine } from "./popups/currency";
import {
  AmountField,
  cleanAmount,
  FIELD,
  Labeled,
  MethodPicker,
  paise,
  SAVE_FAILED,
  SwitchRow,
  toField,
  useForeign,
  usePopupForm,
  CASH_WHOLE,
  notWhole,
} from "./popups/parts";
import type { PopupContext } from "./popups/context";
import type { Contribution, Goal, Trip, Tx } from "./types";

const NEW_GOAL = "new";
const KINDS = [
  ["leisure", "Leisure"],
  ["work", "Work"],
  ["family", "Family"],
  ["adventure", "Adventure"],
] as const;
const TRIP_CATS = ["Travel", "Stay", "Dining out", "Activities"];
const pill = (on: boolean) => ({
  borderColor: on ? "var(--lime)" : "var(--line-2)",
  background: on ? "var(--lime-soft)" : "transparent",
});
const CHIP =
  "flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold whitespace-nowrap text-ink transition-[border-color,background] duration-200";
const SEG = "flex h-12 gap-0.5 rounded-xl border border-line-2 p-[3px]";
const segBtn = (on: boolean) => ({
  background: on ? "var(--ink)" : "transparent",
  color: on ? "var(--bg)" : "var(--ink-2)",
});
const monthsTo = (by: string, today: string) => {
  const [y, m] = by.split("-").map(Number),
    [ty, tm] = today.split("-").map(Number);
  return (y - ty) * 12 + (m - tm);
};
const nextMonth = (today: string) => {
  const [y, m] = today.split("-").map(Number);
  return `${m === 12 ? y + 1 : y}-${String((m % 12) + 1).padStart(2, "0")}`;
};

/** Names on a trip: an "Add a name" field and an Add button (Enter adds too). */
function AddName({ id, onAdd, small }: { id: string; onAdd: (name: string) => void; small?: boolean }) {
  const [v, setV] = useState("");
  const add = () => {
    if (v.trim()) onAdd(v.trim());
    setV("");
  };
  return (
    <div className="flex gap-1.5">
      <input
        id={id}
        value={v}
        maxLength={40}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          add();
        }}
        placeholder="Add a name"
        autoComplete="off"
        aria-label={small ? "Add a person" : undefined}
        className={`${FIELD} ${small ? "h-10" : ""}`}
      />
      <button
        type="button"
        onClick={add}
        className={`${small ? "h-10" : "h-12"} flex-none cursor-pointer rounded-xl border border-line-2 bg-transparent px-4 text-sm font-semibold text-ink hover:border-ink-2`}
      >
        Add
      </button>
    </div>
  );
}

/** New trip / Edit trip. */
export function TripDialog({
  ctx,
  edit,
  open,
  goalId,
  goals,
  contributions,
  onClose,
  onSaved,
}: {
  ctx: PopupContext;
  edit: Trip | null;
  /** Open trips: a trip's dates can't overlap another's (§7). */
  open: Trip[];
  /** Picked from a goal's ⋯ "Plan a trip with it". */
  goalId?: string;
  goals: Goal[];
  contributions: Contribution[];
  onClose: () => void;
  /** The saved trip's id, so the page shows it. */
  onSaved?: (id: string) => void;
}) {
  const { today } = ctx;
  const others = open.filter((t) => t.id !== edit?.id);
  const top = goals.filter((g) => !g.parent_id);
  const start0 = edit?.start_date ?? today;
  const { form, set, dirty, error, setError, busy, save } = usePopupForm({
    name: edit?.name ?? "",
    start: start0,
    end: edit?.end_date ?? start0,
    preFrom: edit?.pre_from ?? addDaysStr(start0, -30),
    people: edit?.people ?? ([] as string[]),
    more: !!(edit?.destination || edit?.currency || edit?.kind || edit?.notes),
    destination: edit?.destination ?? "",
    currency: edit?.currency ?? baseCurrency(),
    curOpen: false,
    kind: (edit?.kind ?? null) as Trip["kind"],
    notes: edit?.notes ?? "",
    fund: (edit?.fund ?? (top.length || goalId ? "goal" : "safe")) as Trip["fund"],
    goal: edit?.goal_id ?? goalId ?? top[0]?.id ?? NEW_GOAL,
    limit: edit?.trip_limit ? toField(Number(edit.trip_limit)) : "",
    gName: "",
    gTarget: "",
    gDated: true,
    gBy: "",
    gSaved: "",
  });
  const newGoal = form.fund === "goal" && form.goal === NEW_GOAL;
  // Decision C: a safe-to-spend trip sets its limit aside in the cycle it starts. Starting this
  // cycle, warn when the limit is more than this cycle's safe to spend (less what this trip holds now).
  const { period } = ctx;
  const thisCycle = form.start >= period.startStr && form.start <= period.endStr;
  const freeNow =
    ctx.model.safe +
    (edit?.fund === "safe" && edit.trip_limit && edit.start_date >= period.startStr
      ? tripCharge(edit, ctx.transactions, period, period.startStr)
      : 0);
  const overSafe = form.fund === "safe" && thisCycle ? paise(form.limit) - Math.max(0, freeNow) : 0;
  const tripMonth = form.start.slice(0, 7);
  const gBy = form.gBy || (tripMonth > nextMonth(today) ? tripMonth : nextMonth(today));
  const gTarget = paise(form.gTarget),
    gSaved = paise(form.gSaved);
  const pace = form.gDated
    ? gTarget > 0 && monthsTo(gBy, today) > 0
      ? inr(Math.max(0, gTarget - gSaved) / monthsTo(gBy, today))
      : "—"
    : gTarget > 0
      ? inr(Math.max(0, gTarget - gSaved))
      : "—";

  const submit = () => {
    const name = form.name.trim();
    if (!name) return setError("Give the trip a name.");
    if (!form.start || !form.end) return setError("Pick the trip’s dates.");
    if (form.end < form.start) return setError("The end date has to be on or after the start date.");
    if (form.preFrom > form.start) return setError("Count bookings from a day on or before the start.");
    if (edit && !edit.ended_at && edit.start_date <= today && form.start > today)
      return setError(`${edit.name} has already started, so its start date can’t move past today.`);
    const clash = edit?.ended_at ? null : overlapOf(others, form.start, form.end);
    if (clash)
      return setError(
        `These dates overlap with ${clash.name} (${shortDate(clash.start_date)} – ${shortDate(clash.end_date)}). Trips can’t overlap, so expenses always land in one.`,
      );
    const limit = paise(form.limit);
    if (form.fund === "safe" && limit <= 0) return setError("Set a limit for the trip.");
    const gName = form.gName.trim() || `${name} trip`;
    if (newGoal) {
      if (gTarget <= 0) return setError("Set a target for the new goal.");
      if (gSaved > gTarget) return setError("Already saved can’t be more than the target.");
      if (form.gDated && monthsTo(gBy, today) < 1)
        return setError(`Pick a target month after ${monthLabel(`${today.slice(0, 7)}-01`)}.`);
    }
    const db = createClient();
    let made: string | null = null;
    save(
      async () => {
        let goal_id = form.fund === "goal" ? form.goal : null;
        if (newGoal) {
          const g = await db
            .from("savings_goals")
            .insert({
              user_id: ctx.userId,
              name: gName,
              target_amount: gTarget,
              target_date: form.gDated ? `${gBy}-01` : null,
              saved_before: gSaved,
            })
            .select("id")
            .single();
          if (g.error) return g;
          goal_id = made = g.data.id;
        }
        const r = await db.rpc("save_trip", {
          p_id: edit?.id ?? null,
          p: {
            name,
            start_date: form.start,
            end_date: form.end,
            pre_from: form.preFrom,
            fund: form.fund,
            goal_id,
            trip_limit: form.fund === "safe" ? limit : null,
            people: form.people,
            destination: form.destination,
            currency: form.currency === baseCurrency() ? null : form.currency,
            kind: form.kind,
            notes: form.notes,
          },
        });
        // A goal made for a trip that didn't save goes again.
        if (r.error && made) await db.from("savings_goals").delete().eq("id", made);
        return r;
      },
      async (id) => {
        onClose();
        if (typeof id === "string") onSaved?.(id);
        const when = today < form.start ? `becomes active on ${shortDate(form.start)}` : "active now";
        await ctx.saved(edit ? "Trip saved" : `${name} added · ${when}${made ? ` · ${gName} goal created` : ""}`);
      },
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={edit ? "Edit trip" : "New trip"}
      title={edit ? form.name || "Trip" : "Where are you going?"}
      size="md"
      dirty={dirty}
      error={error}
      onSubmit={submit}
      busy={busy}
      submitLabel={busy ? "Saving…" : error === SAVE_FAILED ? "Try again" : edit ? "Save" : "Add trip"}
    >
      {others.length > 0 && (
        <div role="status" className="tabular rounded-[14px] bg-lime-soft px-4 py-3 text-sm text-pretty">
          This trip becomes active on its start date. Its dates can’t overlap with{" "}
          {others.map((t) => `${t.name} (${shortDate(t.start_date)} – ${shortDate(t.end_date)})`).join(", ")}.
        </div>
      )}
      <Labeled id="tr-name" label="Trip name">
        <input
          id="tr-name"
          value={form.name}
          maxLength={80}
          onChange={(e) => set({ name: e.target.value })}
          placeholder="Goa, Manali, Work offsite"
          autoComplete="off"
          className={FIELD}
        />
      </Labeled>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-3.5">
        <DatePicker
          id="tr-from"
          label="From"
          value={form.start}
          onChange={(e) => {
            const s = e.target.value;
            // Bookings keep their 30 days before the start unless changed by hand.
            set({
              start: s,
              end: form.end < s ? s : form.end,
              preFrom:
                form.preFrom === addDaysStr(form.start, -30) || form.preFrom > s ? addDaysStr(s, -30) : form.preFrom,
            });
          }}
          today={today}
          kind="any"
        />
        <DatePicker
          id="tr-to"
          label="To"
          value={form.end}
          onChange={(e) => set({ end: e.target.value })}
          today={today}
          min={form.start}
          kind="any"
        />
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="tr-ppl" className="eyebrow">
          Who’s going <span className="font-normal tracking-normal normal-case"> · besides you</span>
        </label>
        {form.people.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {form.people.map((p) => (
              <span key={p} className={CHIP} style={pill(true)}>
                {p}
                <button
                  type="button"
                  onClick={() => set({ people: form.people.filter((x) => x !== p) })}
                  aria-label={`Remove ${p}`}
                  className="-mr-1.5 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-ink-2 hover:text-ink"
                >
                  <X size={14} aria-hidden />
                </button>
              </span>
            ))}
          </div>
        )}
        <AddName
          id="tr-ppl"
          onAdd={(n) =>
            !form.people.some((p) => p.toLowerCase() === n.toLowerCase()) &&
            n.toLowerCase() !== YOU.toLowerCase() &&
            set({ people: [...form.people, n] })
          }
        />
        <span className="text-[13px] text-muted">They show up when you split an expense. You can add more later.</span>
      </div>

      <button
        type="button"
        onClick={() => set({ more: !form.more })}
        aria-expanded={form.more}
        className="flex cursor-pointer items-center gap-1.5 self-start border-0 bg-transparent p-0 text-sm font-semibold text-ink-2 hover:text-ink"
      >
        <ChevronRight
          size={16}
          aria-hidden
          className="transition-transform duration-200"
          style={{ transform: `rotate(${form.more ? 90 : 0}deg)` }}
        />
        {form.more ? "Hide details" : "Add details: destination, currency, notes"}
      </button>
      {form.more && (
        <div className="flex flex-col gap-3.5 rounded-[14px] bg-tile-2 p-3.5">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-3.5">
            <Labeled id="tr-dest" label="Destination">
              <input
                id="tr-dest"
                value={form.destination}
                maxLength={120}
                onChange={(e) => set({ destination: e.target.value })}
                autoComplete="off"
                className={FIELD}
              />
            </Labeled>
            <div className="flex min-w-0 flex-col gap-2">
              <span className="eyebrow">Spending in</span>
              <CurrencyChip
                size={48}
                currency={form.currency}
                open={form.curOpen}
                onToggle={() => set({ curOpen: !form.curOpen })}
                label="Spending in"
              />
            </div>
          </div>
          {form.curOpen && (
            <CurrencyList
              value={form.currency}
              onPick={(c) => set({ currency: c, curOpen: false })}
              onClose={() => set({ curOpen: false })}
            />
          )}
          <div className="flex flex-col gap-2">
            <span id="tr-kind-l" className="eyebrow">
              Kind of trip
            </span>
            <div role="radiogroup" aria-labelledby="tr-kind-l" className="flex flex-wrap gap-1.5">
              {KINDS.map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={form.kind === k}
                  onClick={() => set({ kind: form.kind === k ? null : k })}
                  className={CHIP}
                  style={pill(form.kind === k)}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
          <Labeled id="tr-notes" label="Notes">
            <textarea
              id="tr-notes"
              value={form.notes}
              rows={3}
              maxLength={1000}
              onChange={(e) => set({ notes: e.target.value })}
              className={`${FIELD} h-auto py-3 font-[inherit]`}
            />
          </Labeled>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <DatePicker
          id="tr-pre"
          label="Count bookings from"
          value={form.preFrom}
          onChange={(e) => set({ preFrom: e.target.value })}
          today={today}
          max={form.start}
          kind="any"
        />
        <span className="text-[13px] text-muted">
          Flights and stays paid between this date and the trip can be added to it.
        </span>
      </div>

      <div className="flex flex-col gap-2">
        <span id="tr-fund-l" className="eyebrow">
          Pay for it from
        </span>
        <div role="radiogroup" aria-labelledby="tr-fund-l" className={SEG}>
          {(
            [
              ["goal", "A goal"],
              ["safe", "Safe to spend"],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={form.fund === k}
              onClick={() => set({ fund: k })}
              className="min-w-0 flex-1 cursor-pointer rounded-[9px] border-0 text-[13px] font-semibold transition-[background,color] duration-200"
              style={segBtn(form.fund === k)}
            >
              {l}
            </button>
          ))}
        </div>
        <span className="text-[13px] text-pretty text-muted">
          {form.fund === "goal"
            ? "Trip spending comes out of the goal, not this cycle. If it runs past the goal, the rest comes from safe to spend."
            : "Trip spending counts against this cycle’s safe to spend, with its own limit."}
        </span>
      </div>
      {form.fund === "goal" ? (
        <Labeled id="tr-goal" label="Goal">
          <select
            id="tr-goal"
            value={form.goal}
            onChange={(e) => set({ goal: e.target.value })}
            className={`${FIELD} cursor-pointer px-3`}
          >
            {top.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} · {inr(goalHeld(g.id, goals, contributions))} saved
              </option>
            ))}
            <option value={NEW_GOAL}>+ Create a new goal</option>
          </select>
        </Labeled>
      ) : (
        <Labeled id="tr-lim" label="Trip limit">
          <span className="flex h-12 items-center gap-1.5 rounded-xl border border-line-2 bg-bg px-3.5 focus-within:border-lime">
            <span className="text-muted">{currencySymbol()}</span>
            <input
              id="tr-lim"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              value={showTyped(form.limit)}
              onChange={(e) => set({ limit: cleanAmount(e.target.value) })}
              className="tabular min-w-0 flex-1 border-0 bg-transparent text-[15px] font-semibold text-ink outline-none focus-visible:outline-none"
            />
          </span>
          {overSafe > 0 && (
            <span
              role="status"
              className="flex flex-col items-start gap-2 rounded-[14px] bg-warn-soft px-4 py-3 text-sm text-pretty"
            >
              <span className="tabular">
                That’s {inr(overSafe)} more than the {inr(Math.max(0, freeNow))} safe to spend this cycle. The limit is
                set aside when the trip starts, so safe to spend would go below {inr(0)} until payday. Nothing is taken
                from your savings.
              </span>
              <button
                type="button"
                onClick={() => set({ fund: "goal" })}
                className="h-9 cursor-pointer rounded-full border border-line-2 bg-transparent px-3.5 text-[13px] font-semibold text-ink hover:border-ink-2"
              >
                Pay from a goal instead
              </button>
            </span>
          )}
        </Labeled>
      )}
      {newGoal && (
        <div
          role="group"
          aria-label="New savings goal"
          className="flex flex-col gap-3.5 rounded-[14px] border border-line-2 bg-tile-2 p-3.5"
        >
          <span className="text-sm font-semibold">New savings goal</span>
          <Labeled id="tr-gname" label="Goal name">
            <input
              id="tr-gname"
              value={form.gName}
              maxLength={80}
              onChange={(e) => set({ gName: e.target.value })}
              placeholder={`${form.name.trim() || "Trip"} trip`}
              autoComplete="off"
              className={FIELD}
            />
          </Labeled>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-3.5">
            <Labeled id="tr-gtarget" label="Target amount">
              <input
                id="tr-gtarget"
                inputMode="decimal"
                autoComplete="off"
                placeholder={inr(0)}
                value={showTyped(form.gTarget)}
                onChange={(e) => set({ gTarget: cleanAmount(e.target.value) })}
                className={`${FIELD} tabular`}
              />
            </Labeled>
            <div className="flex min-w-0 flex-col gap-2">
              <span id="tr-gby-l" className="eyebrow">
                Target month
              </span>
              <div role="radiogroup" aria-labelledby="tr-gby-l" className={SEG}>
                {(
                  [
                    ["By a month", true],
                    ["No end date", false],
                  ] as const
                ).map(([l, v]) => (
                  <button
                    key={l}
                    type="button"
                    role="radio"
                    aria-checked={form.gDated === v}
                    onClick={() => set({ gDated: v })}
                    className="min-w-0 flex-1 cursor-pointer rounded-[9px] border-0 text-[13px] font-semibold whitespace-nowrap transition-[background,color] duration-200"
                    style={segBtn(form.gDated === v)}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {form.gDated && (
            <Labeled id="tr-gby" label="Reach it by">
              <input
                id="tr-gby"
                type="month"
                min={nextMonth(today)}
                value={gBy}
                onChange={(e) => set({ gBy: e.target.value })}
                className={`${FIELD} block appearance-none`}
              />
            </Labeled>
          )}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-3.5">
            <Labeled id="tr-gsaved" label="Already saved" optional>
              <input
                id="tr-gsaved"
                inputMode="decimal"
                autoComplete="off"
                placeholder={inr(0)}
                value={showTyped(form.gSaved)}
                onChange={(e) => set({ gSaved: cleanAmount(e.target.value) })}
                className={FIELD}
              />
            </Labeled>
            <div className="flex min-w-0 flex-col gap-2">
              <span className="eyebrow">{form.gDated ? "Monthly pace needed" : "No end date"}</span>
              <span className="tabular flex h-12 items-center text-[15px] font-semibold" aria-live="polite">
                {pace}
              </span>
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** The split's rows: you, then the people picked (you take the rounding, so you're saved last). */
const withYou = (picked: string[]) => [...picked, YOU];

/** Add / Edit trip expense. */
export function TripExpenseDialog({
  ctx,
  trip,
  tx,
  onClose,
}: {
  ctx: PopupContext;
  trip: Trip;
  tx: Tx | null;
  onClose: () => void;
}) {
  const { today, period, model } = ctx;
  const foreignRow =
    tx?.original_currency && tx.fx_rate
      ? { currency: tx.original_currency, rate: Number(tx.fx_rate), date: tx.fx_date }
      : null;
  const fx = useForeign(period.startStr, foreignRow);
  // A new expense starts in the trip's currency.
  useEffect(() => {
    if (!tx && trip.currency && trip.currency !== baseCurrency()) fx.setCurrency(trip.currency);
  }, []);
  const min = trip.pre_from > ctx.earliest ? trip.pre_from : ctx.earliest;
  const liveCards = ctx.cards.filter((c) => !c.archived_at);
  const shares0 = tx?.shares ?? {};
  const picked0 = Object.keys(shares0);
  const mine0 = tx ? Number(tx.amount) - Object.values(shares0).reduce((a, b) => a + Number(b), 0) : 0;
  const { form, set, dirty, error, setError, busy, save } = usePopupForm({
    amount: tx ? toField(Number(foreignRow ? tx.original_amount : tx.amount)) : "",
    cat: tx?.category_id ?? "",
    note: tx?.note ?? "",
    payee: tx?.payee ?? "",
    date: tx?.date ?? (today < min ? min : today > trip.end_date ? trip.end_date : today),
    method: (tx?.payment_method ?? null) as PaymentMethod | null,
    cardId: tx?.card_id ?? liveCards[0]?.id ?? null,
    splitOn: picked0.length > 0,
    // Who paid (§10): someone else paid → no method or split; your share is myShare.
    who: (tx?.paid_by ? "other" : "me") as "me" | "other",
    paidBy: tx?.paid_by ?? "",
    myShare: tx?.paid_by
      ? toField(foreignRow ? Math.round(Number(tx.my_share) / foreignRow.rate) : Number(tx.my_share))
      : "",
    people: [...new Set([...trip.people, ...picked0, ...(tx?.paid_by ? [tx.paid_by] : [])])],
    split: init("split", withYou(picked0), {
      smode: tx?.split_mode ?? "equal",
      vals:
        tx?.split_mode === "custom"
          ? { ...Object.fromEntries(picked0.map((p) => [p, toField(Number(shares0[p]))])), [YOU]: toField(mine0) }
          : {},
      ratios: Object.fromEntries(Object.entries(tx?.split_ratios ?? {}).map(([k, v]) => [k, String(v)])),
    }) as SplitValue,
  });
  const [cardMissing, setCardMissing] = useState(false);
  const amount = fx.toBase(form.amount).amount;
  const v = form.split;
  const picked = v.dests.filter((d) => d !== YOU);
  const custom = v.smode === "custom";
  const P = plan(v, amount);
  const sum = Object.values(P).reduce((a, b) => a + b, 0);
  const sp = peopleShares(v, amount);
  const offBy = custom && Math.abs(sum - amount) > toMinor(1);
  const other = form.who === "other";
  const myShare = fx.toBase(form.myShare).amount;
  const putSplit = (nv: SplitValue) => set({ split: nv.smode === "custom" ? rebalance(nv, amount) : nv });

  // A new total re-spreads the custom rows that weren't set by hand.
  const prevAmount = useRef(amount);
  useEffect(() => {
    if (prevAmount.current !== amount && custom) set({ split: rebalance(v, amount) });
    prevAmount.current = amount;
  }, [amount]);

  // Trip categories first (made as flexible ones when missing), then the other flexible ones.
  const flex = model.flex;
  const named = TRIP_CATS.map((n) => {
    const c = flex.find((x) => x.name.trim().toLowerCase() === n.toLowerCase());
    return { key: c?.id ?? `new:${n}`, name: n };
  });
  const chips = [
    ...named,
    ...flex.filter((c) => !named.some((n) => n.key === c.id)).map((c) => ({ key: c.id, name: c.name })),
  ];
  // An entry on a category not offered here (a fixed bill) keeps it.
  if (form.cat && !chips.some((c) => c.key === form.cat))
    chips.push({ key: form.cat, name: model.byId.get(form.cat)?.name ?? "Category" });

  const submit = () => {
    if (!fx.rateOk) return setError("Enter the exchange rate for this cycle.");
    if (amount <= 0) return setError(`Enter an amount above ${inr(0)}.`);
    if (!other && form.method === "cash" && notWhole(amount)) return setError(CASH_WHOLE);
    if (!form.cat) return setError("Pick a category.");
    const note = form.note.trim();
    if (!note) return setError("Add a note so you know what it was.");
    if (form.date < min || form.date > trip.end_date)
      return setError(`Pick a day from ${shortDate(min)} to ${shortDate(trip.end_date)}.`);
    const paidBy = form.paidBy.trim();
    if (other) {
      if (!paidBy) return setError("Pick who paid.");
      if (!(myShare > 0)) return setError("Enter your share of it.");
      if (myShare > amount) return setError(`Your share can’t be more than ${inr(amount)}.`);
    } else if (form.splitOn) {
      if (!picked.length) return setError("Pick who you paid for, or turn off “I paid for others”.");
      const why = check(v, amount);
      if (why) return setError(why);
      if (sp.mine < 0) return setError(`Their shares add up to more than ${inr(amount)}.`);
    }
    const card_id = !other && form.method === "credit_card" ? form.cardId : null;
    if (!other && form.method === "credit_card" && !card_id) return setCardMissing(true);
    const shares = !other && form.splitOn ? sp.shares : null;
    const others = shares ? Object.values(shares).reduce((a, b) => a + b, 0) : 0;
    const db = createClient();
    save(
      async () => {
        let category_id = form.cat;
        if (category_id.startsWith("new:")) {
          const c = await db
            .from("categories")
            .insert({ user_id: ctx.userId, name: category_id.slice(4), type: "flexible", monthly_limit: 0 })
            .select("id")
            .single();
          if (c.error) return c;
          category_id = c.data.id;
        }
        return db.rpc("save_trip_expense", {
          p_id: tx?.id ?? null,
          p_trip: trip.id,
          p: {
            amount,
            date: form.date,
            category_id,
            note,
            payee: form.payee.trim() || null,
            payment_method: other ? null : form.method,
            card_id,
            paid_by: other ? paidBy : null,
            my_share: other ? myShare : null,
            ...fx.toBase(form.amount).original,
            shares,
            split_mode: shares ? v.smode : null,
            split_ratios:
              shares && v.smode === "ratio"
                ? Object.fromEntries(v.dests.map((k) => [k, parseFloat(v.ratios?.[k] ?? "1") || 0]))
                : null,
          },
        });
      },
      async (id) => {
        onClose();
        if (tx) return ctx.saved("Expense updated");
        await ctx.saved(
          other
            ? `Added ${inr(myShare)} to ${trip.name} · you owe ${paidBy} ${inr(myShare)}`
            : `Added ${inr(amount)} to ${trip.name}${others ? ` · ${inr(others)} to get back` : ""}`,
          () => db.rpc("bulk_delete", { p_ids: [id as string] }),
        );
      },
    );
  };

  const remove = () => {
    if (!tx) return;
    const db = createClient();
    save(
      () => db.rpc("bulk_delete", { p_ids: [tx.id] }),
      async (snapshot) => {
        onClose();
        await ctx.saved(`${tx.note || "Expense"} deleted`, () => db.rpc("restore_rows", { p_rows: snapshot }));
      },
    );
  };

  const status = !picked.length
    ? "Pick who you paid for."
    : offBy
      ? `Shares add up to ${inr(sum)} of ${inr(amount)} · ${sum < amount ? `${inr(amount - sum)} unassigned` : `${inr(sum - amount)} too much`}`
      : sp.mine < 0
        ? `Their shares add up to more than ${inr(amount)}.`
        : `Your share ${inr(sp.mine)} · ${picked.map((p) => `${p} ${inr(sp.shares[p] ?? 0)}`).join(" · ")}`;
  const bad = !!picked.length && (offBy || sp.mine < 0);

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={trip.name}
      title={tx ? "Edit expense" : "Add expense"}
      size="lg"
      dirty={dirty}
      error={error}
      onSubmit={submit}
      busy={busy}
      submitLabel={
        busy
          ? "Saving…"
          : error === SAVE_FAILED
            ? "Try again"
            : tx
              ? "Save"
              : amount > 0
                ? `Add ${inr(amount)}`
                : "Add expense"
      }
    >
      <AmountField
        id="tx-amt"
        value={form.amount}
        onChange={(a) => set({ amount: a })}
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
        <RateLine fx={fx} typed={form.amount} cycleStart={period.startStr} ownRate id="tx" />
      </AmountField>

      <div className="flex flex-col gap-2">
        <span id="tx-cat-l" className="eyebrow">
          Category
        </span>
        <div role="radiogroup" aria-labelledby="tx-cat-l" className="flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              role="radio"
              aria-checked={form.cat === c.key}
              onClick={() => set({ cat: c.key })}
              className={CHIP}
              style={pill(form.cat === c.key)}
            >
              {c.name}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-3.5">
        <Labeled id="tx-note" label="Note">
          <input
            id="tx-note"
            value={form.note}
            maxLength={200}
            onChange={(e) => set({ note: e.target.value })}
            placeholder="Dinner at the beach shack"
            autoComplete="off"
            className={FIELD}
          />
        </Labeled>
        <Labeled id="tx-payee" label="Paid to" optional>
          <input
            id="tx-payee"
            value={form.payee}
            maxLength={120}
            onChange={(e) => set({ payee: e.target.value })}
            placeholder="Shop or person"
            autoComplete="off"
            className={FIELD}
          />
        </Labeled>
      </div>
      <div className="flex flex-col gap-2">
        <DatePicker
          id="tx-date"
          label="Date"
          value={form.date}
          onChange={(e) => set({ date: e.target.value })}
          today={today}
          min={min}
          max={trip.end_date}
          kind="any"
        />
        <span className="text-[13px] text-muted">
          {form.date < trip.start_date ? "Before the trip, so it counts as a booking." : "During the trip."}
        </span>
      </div>

      <div className="flex flex-col gap-2">
        <span id="tx-who" className="eyebrow">
          Who paid
        </span>
        <div role="radiogroup" aria-labelledby="tx-who" className={SEG}>
          {(
            [
              ["me", "I paid"],
              ["other", "Someone else paid"],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={form.who === k}
              onClick={() => set({ who: k })}
              className="min-w-0 flex-1 cursor-pointer rounded-[9px] border-0 text-sm font-semibold transition-[background,color] duration-200"
              style={segBtn(form.who === k)}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      {other ? (
        <div className="flex flex-col gap-3.5 rounded-[14px] border border-line-2 p-4">
          <div className="flex flex-col gap-2">
            <span className="text-sm font-semibold">Who paid for it?</span>
            <div className="flex flex-wrap gap-1.5">
              {form.people.map((p) => {
                const on = form.paidBy === p;
                return (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set({ paidBy: p })}
                    className={CHIP}
                    style={pill(on)}
                  >
                    {on ? "✓ " : ""}
                    {p}
                  </button>
                );
              })}
            </div>
            <AddName
              id="tx-payer"
              small
              onAdd={(n) => {
                if (n.toLowerCase() === YOU.toLowerCase()) return;
                const known = form.people.find((p) => p.toLowerCase() === n.toLowerCase()) ?? n;
                set({ paidBy: known, people: form.people.includes(known) ? form.people : [...form.people, known] });
              }}
            />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="tx-share" className="text-sm font-semibold">
              Your share
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["Half", 2],
                  ["A third", 3],
                  ["All of it", 1],
                ] as const
              ).map(([l, n]) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => set({ myShare: String(Math.round(((parseFloat(form.amount) || 0) / n) * 100) / 100) })}
                  className="h-8 cursor-pointer rounded-full border border-line-2 bg-transparent px-3 text-[13px] font-semibold text-ink hover:border-ink-2"
                >
                  {l}
                </button>
              ))}
              <span className="flex h-10 w-[130px] items-center gap-1 rounded-xl border border-line-2 bg-tile-2 px-3 focus-within:border-lime">
                <span className="text-muted">{currencySymbol(fx.currency)}</span>
                <input
                  id="tx-share"
                  inputMode="decimal"
                  autoComplete="off"
                  value={showTyped(form.myShare)}
                  onChange={(e) => set({ myShare: cleanAmount(e.target.value) })}
                  placeholder="0"
                  className="tabular min-w-0 flex-1 border-0 bg-transparent text-[15px] font-semibold text-ink outline-none focus-visible:outline-none"
                />
              </span>
            </div>
            {form.paidBy && myShare > 0 && (
              <span
                className="tabular text-[13px] text-pretty"
                style={{ color: myShare > amount ? "var(--danger)" : "var(--ink-2)" }}
              >
                You owe {form.paidBy} {inr(myShare)}. Only your share counts toward the trip; paying it back later
                doesn’t count again.
              </span>
            )}
          </div>
        </div>
      ) : (
        <>
          <MethodPicker id="tx-method" value={form.method} onChange={(method) => set({ method })} />
          {form.method === "credit_card" && (
            <CardBox
              ctx={ctx}
              id="tx-card"
              where="expense"
              value={form.cardId}
              onChange={(cardId) => set({ cardId })}
              missing={cardMissing}
              exceptId={tx?.id}
            />
          )}
          {form.method === "cash" && ctx.cash && <CashBox now={ctx.cash.now} low={ctx.cash.low} amount={amount} />}

          <SwitchRow
            title="I paid for others too"
            sub="Only your share counts toward the trip. Track what the others owe you."
            on={form.splitOn}
            onToggle={() => set({ splitOn: !form.splitOn })}
          >
            <div className="flex flex-col gap-3 pt-3.5">
              <div className="flex flex-wrap gap-1.5">
                {form.people.map((p) => {
                  const on = picked.includes(p);
                  return (
                    <button
                      key={p}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        putSplit({
                          ...v,
                          dests: withYou(on ? picked.filter((x) => x !== p) : [...picked, p]),
                          locked: (v.locked ?? []).filter((x) => x !== p),
                        })
                      }
                      className={CHIP}
                      style={pill(on)}
                    >
                      {on ? "✓ " : ""}
                      {p}
                    </button>
                  );
                })}
              </div>
              <AddName
                id="tx-ppl"
                small
                onAdd={(n) => {
                  if (n.toLowerCase() === YOU.toLowerCase()) return;
                  const known = form.people.find((p) => p.toLowerCase() === n.toLowerCase()) ?? n;
                  const nv = { ...v, dests: withYou([...new Set([...picked, known])]) };
                  set({
                    people: form.people.includes(known) ? form.people : [...form.people, known],
                    split: custom ? rebalance(nv, amount) : nv,
                  });
                }}
              />
              <div
                role="radiogroup"
                aria-label="How to split it"
                className="flex gap-0.5 rounded-full border border-line p-[3px]"
              >
                {(
                  [
                    ["equal", "Equally"],
                    ["custom", "Custom amounts"],
                    ["ratio", "By ratio"],
                  ] as const
                ).map(([k, l]) => {
                  const on = v.smode === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() =>
                        set({
                          split:
                            k === "custom" ? rebalance({ ...v, smode: k, locked: [] }, amount) : { ...v, smode: k },
                        })
                      }
                      className="min-h-9 min-w-0 flex-1 cursor-pointer rounded-full border-0 px-2 py-1 text-[13px] font-semibold transition-[background,color] duration-200"
                      style={{
                        background: on ? "var(--ink)" : "transparent",
                        color: on ? "var(--bg)" : "var(--muted)",
                      }}
                    >
                      {l}
                    </button>
                  );
                })}
              </div>
              {picked.length > 0 && (
                <div className="flex flex-col border-t border-line">
                  {[YOU, ...picked].map((k, i) => {
                    const rid = `tx-r${i}`;
                    return (
                      <div
                        key={k}
                        className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-line py-2.5"
                      >
                        <span className="flex min-w-0 flex-[1_1_120px] flex-col">
                          <label
                            htmlFor={custom || v.smode === "ratio" ? rid : undefined}
                            className="text-sm font-semibold"
                          >
                            {k}
                          </label>
                          {custom && (
                            <span className="text-xs text-muted">
                              {(v.locked ?? []).includes(k) ? "Set by you" : "Adjusts automatically"}
                            </span>
                          )}
                        </span>
                        {v.smode === "ratio" && (
                          <span className="flex h-10 w-[100px] items-center gap-1 rounded-[10px] border border-line-2 bg-bg px-2.5 focus-within:border-lime">
                            <input
                              id={rid}
                              inputMode="decimal"
                              autoComplete="off"
                              placeholder="1"
                              value={v.ratios?.[k] ?? "1"}
                              onChange={(e) =>
                                set({
                                  split: { ...v, ratios: { ...v.ratios, [k]: e.target.value.replace(/[^0-9.]/g, "") } },
                                })
                              }
                              className="tabular w-full min-w-0 flex-1 border-0 bg-transparent p-0 text-right text-[15px] font-semibold text-ink outline-none"
                            />
                            <span className="text-xs text-muted">parts</span>
                          </span>
                        )}
                        {custom ? (
                          <span className="flex h-10 w-[130px] items-center gap-1 rounded-[10px] border border-line-2 bg-bg px-2.5 focus-within:border-lime">
                            <span className="text-muted">{currencySymbol()}</span>
                            <input
                              id={rid}
                              inputMode="decimal"
                              autoComplete="off"
                              placeholder="0"
                              value={showTyped(v.vals?.[k] ?? "")}
                              onChange={(e) => set({ split: rebalance(v, amount, k, cleanAmount(e.target.value)) })}
                              className="tabular w-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[15px] font-semibold text-ink outline-none"
                            />
                          </span>
                        ) : (
                          <span className="tabular min-w-[84px] text-right text-[15px] font-bold">
                            {inr(k === YOU ? sp.mine : (sp.shares[k] ?? 0))}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              <span
                role="status"
                className="tabular text-[13px] font-semibold text-pretty"
                style={{ color: bad ? "var(--danger)" : "var(--ink-2)" }}
              >
                {status}
              </span>
            </div>
          </SwitchRow>
        </>
      )}

      {tx && (
        <button
          type="button"
          onClick={remove}
          disabled={busy}
          className="flex cursor-pointer items-center gap-2 self-start border-0 bg-transparent py-1 text-sm font-semibold text-danger disabled:opacity-60"
        >
          <Trash2 size={14} aria-hidden />
          Delete
        </button>
      )}
    </Dialog>
  );
}
