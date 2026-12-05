"use client";

// Trips (handoff v6 §7, Trips.dc.html, screenshots 07–09, 13) and the Dashboard tile (§2). The
// figures come from lib/trips.mjs (your share only, D7; the goal draw, D8). Writes go through the trips
// RPCs (save_trip, save_trip_expense, tag_trip, end_trip, undo_end_trip) and repayment entries.

import { useEffect, useState } from "react";
import { ArrowRight, ChevronLeft, Copy, Plus, TriangleAlert, X } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { addDaysStr, shortDate } from "@/lib/cycle.mjs";
import { inr } from "@/lib/money.mjs";
import { methodLabel } from "@/lib/paymentMethods.mjs";
import { liveGoals } from "@/lib/rollover.mjs";
import {
  bookable,
  byCategory,
  daysBetween,
  goalHeld,
  mine,
  openTrips,
  perDay,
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
      <span className="rounded-full bg-lime" style={{ width: `${(Math.min(sm.spent, sm.budget) / total) * 100}%` }} />
      {sm.over > 0 && <span className="rounded-full bg-warn" style={{ width: `${(sm.over / total) * 100}%` }} />}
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
  return (
    <section
      aria-labelledby="trip-h"
      className="sf-rise flex min-w-0 flex-[1_1_300px] flex-col gap-2.5 rounded-[18px] border border-line bg-tile p-[22px]"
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
            <span className="font-serif text-[44px] leading-none">{inr(sm.spent)}</span>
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
              At this pace, about {inr(sm.projOver)} over by the end
            </span>
          ) : (
            <span className="tabular text-sm text-ink-2">{inr(sm.left)} left</span>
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
  ctx,
  trips,
  goals,
  contributions,
  act,
  planGoal,
  onPlanned,
  onBack,
}: {
  ctx: PopupContext;
  trips: Trip[];
  goals: Goal[];
  /** In today's base currency. */
  contributions: Contribution[];
  act: Act;
  /** A goal's ⋯ "Plan a trip with it": opens New trip with it picked. */
  planGoal?: string | null;
  onPlanned?: () => void;
  onBack: () => void;
}) {
  const { today } = ctx;
  const toast = useToast();
  const entries = ctx.transactions;
  const [picked, setPicked] = useState<string | null>(null);
  const { open, trip, held, sm } = useTrip(trips, picked, entries, goals, contributions, today);
  const activeOther = open.find((t) => t.id !== trip?.id && statusOf(t, today) === "active");
  const past = trips.filter((t) => t.ended_at).sort((a, b) => (a.start_date < b.start_date ? 1 : -1));
  const goalOf = (t: Trip) => goals.find((g) => g.id === t.goal_id);
  const catName = (id: string | null | undefined) => ctx.model.byId.get(id ?? "")?.name ?? "Other";
  const [form, setForm] = useState<{ edit: Trip | null; goalId?: string } | null>(null);
  const [expense, setExpense] = useState<{ tx: Tx | null } | null>(null);
  const [paying, setPaying] = useState<{ trip: Trip; name: string; left: number } | null>(null);
  const [picking, setPicking] = useState(false);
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
      FAIL,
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

  const row = (t: Tx, from: Trip) => {
    const shares = Object.keys(t.shares ?? {});
    const sub = [
      catName(t.category_id),
      methodLabel(t.payment_method),
      shares.length ? `Split with ${shares.join(", ")}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <div key={t.id} className="flex items-center gap-1 border-t border-line first:border-t-0" data-testid="trip-row">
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
            {shares.length > 0 && <span className="tabular text-[13px] text-muted">Yours {inr(mine(t))}</span>}
          </span>
        </button>
        <button
          type="button"
          onClick={() => untag(t, from)}
          aria-label={`Remove ${t.note || "this expense"} from the trip`}
          title="Remove from the trip"
          className="flex h-10 w-10 flex-none cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-muted hover:bg-tile-2 hover:text-ink"
        >
          <X size={16} aria-hidden />
        </button>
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
              onClick={() => setPaying({ trip: t, name: p.name, left: p.left })}
              className="h-10 cursor-pointer rounded-full border-0 bg-ink px-3.5 text-[13px] font-bold whitespace-nowrap text-bg"
            >
              Record payment
            </button>
          </span>
        )}
      </div>
    ));

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <button
        type="button"
        onClick={onBack}
        className="-ml-2.5 flex h-11 cursor-pointer items-center gap-0.5 rounded-full border-0 bg-transparent pr-3.5 pl-1.5 text-sm font-semibold text-ink-2 hover:text-ink"
      >
        <ChevronLeft size={20} aria-hidden />
        Dashboard
      </button>
      <span className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setForm({ edit: null })}
          className={
            trip
              ? "h-11 cursor-pointer rounded-full border border-line-2 bg-transparent px-4 text-sm font-semibold text-ink hover:border-ink-2"
              : "flex h-11 cursor-pointer items-center gap-2 rounded-full border-0 bg-lime px-5 text-sm font-bold text-lime-ink"
          }
        >
          New trip
        </button>
        {trip && (
          <button
            type="button"
            onClick={() => setExpense({ tx: null })}
            className="flex h-11 cursor-pointer items-center gap-2 rounded-full border-0 bg-lime px-5 text-sm font-bold text-lime-ink"
          >
            <Plus size={16} aria-hidden />
            Add expense
          </button>
        )}
      </span>
    </div>
  );

  let body;
  if (trip && sm) {
    const goal = goalOf(trip);
    const goalName = goal?.name ?? "the goal";
    const live = !sm.upcoming && !sm.done;
    const bookings = (sm.tx as Tx[]).filter((t) => t.date < trip.start_date).sort((a, b) => (a.date < b.date ? 1 : -1));
    const during = (sm.tx as Tx[]).filter((t) => t.date >= trip.start_date);
    const days = [...new Set(during.map((t) => t.date))].sort().reverse();
    const cats = byCategory(sm.tx);
    const bars = perDay(trip, sm.tx, today);
    const tall = Math.max(sm.perDay, ...bars.map((d) => d.amount)) || 1;
    const warn =
      sm.over > 0
        ? trip.fund === "goal"
          ? `${inr(sm.over)} past the ${goalName} goal. The extra is coming out of this cycle’s safe to spend.`
          : `${inr(sm.over)} over the trip limit.`
        : live && sm.projOver > 0
          ? trip.fund === "goal"
            ? `At ${inr(sm.perDay)} a day you’ll pass the goal by about ${inr(sm.projOver)}. That part would come from safe to spend. ${inr(sm.keepPace)} a day keeps you inside it.`
            : `At ${inr(sm.perDay)} a day you’ll pass the trip limit by about ${inr(sm.projOver)}. ${inr(sm.keepPace)} a day keeps you inside it.`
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
            <span className="font-serif text-[32px] text-ink">{inr(sm.spent)}</span> of {inr(sm.budget)} ·{" "}
            {trip.fund === "goal"
              ? `from your ${goalName} goal${goal ? ` · ${inr(Number(goal.target_amount))} target` : ""}`
              : "trip limit, from safe to spend"}
          </p>
          {sm.forOthers > 0 && (
            <p className="tabular m-0 text-sm text-pretty text-ink-2">
              Your share. You paid {inr(sm.paid)} in all; {inr(sm.forOthers)} was for others
              {sm.outstanding > 0 ? `, ${inr(sm.outstanding)} of it still to come back.` : ", all of it paid back."}
            </p>
          )}
          <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-track" aria-hidden>
            {sm.bar.pre > 0 && <span className="rounded-full bg-ink-2" style={{ width: seg(sm.bar.pre) }} />}
            {sm.bar.during > 0 && <span className="rounded-full bg-lime" style={{ width: seg(sm.bar.during) }} />}
            {sm.bar.over > 0 && <span className="rounded-full bg-warn" style={{ width: seg(sm.bar.over) }} />}
          </div>
          <div className="tabular flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-ink-2">
            {(
              [
                ["var(--ink-2)", "Booked before", sm.bar.pre],
                ["var(--lime)", "During the trip", sm.bar.during],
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

        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,320px),1fr))] gap-3.5">
          <section className={`${CARD} gap-3`}>
            <h2 className={H2}>By category</h2>
            {cats.length ? (
              cats.map((c) => (
                <div key={c.category_id ?? "none"} className="flex flex-col gap-1.5">
                  <span className="flex justify-between gap-3 text-sm">
                    <span className="truncate font-semibold">{catName(c.category_id)}</span>
                    <span className="tabular whitespace-nowrap text-ink-2">
                      {inr(c.amount)} · {c.pct}%
                    </span>
                  </span>
                  <span className="flex h-1.5 overflow-hidden rounded-full bg-track" aria-hidden>
                    <span className="rounded-full bg-lime" style={{ width: `${(c.amount / cats[0].amount) * 100}%` }} />
                  </span>
                </div>
              ))
            ) : (
              <span className="text-sm text-muted">Nothing spent yet.</span>
            )}
          </section>
          <section className={`${CARD} gap-3`}>
            <span className="flex flex-col gap-1">
              <h2 className={H2}>Per day</h2>
              <span className="tabular text-sm text-ink-2">{inr(sm.perDay)} a day on average</span>
            </span>
            <div className="flex h-[120px] items-end gap-1" role="img" aria-label="Spending per day of the trip">
              {bars.map((d) => (
                <span key={d.date} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                  <span
                    className="w-full max-w-7 rounded-md"
                    style={{
                      height: `${((d.when === "future" ? sm.perDay : d.amount) / tall) * 92}px`,
                      minHeight: d.when === "future" || d.amount ? 4 : 2,
                      background:
                        d.when === "past" ? "var(--ink-2)" : d.when === "today" ? "var(--lime)" : "transparent",
                      border: d.when === "future" ? "1px dashed var(--line-2)" : undefined,
                    }}
                    title={`Day ${d.day} · ${inr(d.amount)}`}
                  />
                  <span className="tabular text-[11px] text-muted">{d.day}</span>
                </span>
              ))}
            </div>
          </section>
        </div>

        {(trip.people.length > 0 || sm.people.length > 0) && (
          <section aria-labelledby="owe-h" className={CARD}>
            <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line pb-4">
              <h2 id="owe-h" className={H2}>
                Owed to you
              </h2>
              {sm.people.length > 0 && (
                <span className="tabular text-sm text-ink-2">
                  {sm.outstanding ? `${inr(sm.outstanding)} to get back` : "All settled"}
                </span>
              )}
            </span>
            {sm.people.length ? (
              people(trip, sm.people)
            ) : (
              <span className="pt-4 text-sm text-pretty text-ink-2">
                When you pay for others, turn on “I paid for others” on the expense. What each person owes shows up
                here.
              </span>
            )}
          </section>
        )}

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
      </section>
    );
  }

  return (
    <>
      {header}
      {open.length > 1 && (
        <nav aria-label="Open trips" className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
          {open.map((t) => {
            const on = t.id === trip?.id;
            const st = statusOf(t, today);
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setPicked(t.id)}
                aria-current={on || undefined}
                className="flex min-h-14 flex-none cursor-pointer flex-col items-start justify-center gap-0.5 rounded-[14px] border px-4 py-2 text-left text-ink transition-[border-color,background] duration-200"
                style={{
                  borderColor: on ? "var(--lime)" : "var(--line)",
                  background: on ? "var(--lime-soft)" : "transparent",
                }}
              >
                <span className="text-sm font-bold">{t.name}</span>
                <span className="flex items-center gap-1.5 text-xs text-muted">
                  <span
                    aria-hidden
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      background: st === "active" ? "var(--lime)" : st === "finished" ? "var(--warn)" : "var(--muted)",
                    }}
                  />
                  {st === "active"
                    ? "Active now"
                    : st === "finished"
                      ? `Ended ${shortDate(t.end_date)} · close it`
                      : inDays(t, today)}
                </span>
              </button>
            );
          })}
        </nav>
      )}
      {body}
      {past.length > 0 && (
        <section aria-labelledby="past-h" className={CARD}>
          <h2 id="past-h" className={`${H2} border-b border-line pb-4`}>
            Past trips
          </h2>
          {past.map((t) => {
            const s = summarize(t, entries, { today });
            const diff = s.budget - s.spent;
            return (
              <div
                key={t.id}
                className="flex flex-col border-t border-line py-3 first:border-t-0"
                data-testid="past-trip"
              >
                <span className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <span className="flex min-w-0 flex-col">
                    <span className="font-semibold">{t.name}</span>
                    <span className="tabular text-[13px] text-muted">
                      {range(t)} · {t.fund === "goal" ? `from ${goalOf(t)?.name ?? "a goal"}` : "from safe to spend"}
                      {s.outstanding > 0 ? ` · ${inr(s.outstanding)} still owed to you` : ""}
                    </span>
                  </span>
                  <span className="flex flex-col items-end">
                    <span className="tabular font-bold">{inr(s.spent)}</span>
                    {s.budget > 0 && (
                      <span
                        className="tabular text-[13px]"
                        style={{ color: diff >= 0 ? "var(--lime-text)" : "var(--warn)" }}
                      >
                        {diff >= 0 ? `${inr(diff)} under` : `${inr(-diff)} over`}
                      </span>
                    )}
                  </span>
                </span>
                {s.outstanding > 0 && (
                  <div className="pl-2">
                    {people(
                      t,
                      s.people.filter((p) => p.left),
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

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
      {expense && trip && <TripExpenseDialog ctx={ctx} trip={trip} tx={expense.tx} onClose={() => setExpense(null)} />}
      <PaymentDialog state={paying} ctx={ctx} act={act} onClose={() => setPaying(null)} />
      {trip && (
        <BookingPicker
          open={picking}
          trip={trip}
          entries={entries}
          catName={catName}
          act={act}
          onClose={() => setPicking(false)}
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

const HOW = [
  ["upi", "UPI"],
  ["cash", "Cash"],
  ["bank", "Bank"],
] as const;

/** Record payment (§7): a friend paying you back. Raises the balance (or cash), isn't income. */
function PaymentDialog({
  state,
  ctx,
  act,
  onClose,
}: {
  state: { trip: Trip; name: string; left: number } | null;
  ctx: PopupContext;
  act: Act;
  onClose: () => void;
}) {
  const [amt, setAmt] = useState("");
  const [date, setDate] = useState(ctx.today);
  const [how, setHow] = useState<(typeof HOW)[number][0]>("upi");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState(state);
  if (seen !== state) {
    setSeen(state);
    setAmt(state ? toField(state.left) : "");
    setDate(ctx.today);
    setHow("upi");
    setErr("");
  }
  const a = paise(amt);
  const left = state?.left ?? 0;
  const save = async () => {
    if (!state) return;
    if (a <= 0) return setErr(`Enter an amount above ${inr(0)}.`);
    if (how === "cash" && notWhole(a)) return setErr(CASH_WHOLE);
    if (a > left) return setErr(`${state.name} only owes ${inr(left)}.`);
    const rest = left - a;
    setBusy(true);
    const db = createClient();
    await act(
      () =>
        db
          .from("transactions")
          .insert({
            user_id: ctx.userId,
            type: "repayment",
            amount: a,
            date,
            payee: state.name,
            payment_method: how === "bank" ? null : how,
            trip_id: state.trip.id,
            note: `${state.name} paid you back`,
          })
          .select("id")
          .single()
          .then((r) => ({ error: r.error, data: r.data?.id })),
      rest > 0 ? `Got ${inr(a)} from ${state.name} · ${inr(rest)} to go` : `${state.name} is settled`,
      FAIL,
      (id) =>
        db
          .from("transactions")
          .delete()
          .eq("id", id as string),
    );
    setBusy(false);
    onClose();
  };
  return (
    <Dialog
      open={!!state}
      onClose={onClose}
      eyebrow={state ? `${state.trip.name} · owed to you` : ""}
      title={state ? `From ${state.name}` : ""}
      size="sm"
      onSubmit={() => void save()}
      submitLabel={a > 0 ? `Record ${inr(a)}` : "Record"}
      busy={busy}
      hint=""
      error={err || undefined}
    >
      <AmountInput
        id="pay-amt"
        label="Amount received"
        value={amt}
        onChange={(v) => {
          setAmt(v);
          setErr("");
        }}
        bad={!!err}
      />
      <span className="tabular -mt-2 text-[13px] text-muted">
        {a > left
          ? `${state?.name} only owes ${inr(left)}.`
          : a > 0 && a < left
            ? `${inr(left - a)} still to come after this.`
            : `${state?.name} owes ${inr(left)} in total.`}
      </span>
      <DatePicker
        id="pay-date"
        label="Received on"
        value={date}
        onChange={(e) => setDate(e.target.value)}
        today={ctx.today}
        min={ctx.earliest}
        max={ctx.today}
        kind="past"
      />
      <div className="flex flex-col gap-2">
        <span id="pay-how" className="eyebrow">
          How
        </span>
        <div
          role="radiogroup"
          aria-labelledby="pay-how"
          className="flex h-11 gap-0.5 rounded-full border border-line-2 p-[3px]"
        >
          {HOW.map(([k, l]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={how === k}
              onClick={() => setHow(k)}
              className="min-w-0 flex-1 cursor-pointer rounded-full border-0 text-[13px] font-semibold transition-[background,color] duration-200"
              style={{
                background: how === k ? "var(--ink)" : "transparent",
                color: how === k ? "var(--bg)" : "var(--ink-2)",
              }}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
    </Dialog>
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
}: {
  open: boolean;
  trip: Trip;
  entries: Tx[];
  catName: (id: string | null | undefined) => string;
  act: Act;
  onClose: () => void;
}) {
  const list = (bookable(trip, entries) as Tx[]).sort((a, b) => (a.date < b.date ? 1 : -1));
  const add = (t: Tx) => {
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
          {list.map((t) => (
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
              <span className="tabular flex-none font-bold">{inr(Number(t.amount))}</span>
              <button
                type="button"
                onClick={() => add(t)}
                className="h-10 flex-none cursor-pointer rounded-full border border-line-2 bg-transparent px-3.5 text-[13px] font-semibold text-ink hover:border-lime hover:bg-lime-soft"
              >
                Add
              </button>
            </div>
          ))}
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
