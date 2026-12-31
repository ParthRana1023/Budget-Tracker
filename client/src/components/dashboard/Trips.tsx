"use client";

// Trips (handoff v6 §7, Trips.dc.html, screenshots 07–09, 13) and the Dashboard tile (§2). The
// figures come from lib/trips.mjs (your share only, D7; the goal draw, D8). Writes go through the trips
// RPCs (save_trip, save_trip_expense, tag_trip, end_trip, undo_end_trip) and repayment entries.

import { useEffect, useState, useMemo } from "react";
import { ArrowRight, Check, ChevronDown, Copy, HandCoins, Plus, TriangleAlert, X } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { addDaysStr, shortDate } from "@/lib/cycle.mjs";
import { formatTrimmed, inr } from "@/lib/money.mjs";
import { methodLabel } from "@/lib/paymentMethods.mjs";
import { liveGoals } from "@/lib/rollover.mjs";
import {
  allTripsStats,
  backByTx,
  bookable,
  daysBetween,
  goalHeld,
  mine,
  openTrips,
  outByTx,
  statusOf,
  summarize,
} from "@/lib/trips.mjs";
import { check, exact, init, last, remember, revive, type SplitValue } from "@/lib/moneySplit.mjs";
import { TO_SAVINGS, TO_SPEND } from "@/lib/investments.mjs";
import Dialog from "../ui/Dialog";
import DatePicker from "../ui/DatePicker";
import { useToast } from "../ui/Toast";
import MoneySplit, { type SplitGoal } from "../MoneySplit";
import { AmountInput, goalLabel, placedText, savingsPlace, SPEND_PLACE, type Act } from "./Investments";
import { CASH_WHOLE, notWhole, paise, toField } from "./popups/parts";
import type { PopupContext } from "./popups/context";
import type { Contribution, Goal, Trip, Tx } from "./types";
import { TripDialog, TripExpenseDialog } from "./TripDialogs";
import { AllTrips, TripAnalysis } from "./TripCharts";
import type { CategoryChartColor } from "@/lib/chartColors.mjs";
import ReimburseDialog, { type ReimburseOpen } from "./TripReimburse";
import GroupTrip from "./GroupTrip";
import ExpenseShareDetails from "./ExpenseShareDetails";
import { LegacyTripReceiptDialog, receiptAmounts } from "./TripBookingPicker";
import { canLinkTripReceipt, isSharedTripReceipt } from "@/lib/tripSettlement.mjs";
import CountUp from "@/components/ui/CountUp";
import { useNewRows } from "@/lib/motion";

const FAIL = "Couldn’t save. Check your connection and try again.";
const CARD = "flex flex-col rounded-[18px] border border-line bg-tile px-6 py-5 max-[480px]:px-4";
const H2 = "m-0 font-serif text-[28px] leading-none font-normal";
const range = (t: Trip) => `${shortDate(t.start_date)} – ${shortDate(t.end_date)}`;
const weekday = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
type Summary = ReturnType<typeof summarize>;

/** Open trips, the one shown (picked, else the active one, else the next upcoming) and its figures. */
function useTrip(
  trips: Trip[],
  picked: string | null,
  entries: Tx[],
  goals: Goal[],
  contributions: Contribution[],
  today: string,
) {
  const { open, first } = openTrips(trips, today);
  const trip = open.find((t) => t.id === picked) ?? first;
  const held = trip?.fund === "goal" ? goalHeld(trip.goal_id, goals, contributions) : 0;
  const sm = trip ? summarize(trip, entries, { today, goalHeld: held }) : null;
  return { open, trip, held, sm };
}

/** "19 Dec · in 33 days" (months after 60 days). */
const inDays = (t: Trip, today: string) => {
  const n = daysBetween(today, t.start_date);
  return `${shortDate(t.start_date)} · in ${n === 1 ? "1 day" : n < 60 ? `${n} days` : `${Math.round(n / 30)} months`}`;
};

/** Lime up to the budget, amber past it (the tile's 6px bar). */
function SimpleBar({ sm }: { sm: Summary }) {
  const total = Math.max(sm.spent, sm.budget) || 1;
  return (
    <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-track" aria-hidden>
      <span
        data-grow
        className="rounded-full bg-spent"
        style={{ width: `${(Math.min(sm.spent, sm.budget) / total) * 100}%` }}
      />
      {sm.over > 0 && (
        <span data-grow className="rounded-full bg-warn" style={{ width: `${(sm.over / total) * 100}%` }} />
      )}
    </div>
  );
}

/** The Dashboard's Trips tile (handoff §2), always shown. */
export function TripsCard({
  trips,
  entries,
  goals,
  contributions,
  today,
  onOpen,
}: {
  trips: Trip[];
  entries: Tx[];
  goals: Goal[];
  contributions: Contribution[];
  today: string;
  onOpen: () => void;
}) {
  const { open, trip, sm } = useTrip(trips, null, entries, goals, contributions, today);
  const live = sm && !sm.upcoming && !sm.done;
  const planned = open.length > 1 ? ` · +${open.length - 1} planned` : "";
  // Shown under Coming up only while a trip is open (v8 §1.1); Trips is in the account menu.
  if (!trip) return null;
  return (
    <section
      aria-labelledby="trip-h"
      className="flex min-w-0 flex-[1_1_300px] flex-col gap-2.5 rounded-[18px] border border-line bg-tile p-[22px]"
      style={{ animationDelay: ".55s" }}
    >
      <span id="trip-h" className="eyebrow">
        {!trip || !sm
          ? "Trips"
          : (sm.upcoming
              ? `Trip · ${trip.name} · from ${shortDate(trip.start_date)}`
              : sm.done
                ? `Trip · ${trip.name} · finished`
                : `Trip · ${trip.name} · day ${sm.dayN} of ${sm.len}`) + planned}
      </span>
      {trip && sm ? (
        <>
          <span className="tabular flex flex-wrap items-baseline gap-x-2">
            <span className="font-serif text-[44px] leading-none">
              <CountUp text={inr(sm.spent)} />
            </span>
            <span className="text-sm text-ink-2">of {inr(sm.budget)}</span>
          </span>
          <SimpleBar sm={sm} />
          {sm.over > 0 ? (
            <span className="tabular text-[13px] font-semibold text-warn">
              {trip.fund === "goal"
                ? `${inr(sm.over)} past the goal, from safe to spend`
                : `${inr(sm.over)} over the trip limit`}
            </span>
          ) : live && sm.projOver > 0 ? (
            <span className="tabular text-[13px] font-semibold text-warn">
              About {inr(sm.projOver)} over by the end
            </span>
          ) : (
            <span className="tabular text-sm text-ink-2">{inr(sm.left)} left in trip budget</span>
          )}
        </>
      ) : (
        <p className="m-0 text-sm text-pretty text-ink-2">
          No trip right now. Add one with its dates, and pay for it from a goal or from safe to spend.
        </p>
      )}
      <button
        type="button"
        onClick={onOpen}
        className="mt-auto -mb-2.5 -ml-0.5 flex min-h-11 cursor-pointer items-center gap-1.5 self-start border-0 bg-transparent px-0.5 text-[13px] font-semibold text-lime-text"
      >
        {trip ? `Open ${trip.name}` : "Plan a trip"}
        <ArrowRight size={14} aria-hidden />
      </button>
    </section>
  );
}

/** The Trips page. */
export default function Trips({
  groupEdit,
  onGroupEditHandled,
  groupReceipt,
  onGroupReceiptHandled,
  ctx,
  categoryColor,
  trips,
  goals,
  contributions,
  act,
  planGoal,
  onPlanned,
}: {
  groupEdit?: { tripId: string; entryId: string } | null;
  onGroupEditHandled?: () => void;
  groupReceipt?: { tripId: string; entryId: string } | null;
  onGroupReceiptHandled?: () => void;
  ctx: PopupContext;
  categoryColor: CategoryChartColor;
  trips: Trip[];
  goals: Goal[];
  /** In today's base currency. */
  contributions: Contribution[];
  act: Act;
  /** A goal's ⋯ "Plan a trip with it": opens New trip with it picked. */
  planGoal?: string | null;
  onPlanned?: () => void;
}) {
  useNewRows(
    "data-row-trip",
    useMemo(() => trips.map((t) => t.id), [trips]),
  );
  useNewRows(
    "data-txr",
    useMemo(() => ctx.transactions.map((t) => t.id), [ctx.transactions]),
  );
  const { today } = ctx;
  const toast = useToast();
  const entries = ctx.transactions;
  const [picked, setPicked] = useState<string | null>(groupEdit?.tripId ?? groupReceipt?.tripId ?? null);
  // "all", a past trip's id, or null (an open trip).
  const [view, setView] = useState<string | null>(
    trips.some((t) => t.id === groupEdit?.tripId && t.ended_at) ? groupEdit!.tripId : null,
  );
  const [pastOpen, setPastOpen] = useState(false);
  const { open, trip, held, sm } = useTrip(trips, picked, entries, goals, contributions, today);
  const heldOf = (t: { fund: string; ended_at?: string | null; goal_id?: string | null }) =>
    t.fund === "goal" && !t.ended_at ? goalHeld(t.goal_id, goals, contributions) : 0;
  const stats = allTripsStats(trips, entries, today, heldOf);
  const pastTrip = view && view !== "all" ? trips.find((t) => t.id === view && t.ended_at) : undefined;
  const go = (v: string | null, pick?: string) => {
    setView(v);
    if (pick) setPicked(pick);
    if (v && v !== "all") setPastOpen(true);
    window.scrollTo(0, 0);
  };
  const activeOther = open.find((t) => t.id !== trip?.id && statusOf(t, today) === "active");
  const past = trips.filter((t) => t.ended_at).sort((a, b) => (a.start_date < b.start_date ? 1 : -1));
  const goalOf = (t: Trip) => goals.find((g) => g.id === t.goal_id);
  const catName = (id: string | null | undefined) => ctx.model.byId.get(id ?? "")?.name ?? "Other";
  const [form, setForm] = useState<{ edit: Trip | null; goalId?: string } | null>(null);
  const [expense, setExpense] = useState<{ tx: Tx | null } | null>(null);
  const [paying, setPaying] = useState<ReimburseOpen | null>(null);
  const [picking, setPicking] = useState(false);
  const [legacyReceipt, setLegacyReceipt] = useState<Tx | null>(null);
  const [ending, setEnding] = useState(false);

  useEffect(() => {
    if (!planGoal) return;
    setForm({ edit: null, goalId: planGoal });
    onPlanned?.();
  }, [planGoal]);

  const db = () => createClient();
  const untag = (t: Tx, from: Trip) =>
    act(
      () => db().rpc("tag_trip", { p_tx: t.id, p_trip: null }),
      `Removed ${t.note || catName(t.category_id)} from ${from.name}`,
      FAIL,
      () => db().rpc("tag_trip", { p_tx: t.id, p_trip: from.id }),
    );
  // Cancel trip (upcoming only): deletes it; its bookings go back to regular spending. Undo restores both.
  const cancel = (t: Trip) => {
    const n = entries.filter((e) => e.trip_id === t.id && e.type === "expense").length;
    void act(
      () => db().rpc("cancel_trip", { p_trip: t.id }),
      `${t.name} cancelled${n ? ` · ${n} booking${n === 1 ? "" : "s"} moved back to regular spending` : ""}`,
      t.group_currency ? "Couldn’t cancel this trip. Remove any group expenses and payments first." : FAIL,
      (data) => db().rpc("restore_trip", { p: data }),
    );
  };
  const copyReminder = async (name: string, left: number, t: Trip) => {
    try {
      await navigator.clipboard.writeText(
        `Hi ${name}, your share for ${t.name} comes to ${inr(left)}. Send it over when you can. Thanks!`,
      );
      toast(`Reminder for ${name} copied`);
    } catch {
      toast("Couldn’t copy. Try again.", { error: true });
    }
  };

  // How a payment was made, in a repayment sub-line (§7).
  const PMN: Record<string, string> = { upi: "UPI", cash: "cash", other: "other", offset: "netting off" };
  const paidLine = (last: Tx | undefined, done: boolean) =>
    last
      ? ` · ${done ? "paid back" : "last paid"} ${shortDate(last.date)}${PMN[last.payment_method ?? "upi"] ? ` by ${PMN[last.payment_method ?? "upi"]}` : ""}${last.via ? ` · via ${last.via}` : ""}`
      : "";
  const subRow = (
    key: string,
    name: string,
    sub: string,
    status: string,
    color: string,
    action?: [string, () => void],
  ) => (
    <div key={key} role="listitem" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2">
      <span
        aria-hidden
        className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-tile-2 text-xs font-bold text-ink-2"
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
      <span className="flex min-w-0 flex-[1_1_160px] flex-col">
        <span className="text-sm font-semibold">{name}</span>
        <span className="tabular text-xs text-pretty text-muted">{sub}</span>
      </span>
      <span className="tabular flex items-center gap-1 text-[13px] font-semibold" style={{ color }}>
        {status.startsWith("✓") && <Check size={14} aria-hidden />}
        {status.replace(/^✓ /, "")}
      </span>
      {action && (
        <button
          type="button"
          onClick={action[1]}
          className="h-9 cursor-pointer rounded-full border border-line-2 bg-transparent px-3.5 text-[13px] font-semibold text-ink hover:bg-tile-2"
        >
          {action[0]}
        </button>
      )}
    </div>
  );
  // Under each split expense: who owes you on it, or the person who paid it for you (§7).
  const repayments = (t: Tx, from: Trip) => {
    if (t.paid_by) {
      const ob = outByTx(from, entries);
      const sh = Number(t.my_share ?? 0);
      const paid = ob.back[t.id]?.[t.paid_by] ?? 0;
      const done = paid >= sh;
      return (
        <ExpenseShareDetails title="You owe" total={done ? "Paid back" : `${formatTrimmed(sh - paid)} to pay back`}>
          <div role="list" aria-label="What you owe on this expense">
            {subRow(
              t.paid_by,
              `${t.paid_by} paid`,
              `${inr(Number(t.amount))} in all · your share ${inr(sh)}${paid > 0 ? paidLine(ob.last[`${t.id}|${t.paid_by}`] as Tx, done) : ""}`,
              done ? "✓ Paid back" : paid > 0 ? `${inr(paid)} of ${inr(sh)} paid` : `You owe ${inr(sh)}`,
              done ? "var(--lime-text)" : "var(--warn)",
              done ? undefined : ["Pay back", () => setPaying({ trip: from, dir: "out", person: t.paid_by!, tx: t })],
            )}
          </div>
        </ExpenseShareDetails>
      );
    }
    const names = Object.keys(t.shares ?? {});
    if (!names.length) return null;
    const bb = backByTx(from, entries);
    const outstanding = names.reduce(
      (total, name) => total + Math.max(0, Number(t.shares![name]) - (bb.back[t.id]?.[name] ?? 0)),
      0,
    );
    return (
      <ExpenseShareDetails
        title="Owed by"
        total={outstanding ? `${formatTrimmed(outstanding)} to get back` : "All settled"}
      >
        <div role="list" aria-label="Who owes you for this expense">
          {names.map((p) => {
            const sh = Number(t.shares![p]);
            const back = bb.back[t.id]?.[p] ?? 0;
            const done = back >= sh;
            return subRow(
              p,
              p,
              `Share ${inr(sh)}${back > 0 ? paidLine(bb.last[`${t.id}|${p}`] as Tx, done) : ""}`,
              done ? `✓ ${inr(sh)} back` : back > 0 ? `${inr(back)} of ${inr(sh)} back` : `Owes ${inr(sh)}`,
              done ? "var(--lime-text)" : back > 0 ? "var(--ink)" : "var(--ink-2)",
              done ? undefined : ["Record", () => setPaying({ trip: from, dir: "in", person: p, tx: t })],
            );
          })}
        </div>
      </ExpenseShareDetails>
    );
  };

  const row = (t: Tx, from: Trip) => {
    const shares = Object.keys(t.shares ?? {});
    const sub = [
      catName(t.category_id),
      t.paid_by ? `Paid by ${t.paid_by}` : methodLabel(t.payment_method),
      shares.length ? `Split with ${shares.join(", ")}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <div
        key={t.id}
        data-txr={t.id}
        className="flex flex-col border-t border-line first:border-t-0"
        data-testid="trip-row"
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setExpense({ tx: t })}
            className="flex min-h-[60px] min-w-0 flex-1 cursor-pointer items-center gap-3 border-0 bg-transparent py-2.5 text-left text-ink"
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-semibold">{t.note || catName(t.category_id)}</span>
              <span className="truncate text-[13px] text-muted">{sub}</span>
            </span>
            <span className="flex flex-none flex-col items-end">
              <span className="tabular font-bold">{inr(Number(t.amount))}</span>
              {(shares.length > 0 || t.paid_by) && (
                <span className="tabular text-[13px] text-muted">Yours {inr(mine(t))}</span>
              )}
            </span>
          </button>
          {/* Someone else paid it: it only exists as a trip expense. */}
          {!t.paid_by && (
            <button
              type="button"
              onClick={() => untag(t, from)}
              aria-label={`Remove ${t.note || "this expense"} from the trip`}
              title="Remove from the trip"
              className="flex h-10 w-10 flex-none cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-muted hover:bg-tile-2 hover:text-ink"
            >
              <X size={16} aria-hidden />
            </button>
          )}
        </div>
        {repayments(t, from)}
      </div>
    );
  };

  const people = (t: Trip, list: Summary["people"]) =>
    list.map((p) => (
      <div
        key={p.name}
        className="flex flex-wrap items-center gap-3 border-t border-line py-3 first:border-t-0"
        data-testid="owed-row"
      >
        <span
          aria-hidden
          className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-tile-2 font-bold text-ink-2"
        >
          {p.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="flex min-w-0 flex-[1_1_180px] flex-col gap-1.5">
          <span className="flex flex-wrap justify-between gap-x-3">
            <span className="font-semibold">{p.name}</span>
            <span
              className="tabular text-[13px] font-semibold"
              style={{ color: p.left ? "var(--ink-2)" : "var(--lime-text)" }}
            >
              {p.left ? `${inr(p.left)} to go` : "Settled"}
            </span>
          </span>
          <span className="flex h-1.5 overflow-hidden rounded-full bg-track" aria-hidden>
            <span
              data-grow
              className="rounded-full bg-lime"
              style={{ width: `${p.owed ? Math.min(100, (p.back / p.owed) * 100) : 100}%` }}
            />
          </span>
          <span className="tabular text-[13px] text-muted">
            {inr(p.back)} of {inr(p.owed)} back · {p.items} {p.items === 1 ? "expense" : "expenses"}
          </span>
        </span>
        {p.left > 0 && (
          <span className="flex flex-none gap-2">
            <button
              type="button"
              onClick={() => copyReminder(p.name, p.left, t)}
              aria-label={`Copy a reminder for ${p.name}`}
              title="Copy a reminder"
              className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-line-2 bg-transparent text-ink-2 hover:bg-tile-2 hover:text-ink"
            >
              <Copy size={15} aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => setPaying({ trip: t, dir: "in", person: p.name })}
              className="h-10 cursor-pointer rounded-full border-0 bg-ink px-3.5 text-[13px] font-bold whitespace-nowrap text-bg"
            >
              Record payment
            </button>
          </span>
        )}
      </div>
    ));

  // You owe (§8): people who paid for you, with what they owe you netted in the sub line.
  const youOwe = (t: Trip, sm: Summary) => (
    <section aria-labelledby="iowe-h" className={CARD}>
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line pb-4">
        <h2 id="iowe-h" className={H2}>
          You owe
        </h2>
        <span className="tabular text-sm text-ink-2">
          {sm.oweLeft ? `${inr(sm.oweLeft)} to pay back` : "All paid back"}
        </span>
      </span>
      {sm.owing.map((p) => {
        const theirs = sm.people.find((q) => q.name === p.name)?.left ?? 0;
        const net = theirs - p.left;
        return (
          <div
            key={p.name}
            className="flex flex-wrap items-center gap-3 border-t border-line py-3 first:border-t-0"
            data-testid="owe-row"
          >
            <span
              aria-hidden
              className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-tile-2 font-bold text-ink-2"
            >
              {p.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="flex min-w-0 flex-[1_1_180px] flex-col gap-1.5">
              <span className="flex flex-wrap justify-between gap-x-3">
                <span className="font-semibold">{p.name}</span>
                <span
                  className="tabular text-[13px] font-semibold"
                  style={{ color: p.left ? "var(--warn)" : "var(--lime-text)" }}
                >
                  {p.left ? `${inr(p.left)} to pay` : "Paid back"}
                </span>
              </span>
              <span className="flex h-1.5 overflow-hidden rounded-full bg-track" aria-hidden>
                <span
                  data-grow
                  className="rounded-full bg-ink-2"
                  style={{ width: `${p.owe ? Math.min(100, (p.paid / p.owe) * 100) : 100}%` }}
                />
              </span>
              <span className="tabular text-[13px] text-pretty text-muted">
                {inr(Math.min(p.paid, p.owe))} of {inr(p.owe)} paid · {p.items} {p.items === 1 ? "expense" : "expenses"}
                {theirs > 0
                  ? ` · they owe you ${inr(theirs)}, net ${net >= 0 ? `they owe you ${inr(net)}` : `you owe ${inr(-net)}`}`
                  : ""}
              </span>
            </span>
            {p.left > 0 && (
              <button
                type="button"
                onClick={() => setPaying({ trip: t, dir: "out", person: p.name })}
                className="h-10 flex-none cursor-pointer rounded-full border-0 bg-ink px-3.5 text-[13px] font-bold whitespace-nowrap text-bg"
              >
                Pay back
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
  // Owed to you (§8, v6), past trips too while anything is outstanding (decision F).
  const owedSection = (t: Trip, sm: Summary) => (
    <section aria-labelledby="owe-h" className={CARD}>
      <details key={t.id} open className="group/owed">
        <summary className="cursor-pointer list-none rounded-lg [&::-webkit-details-marker]:hidden">
          <h2 className={`${H2} flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1`}>
            <span id="owe-h" className="mr-auto">
              Owed to you
            </span>
            {sm.people.length > 0 && (
              <span className="tabular font-sans text-sm text-ink-2">
                {sm.outstanding ? `${inr(sm.outstanding)} to get back` : "All settled"}
              </span>
            )}
            <ChevronDown
              size={18}
              aria-hidden
              className="shrink-0 text-muted transition-transform group-open/owed:rotate-180 motion-reduce:transition-none"
            />
          </h2>
        </summary>
        <div className="mt-3 border-t border-line">
          {sm.people.length ? (
            people(t, sm.people)
          ) : (
            <p className="m-0 pt-4 text-sm text-pretty text-ink-2">
              When you pay for others, turn on “I paid for others” on the expense. What each person owes shows up here.
            </p>
          )}
        </div>
      </details>
    </section>
  );
  const names = (list: string[]) =>
    list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
  // The hero's share line (§3).
  const shareLine = (sm: Summary) => {
    const first =
      sm.forOthers > 0
        ? `Your share. You paid ${inr(sm.paid)} in all; ${inr(sm.forOthers)} was for others${sm.outstanding > 0 ? `, ${inr(sm.outstanding)} of it still to come back.` : ", all of it paid back."}`
        : `Your share. You paid ${inr(sm.paid)} in all.`;
    const who = names(sm.owing.map((p) => p.name));
    const back = sm.oweTotal - sm.oweLeft;
    const second = !sm.oweTotal
      ? ""
      : !back
        ? ` You owe ${inr(sm.oweLeft)} for things ${who} paid.`
        : sm.oweLeft
          ? ` ${who} paid ${inr(sm.oweTotal)} of your share; you still owe ${inr(sm.oweLeft)}.`
          : ` ${who} paid ${inr(sm.oweTotal)} of your share, all paid back.`;
    return first + second;
  };

  // A switcher chip (§1): name, a dot and a sub line; lime when selected.
  const chip = (key: string, name: string, sub: string, dot: string, on: boolean, onClick: () => void) => (
    <button
      key={key}
      data-row-trip={key}
      type="button"
      onClick={onClick}
      aria-current={on || undefined}
      className="flex min-h-[52px] flex-none cursor-pointer flex-col items-start justify-center gap-0.5 rounded-[14px] border px-3.5 py-1.5 text-left text-ink transition-[border-color,background] duration-200 motion-reduce:transition-none"
      style={{ borderColor: on ? "var(--lime)" : "var(--line-2)", background: on ? "var(--lime-soft)" : "transparent" }}
    >
      <span className="text-sm font-bold whitespace-nowrap">{name}</span>
      <span className="tabular flex items-center gap-1.5 text-xs whitespace-nowrap text-muted">
        <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: dot }} />
        {sub}
      </span>
    </button>
  );

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="m-0 font-serif text-[40px] leading-none font-normal tracking-[-0.01em]">Trips</h1>
      {!view && trip && sm && (
        <span className="flex flex-wrap gap-2">
          {(trip.people.length > 0 || sm.people.length > 0 || sm.owing.length > 0) && (
            <button
              type="button"
              onClick={() => setPaying({ trip })}
              className="flex h-11 cursor-pointer items-center gap-2 rounded-full border border-line-2 bg-transparent px-4 text-sm font-bold text-ink hover:bg-tile-2"
            >
              <HandCoins size={16} aria-hidden />
              Record reimbursement
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpense({ tx: null })}
            className="flex h-11 cursor-pointer items-center gap-2 rounded-full border-0 bg-lime px-5 text-sm font-bold text-lime-ink"
          >
            <Plus size={16} aria-hidden />
            Add expense
          </button>
        </span>
      )}
    </div>
  );

  const catOf = (id: string | null) => catName(id);
  const statsOf = (t: Trip) => stats.trips.find((x) => x.trip.id === t.id)!;
  const budgetLabel = (t: Trip, budget: number) => `${t.fund === "goal" ? "Goal" : "Limit"} ${inr(budget)}`;
  let body;
  if (view === "all") {
    body = (
      <AllTrips
        a={stats}
        catName={catOf}
        categoryColor={categoryColor}
        onOpen={(t) => (t.ended_at ? go(t.id) : go(null, t.id))}
      />
    );
  } else if (pastTrip) {
    const st = statsOf(pastTrip);
    const diff = st.budget - st.spent;
    const goal = goalOf(pastTrip);
    body = (
      <>
        <section className="flex flex-col gap-3 px-1 pt-2 pb-1" data-testid="past-trip">
          <span className="eyebrow">Past trip · {range(pastTrip)}</span>
          <h1 className="m-0 font-serif text-[clamp(56px,12vw,96px)] leading-none font-normal tracking-[-0.02em] text-pretty">
            {pastTrip.name}
          </h1>
          <p className="tabular m-0 text-[15px] text-pretty text-ink-2">
            <span className="font-serif text-[44px] leading-none text-ink">
              <CountUp text={inr(st.spent)} />
            </span>{" "}
            {st.budget
              ? `of ${inr(st.budget)} · ${pastTrip.fund === "goal" ? `from your ${goal?.name ?? "trip"} goal` : "trip limit, from safe to spend"}`
              : "your share"}
          </p>
          {st.budget > 0 && (
            <span
              className="tabular text-sm font-semibold"
              style={{ color: diff >= 0 ? "var(--lime-text)" : "var(--warn)" }}
            >
              {diff >= 0 ? `${inr(diff)} under budget` : `${inr(-diff)} over budget`}
            </span>
          )}
        </section>
        <TripAnalysis
          st={st}
          all={stats.trips}
          today={today}
          catName={catOf}
          categoryColor={categoryColor}
          budgetLabel={budgetLabel(pastTrip, st.budget)}
        />
        {pastTrip.group_currency ? (
          <GroupTrip
            key={pastTrip.id}
            trip={pastTrip}
            ctx={ctx}
            editId={groupEdit?.entryId}
            onEditHandled={onGroupEditHandled}
          />
        ) : (
          <>
            {st.outstanding > 0 && owedSection(pastTrip, st)}
            {st.oweLeft > 0 && youOwe(pastTrip, st)}
          </>
        )}
      </>
    );
  } else if (trip && sm) {
    const goal = goalOf(trip);
    const goalName = goal?.name ?? "the goal";
    const live = !sm.upcoming && !sm.done;
    const bookings = (sm.tx as Tx[]).filter((t) => t.date < trip.start_date).sort((a, b) => (a.date < b.date ? 1 : -1));
    const during = (sm.tx as Tx[]).filter((t) => t.date >= trip.start_date);
    const days = [...new Set(during.map((t) => t.date))].sort().reverse();
    const warn =
      sm.over > 0
        ? trip.fund === "goal"
          ? `${inr(sm.over)} past the ${goalName} goal. The extra is coming out of this cycle’s safe to spend.`
          : `${inr(sm.over)} over the trip limit.`
        : live && sm.projOver > 0
          ? trip.fund === "goal"
            ? `The estimate is about ${inr(sm.projOver)} above the goal. That part would come from safe to spend. You have ${inr(sm.keepPace)} a day for additional spending.`
            : `The estimate is about ${inr(sm.projOver)} over the trip limit. You have ${inr(sm.keepPace)} a day for additional spending.`
          : null;
    const seg = (v: number) => `${(v / (sm.bar.total || 1)) * 100}%`;
    body = (
      <>
        <section className="flex flex-col gap-3 px-1 pt-2 pb-1" data-testid="trip-hero">
          <span className="eyebrow">
            {sm.upcoming
              ? `Upcoming · ${range(trip)}`
              : sm.done
                ? `Finished · ${range(trip)}`
                : `Active trip · Day ${sm.dayN} of ${sm.len} · ${range(trip)}`}
          </span>
          <h1 className="m-0 font-serif text-[clamp(56px,12vw,96px)] leading-none font-normal tracking-[-0.02em] text-pretty">
            {trip.name}
          </h1>
          <p className="tabular m-0 text-[15px] text-pretty text-ink-2">
            <span className="font-serif text-[32px] text-ink">
              <CountUp text={inr(sm.spent)} />
            </span>{" "}
            of {inr(sm.budget)} ·{" "}
            {trip.fund === "goal"
              ? `from your ${goalName} goal${goal ? ` · ${inr(Number(goal.target_amount))} target` : ""}`
              : "trip limit, from safe to spend"}
          </p>
          {(sm.forOthers > 0 || sm.oweTotal > 0) && (
            <p className="tabular m-0 text-sm text-pretty text-ink-2">
              {trip.group_currency ? `Your share. You paid ${inr(sm.paid)} in all.` : shareLine(sm)}
            </p>
          )}
          <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-track" aria-hidden>
            {sm.bar.pre > 0 && <span data-grow className="rounded-full bg-ink-2" style={{ width: seg(sm.bar.pre) }} />}
            {sm.bar.during > 0 && (
              <span data-grow className="rounded-full bg-spent" style={{ width: seg(sm.bar.during) }} />
            )}
            {sm.bar.over > 0 && <span data-grow className="rounded-full bg-warn" style={{ width: seg(sm.bar.over) }} />}
          </div>
          <div className="tabular flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-ink-2">
            {(
              [
                ["var(--ink-2)", "Booked before", sm.bar.pre],
                ["var(--spent)", "During the trip", sm.bar.during],
                ["var(--warn)", "From safe to spend", sm.bar.over],
              ] as const
            )
              .filter(([, , v], i) => i < 2 || v > 0)
              .map(([c, l, v]) => (
                <span key={l} className="flex items-center gap-1.5">
                  <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: c }} />
                  {l} {inr(v)}
                </span>
              ))}
          </div>
          {sm.upcoming && (
            <p className="m-0 text-sm text-pretty text-ink-2" data-testid="trip-upcoming">
              Becomes active automatically on {shortDate(trip.start_date)}. Until then, add flights and stays you book
              for it{activeOther ? `. Expenses during ${activeOther.name} still go to that trip.` : "."}
            </p>
          )}
          {warn && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-[14px] bg-warn-soft px-4 py-3 text-sm text-pretty"
            >
              <TriangleAlert size={16} aria-hidden className="mt-0.5 flex-none text-warn" />
              <span className="tabular">{warn}</span>
            </div>
          )}
          <span className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => setForm({ edit: trip })}
              className="h-11 cursor-pointer rounded-full border border-line-2 bg-transparent px-4 text-sm font-semibold text-ink hover:border-ink-2"
            >
              Edit trip
            </button>
            {sm.upcoming ? (
              <button
                type="button"
                onClick={() => cancel(trip)}
                className="h-11 cursor-pointer rounded-full border-0 bg-transparent px-[18px] text-sm font-semibold whitespace-nowrap text-danger hover:bg-danger-soft"
              >
                Cancel trip
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setEnding(true)}
                className="h-11 cursor-pointer rounded-full border-0 bg-ink px-4 text-sm font-bold text-bg"
              >
                End trip
              </button>
            )}
          </span>
        </section>

        <TripAnalysis
          st={statsOf(trip)}
          all={stats.trips}
          today={today}
          catName={catOf}
          categoryColor={categoryColor}
          budgetLabel={budgetLabel(trip, sm.budget)}
        />

        {trip.group_currency ? (
          <>
            <button
              type="button"
              onClick={() => setPicking(true)}
              className="self-start rounded-full border border-line-2 px-4 py-2 text-sm font-semibold"
            >
              Add a booking
            </button>
            <GroupTrip
              key={trip.id}
              trip={trip}
              ctx={ctx}
              editId={groupEdit?.entryId}
              onEditHandled={onGroupEditHandled}
              receiptId={groupReceipt?.entryId}
              onReceiptHandled={onGroupReceiptHandled}
              add={!!expense}
              closeAdd={() => setExpense(null)}
              openBooking={picking}
              closeBooking={() => setPicking(false)}
            />
          </>
        ) : (
          <>
            {(trip.people.length > 0 || sm.people.length > 0) && owedSection(trip, sm)}
            {sm.owing.length > 0 && youOwe(trip, sm)}

            <section aria-labelledby="pre-h" className={CARD}>
              <span className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
                <span className="flex flex-col gap-1">
                  <h2 id="pre-h" className={H2}>
                    Booked before the trip
                  </h2>
                  <span className="text-sm text-ink-2">
                    Paid between {shortDate(trip.pre_from)} and {shortDate(addDaysStr(trip.start_date, -1))}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setPicking(true)}
                  className="flex h-10 cursor-pointer items-center gap-1.5 rounded-full border border-line-2 bg-transparent px-3.5 text-[13px] font-semibold text-ink hover:border-ink-2"
                >
                  <Plus size={14} aria-hidden />
                  Add a booking
                </button>
              </span>
              {bookings.length ? (
                bookings.map((t) => row(t, trip))
              ) : (
                <span className="pt-4 text-sm text-pretty text-ink-2">
                  Flights, hotels and passes you paid for before leaving. Add them so the trip total is complete.
                </span>
              )}
            </section>

            <section aria-labelledby="dur-h" className={CARD}>
              <h2 id="dur-h" className={`${H2} border-b border-line pb-4`}>
                During the trip
              </h2>
              {days.length ? (
                days.map((d) => {
                  const list = during.filter((t) => t.date === d);
                  return (
                    <div key={d} className="flex flex-col pt-3">
                      <span className="flex justify-between gap-3 pb-1">
                        <span className="font-serif text-lg text-ink-2 italic">{weekday(d)}</span>
                        <span className="tabular text-sm font-semibold text-ink-2">
                          {inr(list.reduce((s, t) => s + mine(t), 0))}
                        </span>
                      </span>
                      {list.map((t) => row(t, trip))}
                    </div>
                  );
                })
              ) : (
                <span className="pt-4 text-sm text-muted">Nothing logged during the trip yet.</span>
              )}
            </section>
          </>
        )}
      </>
    );
  } else {
    body = (
      <section className="flex flex-col items-start gap-3 px-1 pt-2 pb-1">
        <span className="eyebrow">Trips</span>
        <h1 className="m-0 font-serif text-[clamp(48px,10vw,80px)] leading-[.95] font-normal tracking-[-0.02em]">
          No trip right now
        </h1>
        <p className="m-0 max-w-[560px] text-[15px] text-pretty text-ink-2">
          Add a trip with its dates. Expenses you log during those dates are grouped under it, and you choose whether
          it’s paid from a goal or from safe to spend.
        </p>
        <button
          type="button"
          onClick={() => setForm({ edit: null })}
          className="flex h-11 cursor-pointer items-center gap-2 rounded-full border-0 bg-lime px-5 text-sm font-bold text-lime-ink"
        >
          <Plus size={16} aria-hidden />
          New trip
        </button>
      </section>
    );
  }

  return (
    <>
      {header}
      {trips.length > 0 && (
        <nav aria-label="Your trips" className="flex items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
          {chip(
            "all",
            "All trips",
            `${trips.length} ${trips.length === 1 ? "trip" : "trips"} · ${inr(stats.total)}`,
            "var(--muted)",
            view === "all",
            () => go("all"),
          )}
          {open.map((t) => {
            const st = statusOf(t, today);
            return chip(
              t.id,
              t.name,
              st === "active"
                ? "Active now"
                : st === "finished"
                  ? `Ended ${shortDate(t.end_date)} · close it`
                  : inDays(t, today),
              st === "active" ? "var(--lime)" : st === "finished" ? "var(--warn)" : "var(--muted)",
              !view && t.id === trip?.id,
              () => go(null, t.id),
            );
          })}
          <button
            type="button"
            onClick={() => setForm({ edit: null })}
            aria-label="New trip"
            className="flex h-[52px] w-[52px] flex-none cursor-pointer items-center justify-center rounded-[14px] border border-dashed border-line-2 bg-transparent text-ink transition-[border-color,background] duration-200 hover:border-ink-2 hover:bg-tile-2"
          >
            <Plus size={20} aria-hidden />
          </button>
          {past.length > 0 && (
            <>
              <span aria-hidden className="h-9 w-px flex-none bg-line-2" />
              <button
                type="button"
                aria-expanded={pastOpen}
                onClick={() => setPastOpen(!pastOpen)}
                className="flex h-[52px] flex-none cursor-pointer items-center gap-1.5 rounded-[14px] border border-line-2 bg-transparent px-3.5 text-[13px] font-semibold text-ink-2 hover:text-ink"
              >
                Past · {past.length}
                <ChevronDown
                  size={16}
                  aria-hidden
                  className="transition-transform duration-200 motion-reduce:transition-none"
                  style={{ transform: pastOpen ? "rotate(180deg)" : undefined }}
                />
              </button>
              {pastOpen && past.map((t) => chip(t.id, t.name, range(t), "var(--muted)", view === t.id, () => go(t.id)))}
            </>
          )}
        </nav>
      )}
      {body}

      {form && (
        <TripDialog
          ctx={ctx}
          edit={form.edit}
          open={open}
          onSaved={setPicked}
          goalId={form.goalId}
          goals={goals}
          contributions={contributions}
          onClose={() => setForm(null)}
        />
      )}
      {expense && trip && !trip.group_currency && (
        <TripExpenseDialog ctx={ctx} trip={trip} tx={expense.tx} onClose={() => setExpense(null)} />
      )}
      <ReimburseDialog state={paying} ctx={ctx} act={act} onClose={() => setPaying(null)} />
      {trip && !trip.group_currency && (
        <BookingPicker
          open={picking}
          trip={trip}
          entries={entries}
          catName={catName}
          act={act}
          onClose={() => setPicking(false)}
          onPickShare={(entry) => {
            setPicking(false);
            setLegacyReceipt(entry);
          }}
        />
      )}
      {trip && !trip.group_currency && legacyReceipt && (
        <LegacyTripReceiptDialog
          trip={trip}
          ctx={ctx}
          booking={legacyReceipt}
          onClose={() => setLegacyReceipt(null)}
          onSaved={() => setLegacyReceipt(null)}
        />
      )}
      {trip && sm && (
        <EndTripDialog
          open={ending}
          trip={trip}
          sm={sm}
          held={held}
          goals={goals}
          contributions={contributions}
          today={today}
          act={act}
          onClose={() => setEnding(false)}
        />
      )}
    </>
  );
}

/** Add a booking (§7): untagged expenses in the trip's window. */
function BookingPicker({
  open,
  trip,
  entries,
  catName,
  act,
  onClose,
  onPickShare,
}: {
  open: boolean;
  trip: Trip;
  entries: Tx[];
  catName: (id: string | null | undefined) => string;
  act: Act;
  onClose: () => void;
  onPickShare: (entry: Tx) => void;
}) {
  const list = (bookable(trip, entries) as Tx[])
    .filter((entry) => !isSharedTripReceipt(entry) || canLinkTripReceipt(entry))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  const add = (t: Tx) => {
    if (isSharedTripReceipt(t)) return onPickShare(t);
    const db = createClient();
    void act(
      () => db.rpc("tag_trip", { p_tx: t.id, p_trip: trip.id }),
      `Added ${t.note || catName(t.category_id)} to ${trip.name}`,
      FAIL,
      () => db.rpc("tag_trip", { p_tx: t.id, p_trip: null }),
    );
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow={trip.name}
      title="Add a booking"
      size="md"
      showCancel={false}
      // Each Add saves on its own; this only closes the picker.
      onSubmit={onClose}
      submitLabel="Done"
      hint=""
    >
      <p className="m-0 text-sm text-pretty text-ink-2">
        Expenses from {shortDate(trip.pre_from)} to {shortDate(trip.end_date)} that aren’t part of a trip yet.
      </p>
      {list.length ? (
        <div className="flex flex-col">
          {list.map((t) => {
            const { shared, total, currency } = receiptAmounts(t, "");
            return (
              <div
                key={t.id}
                className="flex items-center gap-3 border-t border-line py-2.5 first:border-t-0"
                data-testid="bookable"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-semibold">{t.note || catName(t.category_id)}</span>
                  <span className="truncate text-[13px] text-muted">
                    {shortDate(t.date)} · {catName(t.category_id)}
                  </span>
                </span>
                <span className="tabular flex-none font-bold">
                  {shared ? `Your share ${formatTrimmed(total, currency)}` : inr(Number(t.amount))}
                </span>
                <button
                  type="button"
                  onClick={() => add(t)}
                  className="h-10 flex-none cursor-pointer rounded-full border border-line-2 bg-transparent px-3.5 text-[13px] font-semibold text-ink hover:border-lime hover:bg-lime-soft"
                >
                  Add
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <span className="text-sm text-muted">No other expenses in that window.</span>
      )}
    </Dialog>
  );
}

/** End trip (§7, screenshot 13): the goal's leftover via Money Split; paid back is info only (D14). */
function EndTripDialog({
  open,
  trip,
  sm,
  held,
  goals,
  contributions,
  today,
  act,
  onClose,
}: {
  open: boolean;
  trip: Trip;
  sm: Summary;
  /** What the trip's goal still holds: the leftover. */
  held: number;
  goals: Goal[];
  contributions: Contribution[];
  today: string;
  act: Act;
  onClose: () => void;
}) {
  const goal = goals.find((g) => g.id === trip.goal_id);
  const goalName = goal?.name ?? "the goal";
  const L = trip.fund === "goal" ? held : 0;
  const live = liveGoals(goals, contributions);
  const others: SplitGoal[] = goals
    .filter((g) => live.has(g.id) && g.id !== trip.goal_id && g.parent_id !== trip.goal_id)
    .map((g) => ({ id: g.id, name: g.name }));
  const [split, setSplit] = useState<SplitValue>(init(TO_SAVINGS));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [was, setWas] = useState(false);
  if (was !== open) {
    setWas(open);
    if (open) {
      setSplit(revive(last("tripLeftover"), new Set(others.map((g) => g.id)), init(TO_SAVINGS)));
      setErr("");
    }
  }
  const plan = exact(split, L);
  const label = (k: string) =>
    k === TO_SAVINGS ? "to savings" : k === TO_SPEND ? "to safe to spend" : goalLabel(others)(k);
  const save = async () => {
    if (L > 0) {
      const why = check(split, L);
      if (why) return setErr(why);
      remember("tripLeftover", split);
    }
    const leftover = {
      savings: L > 0 ? (plan[TO_SAVINGS] ?? 0) : 0,
      safe: L > 0 ? (plan[TO_SPEND] ?? 0) : 0,
      goals:
        L > 0
          ? Object.keys(plan)
              .filter((k) => k.startsWith("g:") && plan[k] > 0)
              .map((k) => ({ goal_id: k.slice(2), amount: plan[k] }))
          : [],
    };
    setBusy(true);
    const db = createClient();
    await act(
      () => db.rpc("end_trip", { p_trip: trip.id, p_leftover: leftover, p_today: today }),
      `${trip.name} ended${L > 0 ? ` · ${placedText(plan, label)}` : ""}`,
      FAIL,
      () => db.rpc("undo_end_trip", { p_trip: trip.id }),
    );
    setBusy(false);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow={`End ${trip.name}`}
      title={L > 0 ? `${inr(L)} left over` : "End trip"}
      size="md"
      onSubmit={() => void save()}
      submitLabel={L > 0 ? `End trip · move ${inr(L)}` : "End trip"}
      busy={busy}
      hint=""
      error={err || undefined}
    >
      <p className="tabular m-0 text-[15px] text-pretty text-ink-2">
        {trip.fund === "goal"
          ? `You spent ${inr(sm.spent)} of the ${inr(sm.budget)} in ${goalName}.`
          : `You spent ${inr(sm.spent)} of your ${inr(sm.budget)} trip limit.`}
      </p>
      {L > 0 ? (
        <MoneySplit
          total={L}
          heading={`Where should ${inr(L)} left over go?`}
          places={[savingsPlace("Back to savings"), SPEND_PLACE]}
          goals={others}
          value={split}
          onChange={(v) => {
            setSplit(v);
            setErr("");
          }}
          extra={[{ k: `${goalName} after`, v: inr(0), c: "var(--ink-2)" }]}
          note="What you spent on the trip and what you move now use up the goal. Each move shows in the ledger as a transfer, and you can undo it straight after."
        />
      ) : (
        <div className="tabular rounded-[14px] bg-tile-2 px-4 py-3 text-sm text-pretty text-ink-2">
          {trip.fund !== "goal"
            ? "This trip came out of safe to spend, so whatever you didn’t spend is already there."
            : sm.over > 0
              ? `You went ${inr(sm.over)} past the goal. That part came out of this cycle’s safe to spend, so there’s nothing left over.`
              : "You used the whole goal, so there’s nothing left over."}
        </div>
      )}
      {sm.backTotal > 0 && (
        <p className="tabular m-0 text-sm text-pretty text-ink-2">
          Friends have paid you back {inr(sm.backTotal)} for this trip so far.
        </p>
      )}
      {sm.outstanding > 0 && (
        <p className="tabular m-0 text-sm text-pretty text-ink-2">
          {inr(sm.outstanding)} is still owed to you. It stays with the trip under Past trips.
        </p>
      )}
    </Dialog>
  );
}
