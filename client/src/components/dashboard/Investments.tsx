"use client";

// Investments (handoff v5 §5, Investments.dc.html, screenshots 10, 11, 23) and the Dashboard card
// (§4, screenshot 02). Kept apart from safe to spend (D1): money put in comes out of savings and
// the bank; closing brings it back to savings. Fixed-rate interest is worked out and reminded (D2);
// monthly types take their instalment from savings each month (D3).

import { useEffect, useState } from "react";
import { ArrowRight, Bell, ChevronDown, CircleAlert, PiggyBank, Plus } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { addDaysStr, dayLabel, shortDate } from "@/lib/cycle.mjs";
import { currencySymbol, inr, showTyped } from "@/lib/money.mjs";
import { liveGoals } from "@/lib/rollover.mjs";
import { setPref } from "@/lib/consent.mjs";
import {
  daysBetween,
  expectedInterest,
  fyStart,
  hasMaturity,
  instalments,
  interestByMonth,
  interestDue,
  interestTotal,
  isMarket,
  isMonthly,
  kindOf,
  maturityNotice,
  paidIn,
  PAYOUTS,
  KEEP,
  TO_SAVINGS,
  TO_SPEND,
  closeTo,
  interestTo,
  bankMoves,
  projectedReturn,
  valueOf,
} from "@/lib/investments.mjs";
import { chartItem, GROUPS, groupOf, paidOut, putAt, staleValues, valueAt } from "@/lib/invChart.mjs";
import { InterestByMonth, Maturities, TypeSplit, ValueChart } from "./InvestmentCharts";
import DatePicker from "../ui/DatePicker";
import Dialog from "../ui/Dialog";
import { cleanAmount, FIELD, paise, Switch, toField } from "./popups/parts";
import type { Contribution, Goal, Investment, InvestmentInterest, InvestmentValue } from "./types";
import { investNeeds, type savingsPool } from "@/lib/savings.mjs";
import { check, exact, init, last, remember, revive, type SplitValue } from "@/lib/moneySplit.mjs";
import MoneySplit, { type SplitGoal, type SplitPlace } from "../MoneySplit";
import CountUp from "@/components/ui/CountUp";

export type Act = (
  write: () => PromiseLike<{ error: unknown; data?: unknown }>,
  message: string,
  failMessage: string,
  undo?: (data: unknown) => PromiseLike<{ error: unknown }>,
) => Promise<unknown>;
type Pool = ReturnType<typeof savingsPool>;

const FAIL = "Couldn’t save. Check your connection and try again.";
const PAYOUT_LABEL = Object.fromEntries(PAYOUTS) as Record<string, string>;
/** The Add/Edit type picker (v8 §3.6): seven families over the same stored kinds. */
const FAMILIES = [
  { label: "Deposit", tag: "FD", kinds: ["fd", "pomis", "frsb"] },
  { label: "Recurring deposit", tag: "RD", kinds: ["rd", "porc", "sfbrd", "flexrd"] },
  { label: "PPF", tag: "PPF", kinds: ["ppf"] },
  { label: "Savings", tag: "SAV", kinds: ["savings"] },
  { label: "Fund or SIP", tag: "MF", kinds: ["sip", "mf", "eqsav", "baf", "reit"] },
  { label: "Stocks or gold", tag: "STK", kinds: ["stock", "gold"] },
  { label: "Other", tag: "···", kinds: ["other"] },
];
const when = (d: string, today: string) =>
  `${shortDate(d)}${d.slice(0, 4) === today.slice(0, 4) ? "" : ` ${d.slice(0, 4)}`}`;
const amountLabel = (k: string) =>
  k === "sip"
    ? "Monthly SIP amount"
    : k === "flexrd"
      ? "Usual monthly instalment"
      : isMonthly(k)
        ? "Monthly instalment"
        : "Amount put in";

function Tag({ kind }: { kind: string }) {
  return (
    <span
      aria-hidden
      className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-tile-2 text-[11px] font-bold text-ink-2"
    >
      {kindOf(kind).tag}
    </span>
  );
}

/** "Not now" on the stale-value nudge: the cycle it was dismissed in. */
const NUDGE_KEY = "sf-inv-nudge";

/** What it's worth now (v8 §3.1): the chart's month-end estimate, so the total, list and chart agree. */
export const worthNow = (v: Investment, interest: InvestmentInterest[], values: InvestmentValue[], today: string) =>
  v.closed_on ? 0 : valueAt(chartItem(v, interest, values), today.slice(0, 7));
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${inr(Math.abs(n))}`;
const gainText = (g: number, put: number) =>
  `${signed(g)}${put ? ` · ${g >= 0 ? "+" : "−"}${Math.abs((g / put) * 100).toFixed(1)}%` : ""}`;

/** The Dashboard's Investments card (handoff v5 §4, v8 §1.2). */
export function InvestmentsCard({
  investments,
  interest,
  values,
  today,
  cycle,
  investedNow = 0,
  onOpen,
}: {
  investments: Investment[];
  interest: InvestmentInterest[];
  values: InvestmentValue[];
  today: string;
  /** This cycle's first day: "Not now" hides the nudge until the next cycle. */
  cycle: string;
  /** What went into investments this cycle. */
  investedNow?: number;
  onOpen: () => void;
}) {
  const open = investments.filter((v) => !v.closed_on);
  const total = open.reduce((s, v) => s + worthNow(v, interest, values, today), 0);
  const due = maturityNotice(open, today);
  const soon = due && due.days <= 30 ? due : null;
  const stale = staleValues(
    open.map((v) => chartItem(v, interest, values)),
    today,
  );
  // Read after mount: the server render has no localStorage.
  const [snoozed, setSnoozed] = useState<string | null>(cycle);
  useEffect(() => {
    try {
      setSnoozed(localStorage.getItem(NUDGE_KEY));
    } catch {
      setSnoozed(null);
    }
  }, []);
  const notNow = () => {
    setSnoozed(cycle);
    setPref(NUDGE_KEY, cycle);
  };
  return (
    <section
      aria-labelledby="inv-h"
      className="flex min-w-0 flex-[1_1_300px] flex-col gap-2.5 rounded-[18px] border border-line bg-tile p-[22px]"
      style={{ animationDelay: ".5s" }}
    >
      <span id="inv-h" className="eyebrow">
        Investments
      </span>
      {open.length > 0 ? (
        <>
          <span className="tabular font-serif text-[44px] leading-none">
            <CountUp text={inr(total)} />
          </span>
          <p className="m-0 text-sm text-pretty text-ink-2">
            {open.length} {open.length === 1 ? "investment" : "investments"}
            {investedNow > 0 ? ` · ${inr(investedNow)} from this cycle’s savings` : ""}. Not counted in safe to spend.
          </p>
          {stale !== null && snoozed !== cycle && (
            <div role="status" className="flex flex-col gap-2 rounded-xl bg-warn-soft px-3 py-2.5">
              <span className="text-[13px] font-semibold text-pretty text-ink">
                Update what your funds and stocks are worth
                {stale ? ` · last updated ${dayLabel(stale, today)}` : ""}
              </span>
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={notNow}
                  className="min-h-10 cursor-pointer border-0 bg-transparent px-2.5 text-[13px] font-semibold text-ink-2"
                >
                  Not now
                </button>
                <button
                  type="button"
                  onClick={onOpen}
                  className="flex min-h-10 cursor-pointer items-center rounded-full border-0 bg-ink px-4 text-[13px] font-bold text-bg"
                >
                  Update
                </button>
              </div>
            </div>
          )}
          {soon && (
            <span className="flex items-center gap-1.5 text-[13px] font-semibold text-warn">
              <Bell size={14} aria-hidden className="flex-none" />
              {soon.inv.name} {soon.days < 0 ? "matured" : "matures"} {dayLabel(soon.inv.maturity_date!, today)}
            </span>
          )}
        </>
      ) : (
        <p className="m-0 text-sm text-pretty text-ink-2">
          FDs, RDs, SIPs and the rest. Kept apart from safe to spend, with interest reminders.
        </p>
      )}
      <button
        type="button"
        onClick={onOpen}
        className="mt-auto -mb-2.5 -ml-0.5 flex min-h-11 cursor-pointer items-center gap-1.5 self-start border-0 bg-transparent px-0.5 text-[13px] font-semibold text-lime-text"
      >
        {open.length ? "See investments" : "Add an investment"}
        <ArrowRight size={14} aria-hidden />
      </button>
    </section>
  );
}

/** The Investments page (handoff v8 §3). */
export default function Investments({
  investments,
  interest,
  values,
  goals,
  contributions,
  balanceFrom = null,
  today,
  earliest,
  pool,
  act,
}: {
  investments: Investment[];
  interest: InvestmentInterest[];
  /** What funds and stocks were worth ("Update value"). */
  values: InvestmentValue[];
  goals: Goal[];
  contributions: Contribution[];
  /** The account balance's "as of" day: a delete gives back what left the bank since then. */
  balanceFrom?: string | null;
  today: string;
  /** Last cycle's first day: income can't be dated earlier. */
  earliest: string;
  /** Savings since logging began, less goals and investments (lib/savings.mjs). */
  pool: Pool;
  act: Act;
}) {
  const cur = today.slice(0, 7);
  const open = investments.filter((v) => !v.closed_on);
  const closed = investments.filter((v) => v.closed_on);
  const items = open.map((v) => chartItem(v, interest, values));
  const itemOf = (v: Investment) => items.find((x) => x.id === v.id) ?? chartItem(v, interest, values);
  const total = items.reduce((s, v) => s + valueAt(v, cur), 0);
  const putTotal = items.reduce((s, v) => s + putAt(v, cur), 0);
  const paidTotal = items.reduce((s, v) => s + paidOut(v), 0);
  const notices = open
    .filter((v) => v.maturity_date && daysBetween(today, v.maturity_date) <= 30)
    .sort((a, b) => (a.maturity_date! < b.maturity_date! ? -1 : 1));
  const due = interestDue(open, interest, today);
  const [type, setType] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [form, setForm] = useState<{ edit: Investment | null } | null>(null);
  const [recording, setRecording] = useState<{ inv: Investment; expected: number; date: string } | null>(null);
  const [closing, setClosing] = useState<Investment | null>(null);
  const [deleting, setDeleting] = useState<Investment | null>(null);
  const [valuing, setValuing] = useState<Investment | null>(null);
  const live = liveGoals(goals, contributions);
  const splitGoals: SplitGoal[] = goals.filter((g) => live.has(g.id)).map((g) => ({ id: g.id, name: g.name }));
  const shown = type ? open.filter((v) => groupOf(v.kind) === type) : open;
  /** Open one in the list and bring it into view (Maturities, "Plan for it"). */
  const reveal = (id: string) => {
    setType(null);
    setExpanded(id);
    requestAnimationFrame(() =>
      document.querySelector(`[data-inv="${id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }),
    );
  };

  const row = (v: Investment) => {
    const isOpen = expanded === v.id;
    const market = isMarket(v.kind),
      monthly = isMonthly(v.kind);
    const it = itemOf(v);
    const worth = valueAt(it, cur),
      put = putAt(it, cur);
    const lastValue = it.values.at(-1);
    const days = v.maturity_date ? daysBetween(today, v.maturity_date) : null;
    const sub = [
      kindOf(v.kind).label,
      v.rate ? `${Number(v.rate)}%` : null,
      monthly ? `${inr(Number(v.amount))} a month` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const [right, rightColour, rightWeight] = v.closed_on
      ? [`Closed ${when(v.closed_on, today)}`, "var(--muted)", 400]
      : market && lastValue
        ? [gainText(worth - put, put), worth >= put ? "var(--lime-text)" : "var(--danger)", 600]
        : v.maturity_date
          ? [
              days! <= 0 ? `Matured ${when(v.maturity_date, today)}` : `Matures ${when(v.maturity_date, today)}`,
              days! <= 30 ? "var(--warn)" : "var(--muted)",
              400,
            ]
          : [market ? "At what you put in" : "No maturity", "var(--muted)", 400];
    const history = interest.filter((i) => i.investment_id === v.id).sort((a, b) => (a.date < b.date ? 1 : -1));
    const projected = projectedReturn(v);
    const dueHere = due.find((d) => d.inv.id === v.id);
    const progress =
      v.maturity_date && !v.closed_on
        ? Math.max(
            0,
            Math.min(1, daysBetween(v.start_date, today) / Math.max(1, daysBetween(v.start_date, v.maturity_date))),
          )
        : null;
    const facts: [string, string][] = market
      ? [
          ["Started", when(v.start_date, today)],
          [monthly ? "Paid in so far" : "Put in", inr(put)],
          ["Worth", inr(worth)],
          ["Gain", gainText(worth - put, put)],
          ...(monthly ? [["Each month", inr(Number(v.amount))] as [string, string]] : []),
        ]
      : [
          ["Started", when(v.start_date, today)],
          [monthly ? "Paid in so far" : "Put in", inr(paidIn(v, today))],
          ...(monthly ? [["Each month", inr(Number(v.amount))] as [string, string]] : []),
          ["Interest paid", PAYOUT_LABEL[v.payout] ?? "—"],
          ["Interest so far", inr(interestTotal(interest, v.id))],
        ];
    return (
      <div
        key={v.id}
        className="flex flex-col border-t border-line first:border-t-0"
        data-testid="inv-row"
        data-name={v.name}
        data-inv={v.id}
      >
        <button
          type="button"
          onClick={() => setExpanded(isOpen ? null : v.id)}
          aria-expanded={isOpen}
          aria-controls={`inv-${v.id}`}
          className="flex min-h-[72px] cursor-pointer items-center gap-3.5 border-0 bg-transparent py-3 text-left text-ink"
        >
          <Tag kind={v.kind} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-semibold">{v.name}</span>
            <span className="tabular truncate text-[13px] text-muted">{sub}</span>
          </span>
          <span className="flex flex-none flex-col items-end">
            <span className="tabular font-bold">{inr(v.closed_on ? Number(v.closed_amount) : worth)}</span>
            <span className="tabular text-[13px]" style={{ color: rightColour, fontWeight: rightWeight }}>
              {right}
            </span>
          </span>
          <ChevronDown
            size={16}
            aria-hidden
            className="flex-none text-ink-2 transition-transform duration-200"
            style={{ transform: `rotate(${isOpen ? 180 : 0}deg)` }}
          />
        </button>
        {progress !== null && (
          <div
            aria-hidden
            className="tabular -mt-1.5 flex items-center gap-2.5 pr-[30px] pb-3.5 pl-[54px] text-xs text-muted max-[480px]:pl-0"
          >
            <span>{when(v.start_date, today)}</span>
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-track">
              <span
                data-grow
                className="block h-full"
                style={{
                  width: `${Math.round(progress * 100)}%`,
                  background: GROUPS.find((g) => g[0] === groupOf(v.kind))![2],
                }}
              />
            </span>
            <span>{when(v.maturity_date!, today)}</span>
          </div>
        )}
        {isOpen && (
          <div id={`inv-${v.id}`} className="flex flex-col gap-3.5 pb-4 pl-[54px] max-[480px]:pl-0">
            <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-x-6 gap-y-3">
              {facts.map(([label, val]) => (
                <div key={label} className="flex flex-col gap-0.5">
                  <span className="text-[13px] text-muted">{label}</span>
                  <span className="tabular font-semibold">{val}</span>
                </div>
              ))}
            </div>
            {market ? (
              <p className="m-0 text-sm text-pretty text-ink-2">
                {lastValue
                  ? `Worth ${inr(worth)} from the value you entered on ${when(lastValue.date, today)}. Update it any time from your fund or broker app.`
                  : "Shows what you put in until you enter what it’s worth."}
              </p>
            ) : (
              <>
                {projected && projected.amount > 0 && (
                  <p className="tabular m-0 text-sm text-ink-2">
                    {projected.each
                      ? `About ${inr(projected.amount)} interest ${PAYOUT_LABEL[v.payout].toLowerCase()} at ${Number(v.rate)}%.`
                      : `About ${inr(projected.amount)} interest by ${when(v.maturity_date!, today)} at ${Number(v.rate)}%.`}
                    {monthly ? ` ${instalments(v, today)} instalments so far.` : ""}
                  </p>
                )}
                <div className="flex flex-col">
                  <span className="eyebrow pb-1.5">Interest recorded</span>
                  {history.length ? (
                    history.map((i) => (
                      <div key={i.id} className="tabular flex justify-between gap-3 border-t border-line py-2 text-sm">
                        <span className="text-ink-2">
                          {when(i.date, today)}
                          {i.kept ? " · kept in it" : ""}
                        </span>
                        <span className="font-semibold text-lime-text">+{inr(Number(i.amount))}</span>
                      </div>
                    ))
                  ) : (
                    <span className="text-sm text-muted">
                      {v.payout === "maturity" ? "Paid when it matures." : "Nothing recorded yet."}
                    </span>
                  )}
                </div>
              </>
            )}
            <div className="flex flex-wrap gap-2">
              {!v.closed_on && (
                <>
                  {market ? (
                    <button
                      type="button"
                      onClick={() => setValuing(v)}
                      className="h-11 cursor-pointer rounded-full border-0 bg-ink px-4 text-[13px] font-bold text-bg"
                    >
                      Update value
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        setRecording({ inv: v, expected: dueHere?.expected ?? 0, date: dueHere?.date ?? today })
                      }
                      className="h-11 cursor-pointer rounded-full border-0 bg-ink px-4 text-[13px] font-bold text-bg"
                    >
                      Record interest
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setClosing(v)}
                    className="h-11 cursor-pointer rounded-full border border-line-2 bg-transparent px-4 text-[13px] font-semibold whitespace-nowrap text-ink"
                  >
                    {days !== null && days <= 0 ? "Mark matured" : "Close early"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm({ edit: v })}
                    className="h-11 cursor-pointer rounded-full border-0 bg-transparent px-3 text-[13px] font-semibold text-ink-2 hover:text-ink"
                  >
                    Edit
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setDeleting(v)}
                className="h-11 cursor-pointer rounded-full border-0 bg-transparent px-3 text-[13px] font-semibold text-danger transition-colors hover:bg-danger-soft"
              >
                Delete
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="m-0 font-serif text-[40px] leading-none font-normal tracking-[-0.01em]">Investments</h1>
        <button
          type="button"
          onClick={() => setForm({ edit: null })}
          className="flex h-11 cursor-pointer items-center gap-2 rounded-full border-0 bg-lime px-5 text-sm font-bold text-lime-ink"
        >
          <Plus size={16} aria-hidden />
          Add investment
        </button>
      </div>

      <section className="flex flex-col gap-2 px-1 pt-2 pb-1">
        <span className="eyebrow">Investments · not counted in safe to spend</span>
        <h1 className="tabular m-0 font-serif text-[clamp(64px,12vw,96px)] leading-[.95] font-normal tracking-[-0.02em]">
          <CountUp text={inr(total)} />
        </h1>
        <p className="tabular m-0 text-[15px] text-pretty text-ink-2" data-testid="inv-line">
          {open.length
            ? `${inr(putTotal)} put in · ${signed(total - putTotal + paidTotal)} grown, including ${inr(paidTotal)} interest paid out. ${open.length} open, kept apart from your monthly plan.`
            : "Nothing added yet."}
        </p>
        <p className="tabular m-0 text-[15px] text-pretty text-ink-2" data-testid="free-savings">
          {pool.free >= 0
            ? `${inr(pool.free)} of your savings is free to invest.`
            : `${inr(-pool.free)} more is invested than you’ve saved since ${shortDate(pool.since)}.`}{" "}
          Money in goals stays there.
        </p>
      </section>

      {notices.map((v) => {
        const n = daysBetween(today, v.maturity_date!);
        return (
          <div
            key={v.id}
            role="status"
            className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[18px] border border-line bg-warn-soft px-5 py-4"
          >
            <CircleAlert size={16} aria-hidden className="flex-none text-warn" />
            <span className="min-w-0 flex-[1_1_260px] text-sm text-pretty">
              {n > 0
                ? `${v.name} matures in ${n} ${n === 1 ? "day" : "days"}, on ${shortDate(v.maturity_date!)}. Decide whether to renew it or move the money.`
                : `${v.name} matured on ${shortDate(v.maturity_date!)}. Mark it closed and choose where the money goes.`}
            </span>
            <button
              type="button"
              onClick={() => (n > 0 ? reveal(v.id) : setClosing(v))}
              className="h-11 cursor-pointer rounded-full border border-line-2 bg-tile px-4 text-[13px] font-bold text-ink"
            >
              {n > 0 ? "Plan for it" : "Mark matured"}
            </button>
          </div>
        );
      })}
      {due.map((d) => (
        <div
          key={d.inv.id}
          role="status"
          className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[18px] border border-line bg-tile px-5 py-4"
        >
          <CircleAlert size={16} aria-hidden className="flex-none text-lime-text" />
          <span className="tabular min-w-0 flex-[1_1_260px] text-sm text-pretty">
            Interest due on {d.inv.name}: about {inr(d.expected)} on {shortDate(d.date)}. Record what the bank paid.
          </span>
          <button
            type="button"
            onClick={() => setRecording({ inv: d.inv, expected: d.expected, date: d.date })}
            className="h-11 cursor-pointer rounded-full border-0 bg-ink px-4 text-[13px] font-bold text-bg"
          >
            Record interest
          </button>
        </div>
      ))}

      {open.length > 0 && (
        <>
          <ValueChart items={items} cur={cur} type={type} setType={setType} />
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))] gap-4">
            <TypeSplit items={items} cur={cur} type={type} setType={setType} />
            <InterestByMonth items={items} cur={cur} />
          </div>
          <Maturities items={items} today={today} onOpen={reveal} />
        </>
      )}

      <section className="flex flex-col rounded-[18px] border border-line bg-tile px-6 py-5 max-[480px]:px-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line pb-4">
          <h2 className="m-0 font-serif text-[28px] leading-none font-normal">
            {type ? `Open · ${GROUPS.find((g) => g[0] === type)![1]}` : "Open"}
          </h2>
          {type && (
            <button
              type="button"
              onClick={() => setType(null)}
              className="h-9 cursor-pointer rounded-full border border-line-2 bg-transparent px-3.5 text-[13px] font-semibold text-ink"
            >
              Show all
            </button>
          )}
        </div>
        {open.length ? (
          shown.map(row)
        ) : (
          <div className="flex flex-col items-start gap-3 py-6">
            <span className="font-semibold">No investments yet</span>
            <span className="text-sm text-pretty text-ink-2">
              Add an FD, RD, SIP or any other. What you put in comes out of your savings, not safe to spend.
            </span>
            <button
              type="button"
              onClick={() => setForm({ edit: null })}
              className="h-11 cursor-pointer rounded-full border-0 bg-ink px-5 text-sm font-bold text-bg"
            >
              Add your first investment
            </button>
          </div>
        )}
      </section>
      {closed.length > 0 && (
        <section className="flex flex-col rounded-[18px] border border-line bg-tile px-6 py-5 max-[480px]:px-4">
          <h2 className="m-0 border-b border-line pb-4 font-serif text-[28px] leading-none font-normal">Closed</h2>
          {closed.map(row)}
        </section>
      )}

      <InvestmentDialog
        state={form}
        onClose={() => setForm(null)}
        today={today}
        earliest={earliest}
        pool={pool}
        act={act}
      />
      <InterestDialog
        state={recording}
        onClose={() => setRecording(null)}
        today={today}
        earliest={earliest}
        goals={splitGoals}
        act={act}
      />
      <CloseDialog
        inv={closing}
        onClose={() => setClosing(null)}
        value={closing ? worthNow(closing, interest, values, today) : 0}
        today={today}
        earliest={earliest}
        goals={splitGoals}
        act={act}
      />
      <DeleteDialog
        inv={deleting}
        backToSavings={deleting ? -bankMoves([deleting], pool.from, today) : 0}
        backToBank={deleting && balanceFrom ? -bankMoves([deleting], balanceFrom, today) : null}
        payments={deleting ? interest.filter((i) => i.investment_id === deleting.id).length : 0}
        onClose={() => setDeleting(null)}
        act={act}
      />
      <ValueDialog
        inv={valuing}
        put={valuing ? putAt(itemOf(valuing), cur) : 0}
        worth={valuing ? valueAt(itemOf(valuing), cur) : 0}
        hadToday={!!valuing && values.some((x) => x.investment_id === valuing.id && x.date === today)}
        today={today}
        onClose={() => setValuing(null)}
        act={act}
      />
    </>
  );
}

/** Update value (§3.5): what a fund or stock is worth today, saved as today's entry. */
function ValueDialog({
  inv,
  put,
  worth,
  hadToday,
  today,
  onClose,
  act,
}: {
  inv: Investment | null;
  put: number;
  worth: number;
  /** Today already has a value: saving replaces it, so there's no Undo. */
  hadToday: boolean;
  today: string;
  onClose: () => void;
  act: Act;
}) {
  const [amt, setAmt] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState(inv);
  if (seen !== inv) {
    setSeen(inv);
    setAmt(inv ? toField(worth) : "");
    setErr("");
  }
  const a = paise(amt);
  const save = async () => {
    if (!inv) return;
    if (!(a > 0)) return setErr("Enter what it’s worth today.");
    setBusy(true);
    const db = createClient();
    await act(
      () =>
        db
          .from("investment_values")
          .upsert({ investment_id: inv.id, date: today, value: a }, { onConflict: "investment_id,date" })
          .select("id")
          .single(),
      `${inv.name} · worth ${inr(a)} today`,
      FAIL,
      hadToday
        ? undefined
        : (data) =>
            db
              .from("investment_values")
              .delete()
              .eq("id", (data as { id: string }).id),
    );
    setBusy(false);
    onClose();
  };
  return (
    <Dialog
      open={!!inv}
      onClose={onClose}
      eyebrow={inv?.name ?? ""}
      title="Update current value"
      onSubmit={() => void save()}
      submitLabel="Save value"
      busy={busy}
      hint=""
    >
      <AmountInput
        id="inv-val"
        label="Worth today"
        value={amt}
        onChange={(v) => {
          setAmt(v);
          setErr("");
        }}
        bad={!!err}
      />
      <span
        role="status"
        className="tabular text-sm font-semibold"
        style={{ color: !(a > 0) ? "var(--muted)" : a >= put ? "var(--lime-text)" : "var(--danger)" }}
      >
        {a > 0 ? `${gainText(a - put, put)} on ${inr(put)} put in` : "Enter what it’s worth today"}
      </span>
      <p className="m-0 text-[13px] text-pretty text-muted">
        {inv?.kind === "stock"
          ? "Use the holdings value in your broker app."
          : "Find it in your fund app or latest statement."}{" "}
        Saved as today’s value; the chart draws a straight line from your last update.
      </p>
      {err && (
        <span role="alert" className="text-[13px] font-semibold text-danger">
          {err}
        </span>
      )}
    </Dialog>
  );
}

export function AmountInput({
  id,
  label,
  value,
  onChange,
  bad,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  bad?: boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="eyebrow">
        {label}
      </label>
      <span
        className="flex h-12 items-center gap-1.5 rounded-xl border bg-tile-2 px-3.5 focus-within:border-lime"
        style={{ borderColor: bad ? "var(--danger)" : "var(--line-2)" }}
      >
        <span className="text-muted">{currencySymbol()}</span>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          value={showTyped(value)}
          onChange={(e) => onChange(cleanAmount(e.target.value))}
          placeholder="0"
          aria-invalid={bad || undefined}
          className="tabular min-w-0 flex-1 border-0 bg-transparent text-[15px] font-semibold text-ink outline-none focus-visible:outline-none"
        />
      </span>
    </div>
  );
}

/** Add investment / Edit investment: the form changes by type. */
function InvestmentDialog({
  state,
  onClose,
  today,
  earliest,
  pool,
  act,
}: {
  state: { edit: Investment | null } | null;
  onClose: () => void;
  today: string;
  earliest: string;
  pool: Pool;
  act: Act;
}) {
  const blank = {
    kind: "fd",
    name: "",
    amount: "",
    rate: "",
    payout: "maturity",
    compound: false,
    start: today,
    maturity: "",
    onMature: "payout",
    contrib: "",
  };
  const [f, setF] = useState(blank);
  const [err, setErr] = useState<{ text: string; field: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState(state);
  if (seen !== state) {
    setSeen(state);
    const v = state?.edit;
    setF(
      v
        ? {
            kind: v.kind,
            name: v.name,
            amount: toField(Number(v.amount)),
            rate: v.rate ? String(Number(v.rate)) : "",
            payout: v.payout || "maturity",
            compound: v.compound,
            start: v.start_date,
            maturity: v.maturity_date ?? "",
            onMature: v.on_mature === "renew" ? "renew" : "payout",
            contrib: v.contrib ? toField(Number(v.contrib)) : "",
          }
        : blank,
    );
    setErr(null);
  }
  const put = (p: Partial<typeof blank>) => {
    setF((x) => ({ ...x, ...p }));
    setErr(null);
  };
  const market = isMarket(f.kind),
    monthly = isMonthly(f.kind),
    matures = hasMaturity(f.kind);
  const amount = paise(f.amount);
  const draft: Investment = {
    id: "draft",
    kind: f.kind,
    name: f.name,
    amount,
    rate: market || !f.rate ? null : Number(f.rate),
    compound: f.compound,
    payout: market ? "" : (f.payout as Investment["payout"]),
    start_date: f.start,
    maturity_date: matures && f.maturity ? f.maturity : null,
    closed_on: null,
    closed_amount: null,
    closed_gain: 0,
  };
  const projected = amount > 0 && f.start ? projectedReturn(draft) : null;
  const editing = !!state?.edit;
  // What this takes from savings today (instalments so far; the extra on an edit).
  const needs = amount > 0 && f.start ? investNeeds(draft, state?.edit ?? null, pool.from, today) : 0;
  const over = needs > 0 && needs > pool.free;
  const fieldErr = (k: string) => (err?.field === k ? err.text : undefined);

  const save = async () => {
    const name = f.name.trim();
    if (!name) return setErr({ text: "Give it a name, like SBI fixed deposit.", field: "name" });
    if (!(amount > 0))
      return setErr({ text: monthly ? "Enter the monthly amount." : "Enter how much you put in.", field: "amount" });
    if (!f.start) return setErr({ text: "Pick the start date.", field: "start" });
    if (draft.maturity_date && draft.maturity_date <= f.start)
      return setErr({ text: "The maturity date needs to be after the start date.", field: "maturity" });
    if (!market && f.rate && !(Number(f.rate) > 0 && Number(f.rate) <= 100))
      return setErr({ text: "Enter the interest rate as a % a year, like 7.1.", field: "rate" });
    if (over)
      return setErr({
        text: `That’s more than the ${inr(Math.max(0, pool.free))} of your savings that’s free to invest. Lower the amount, or start it later. Money in goals stays there.`,
        field: "amount",
      });
    const row = {
      kind: draft.kind,
      name,
      amount,
      rate: draft.rate,
      compound: !market && draft.payout === "maturity" && f.compound,
      payout: draft.payout,
      start_date: f.start,
      maturity_date: draft.maturity_date,
      on_mature: draft.maturity_date && !market && f.onMature === "renew" ? "renew" : "payout",
      contrib: f.kind === "ppf" && paise(f.contrib) > 0 ? paise(f.contrib) : null,
    };
    setBusy(true);
    const db = createClient();
    if (editing) {
      const id = state!.edit!.id;
      await act(
        () =>
          db
            .from("investments")
            .update({ ...row, updated_at: new Date().toISOString() })
            .eq("id", id),
        "Investment updated",
        FAIL,
      );
    } else {
      await act(
        () => db.from("investments").insert(row).select("id").single(),
        `${name} added · not counted in safe to spend`,
        FAIL,
        (data) =>
          db
            .from("investments")
            .delete()
            .eq("id", (data as { id: string }).id),
      );
    }
    setBusy(false);
    onClose();
  };
  const fam = FAMILIES.find((x) => x.kinds.includes(f.kind)) ?? FAMILIES[0];
  const pick = (k: string) => put({ kind: k, ...(!hasMaturity(k) ? { maturity: "" } : {}) });
  const chip = (on: boolean) => ({
    borderColor: on ? "var(--lime)" : "var(--line-2)",
    background: on ? "var(--lime-soft)" : "transparent",
  });

  return (
    <Dialog
      open={!!state}
      onClose={onClose}
      eyebrow="Investment"
      title={editing ? "Edit investment" : "Add investment"}
      onSubmit={() => void save()}
      submitLabel={editing ? "Save changes" : "Add investment"}
      busy={busy}
      hint=""
    >
      <div className="flex flex-col gap-2.5">
        <span id="inv-type-l" className="eyebrow">
          Type
        </span>
        <div role="radiogroup" aria-labelledby="inv-type-l" className="flex flex-wrap gap-1.5">
          {FAMILIES.map((x) => {
            const on = x === fam;
            return (
              <button
                key={x.label}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => !on && pick(x.kinds[0])}
                className="flex h-11 cursor-pointer items-center gap-2 rounded-full border py-1 pr-3.5 pl-1.5 text-sm font-semibold whitespace-nowrap text-ink"
                style={chip(on)}
              >
                <span
                  aria-hidden
                  className="flex h-8 min-w-8 items-center justify-center rounded-full px-1.5 text-[10px] font-bold"
                  style={{
                    background: on ? "var(--lime)" : "var(--tile-2)",
                    color: on ? "var(--lime-ink)" : "var(--ink-2)",
                  }}
                >
                  {x.tag}
                </span>
                {x.label}
              </button>
            );
          })}
        </div>
        {fam.kinds.length > 1 && (
          <div className="flex flex-col gap-1.5 rounded-[14px] bg-tile-2 p-3">
            <span id="inv-sub-l" className="text-[13px] text-muted">
              Exact type · optional
            </span>
            <div role="radiogroup" aria-labelledby="inv-sub-l" className="flex flex-wrap gap-1.5">
              {fam.kinds.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={f.kind === k}
                  onClick={() => pick(k)}
                  className="min-h-10 cursor-pointer rounded-full border px-3.5 text-[13px] font-semibold whitespace-nowrap text-ink"
                  style={chip(f.kind === k)}
                >
                  {kindOf(k).label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="inv-name" className="eyebrow">
          Name
        </label>
        <input
          id="inv-name"
          type="text"
          maxLength={80}
          value={f.name}
          onChange={(e) => put({ name: e.target.value })}
          placeholder={f.kind === "other" ? "Gold bonds" : kindOf(f.kind).label}
          aria-invalid={!!fieldErr("name") || undefined}
          className={FIELD}
          style={{ borderColor: fieldErr("name") ? "var(--danger)" : undefined }}
        />
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-3.5">
        <AmountInput
          id="inv-amt"
          label={amountLabel(f.kind)}
          value={f.amount}
          onChange={(v) => put({ amount: v })}
          bad={!!fieldErr("amount")}
        />
        {!market && (
          <div className="flex flex-col gap-2">
            <label htmlFor="inv-rate" className="eyebrow">
              Interest rate <span className="font-normal tracking-normal normal-case">· % a year</span>
            </label>
            <input
              id="inv-rate"
              inputMode="decimal"
              value={f.rate}
              onChange={(e) => put({ rate: e.target.value.replace(/[^\d.]/g, "").slice(0, 6) })}
              placeholder="7.1"
              aria-invalid={!!fieldErr("rate") || undefined}
              className={FIELD}
            />
          </div>
        )}
      </div>
      {!market && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-3.5">
          <div className="flex flex-col gap-2">
            <label htmlFor="inv-payout" className="eyebrow">
              Interest paid
            </label>
            <select
              id="inv-payout"
              value={f.payout}
              onChange={(e) => put({ payout: e.target.value })}
              className={`${FIELD} cursor-pointer px-3`}
            >
              {PAYOUTS.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          {f.payout === "maturity" && (
            <div className="flex items-center gap-3 self-end rounded-xl border border-line px-3.5 py-2.5">
              <span className="flex-1 text-sm font-semibold">Compounds every quarter</span>
              <Switch
                on={f.compound}
                onToggle={() => put({ compound: !f.compound })}
                label="Interest compounds every quarter"
              />
            </div>
          )}
        </div>
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-3.5">
        <DatePicker
          id="inv-start"
          label="Started on"
          value={f.start}
          onChange={(e) => put({ start: e.target.value })}
          today={today}
          max={today}
          kind="past"
          error={fieldErr("start")}
        />
        {matures && (
          <DatePicker
            id="inv-mat"
            label="Matures on"
            value={f.maturity}
            onChange={(e) => put({ maturity: e.target.value })}
            today={today}
            min={f.start ? addDaysStr(f.start, 1) : undefined}
            kind="future"
            optional
            error={fieldErr("maturity")}
          />
        )}
      </div>
      {market && (
        <p className="m-0 text-sm text-pretty text-ink-2">
          Market-linked, so there’s no fixed rate. SaveFirst tracks what you put in, not the market value.
        </p>
      )}
      {matures && f.maturity && (
        <div className="flex flex-col gap-2">
          <span id="inv-om-l" className="eyebrow">
            When it matures
          </span>
          <div
            role="radiogroup"
            aria-labelledby="inv-om-l"
            className="flex gap-0.5 rounded-full border border-line p-[3px]"
          >
            {(
              [
                ["payout", "Pays out"],
                ["renew", "Renews at the same rate"],
              ] as const
            ).map(([k, l]) => {
              const on = f.onMature === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => put({ onMature: k })}
                  className="min-h-10 flex-1 cursor-pointer rounded-full border-0 px-2 text-[13px] font-semibold"
                  style={{ background: on ? "var(--ink)" : "transparent", color: on ? "var(--bg)" : "var(--ink-2)" }}
                >
                  {l}
                </button>
              );
            })}
          </div>
          <span className="text-[13px] text-pretty text-muted">
            Used for the projection on the value chart. You still choose what happens when it actually matures.
          </span>
        </div>
      )}
      {f.kind === "ppf" && (
        <div className="flex flex-col gap-2">
          <AmountInput
            id="inv-contrib"
            label="Monthly contribution · optional"
            value={f.contrib}
            onChange={(v) => put({ contrib: v })}
          />
          <span className="text-[13px] text-muted">What you add each month. Used to project the balance.</span>
        </div>
      )}
      {projected && projected.amount > 0 && (
        <p className="tabular m-0 text-sm text-ink-2">
          {projected.each
            ? `About ${inr(projected.amount)} interest ${PAYOUT_LABEL[f.payout].toLowerCase()}. You’ll be reminded to record it.`
            : `About ${inr(projected.amount)} interest by ${shortDate(draft.maturity_date!)}.`}
        </p>
      )}
      {amount > 0 && f.start && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-[13px] text-pretty"
          style={{
            background: over ? "var(--danger-soft)" : "var(--tile-2)",
            color: over ? "var(--danger)" : "var(--ink-2)",
          }}
        >
          <PiggyBank size={16} aria-hidden className="mt-px flex-none" />
          <span className="tabular">
            {over
              ? `${inr(needs)} is more than the ${inr(Math.max(0, pool.free))} of your savings that’s free to invest.`
              : needs > 0
                ? `${inr(needs)} comes out of your savings, leaving ${inr(pool.free - needs)}. Your account balance goes down by the same amount.`
                : needs < 0
                  ? `${inr(-needs)} goes back to your savings, and your account balance goes up by the same amount.`
                  : f.start > today
                    ? `Starts ${shortDate(f.start)}. Nothing comes out of your savings until then.`
                    : f.start < pool.from
                      ? `Started before ${shortDate(pool.from)}, so your savings don’t change. Your account balance still goes down if it started after you set it.`
                      : "Nothing more comes out of your savings."}
          </span>
        </div>
      )}
      {err && err.field !== "start" && (
        <span role="alert" className="text-[13px] font-semibold text-danger">
          {err.text}
        </span>
      )}
    </Dialog>
  );
}

/** Record interest: amount and date, and where it goes. */
/** "₹300 kept in SBI FD · ₹200 to savings": a placed plan for the toast. */
export const placedText = (p: Record<string, number>, label: (k: string) => string) =>
  Object.keys(p)
    .filter((k) => p[k] > 0)
    .map((k) => `${inr(p[k])} ${label(k)}`)
    .join(" · ");
export const goalLabel = (goals: SplitGoal[]) => (k: string) =>
  `to ${goals.find((g) => `g:${g.id}` === k)?.name ?? "a goal"}`;
export const SPEND_PLACE: SplitPlace = {
  key: TO_SPEND,
  card: "Safe to spend",
  sub: "Adds to this cycle’s safe to spend",
  label: "Safe to spend",
};
export const savingsPlace = (card: string): SplitPlace => ({
  key: TO_SAVINGS,
  card,
  sub: "Adds to your savings",
  label: "Savings",
});

export function InterestAllocation({
  total,
  investment,
  goals,
  value,
  onChange,
}: {
  total: number;
  investment: string;
  goals: SplitGoal[];
  value: SplitValue;
  onChange: (value: SplitValue) => void;
}) {
  return (
    <MoneySplit
      total={total}
      heading="Where should the interest go?"
      places={[
        {
          key: KEEP,
          card: "Keep it invested",
          sub: `Adds to ${investment}`,
          label: "Kept invested",
        },
        savingsPlace("To savings"),
        SPEND_PLACE,
      ]}
      goals={goals}
      value={value}
      onChange={onChange}
    />
  );
}

/** Record interest (handoff v6 §8, D18): where it goes, with Money Split. */
function InterestDialog({
  state,
  onClose,
  today,
  earliest,
  goals,
  act,
}: {
  state: { inv: Investment; expected: number; date: string } | null;
  onClose: () => void;
  today: string;
  earliest: string;
  goals: SplitGoal[];
  act: Act;
}) {
  const [amt, setAmt] = useState("");
  const [date, setDate] = useState(today);
  const [split, setSplit] = useState<SplitValue>(init(KEEP));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState(state);
  if (seen !== state) {
    setSeen(state);
    setAmt(state?.expected ? toField(state.expected) : "");
    setDate(state && state.date >= earliest ? state.date : today);
    setSplit(revive(last("interest"), new Set(goals.map((g) => g.id)), init(KEEP)));
    setErr("");
  }
  const amount = paise(amt);
  const inv = state?.inv;
  const plan = exact(split, amount);
  const allKept = amount > 0 && plan[KEEP] === amount;
  // Paid out, it's income: dated from last cycle on. Kept in, any day since it started.
  const min = !inv ? undefined : allKept || inv.start_date > earliest ? inv.start_date : earliest;
  const label = (k: string) =>
    k === KEEP
      ? `kept in ${inv?.name ?? "it"}`
      : k === TO_SAVINGS
        ? "to savings"
        : k === TO_SPEND
          ? "to safe to spend"
          : goalLabel(goals)(k);

  const save = async () => {
    if (!inv) return;
    if (!(amount > 0)) return setErr("Enter the interest you received.");
    if (!date || (min && date < min) || date > today) return setErr("Pick the date it arrived.");
    const why = check(split, amount);
    if (why) return setErr(why);
    remember("interest", split);
    setBusy(true);
    const db = createClient();
    await act(
      () =>
        db.rpc("record_interest", {
          p_inv: inv.id,
          p_amount: amount,
          p_date: date,
          p_to: allKept ? { keep: true } : interestTo(plan),
        }),
      `${inr(amount)} interest recorded · ${placedText(plan, label)}`,
      FAIL,
      (id) => db.rpc("undo_interest", { p_id: id }),
    );
    setBusy(false);
    onClose();
  };

  return (
    <Dialog
      open={!!state}
      onClose={onClose}
      eyebrow={inv?.name ?? "Investment"}
      title="Record interest"
      size="sm"
      onSubmit={() => void save()}
      submitLabel={amount > 0 ? `Record ${inr(amount)}` : "Record interest"}
      busy={busy}
      hint=""
      error={err || undefined}
    >
      <p className="m-0 text-sm text-pretty text-ink-2">
        {state?.expected
          ? `About ${inr(state.expected)} was due. Enter what the bank actually paid.`
          : "Enter what the bank paid. It counts as income in this cycle unless you keep it in the investment."}
      </p>
      <AmountInput
        id="int-amt"
        label="Interest received"
        value={amt}
        onChange={(v) => {
          setAmt(v);
          setErr("");
        }}
        bad={!!err && /nter/.test(err)}
      />
      <DatePicker
        id="int-date"
        label="Arrived on"
        value={date}
        onChange={(e) => {
          setDate(e.target.value);
          setErr("");
        }}
        today={today}
        min={min}
        max={today}
        kind="past"
      />
      <InterestAllocation
        total={amount}
        investment={inv?.name ?? "the investment"}
        goals={goals}
        value={split}
        onChange={(v) => {
          setSplit(v);
          setErr("");
        }}
      />
    </Dialog>
  );
}

/**
 * Close early / Mark matured (handoff v6 §8, D19): what came back, placed with Money Split. What was
 * put in returns to savings by itself; the gain is income. Parts sent elsewhere are moved on.
 */
function CloseDialog({
  inv,
  onClose,
  value,
  today,
  earliest,
  goals,
  act,
}: {
  inv: Investment | null;
  onClose: () => void;
  value: number;
  today: string;
  earliest: string;
  goals: SplitGoal[];
  act: Act;
}) {
  const [amt, setAmt] = useState("");
  const [date, setDate] = useState(today);
  const [split, setSplit] = useState<SplitValue>(init(TO_SAVINGS));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState(inv);
  const matured = !!inv?.maturity_date && inv.maturity_date <= today;
  if (seen !== inv) {
    setSeen(inv);
    // Matured with interest paid at the end: what's expected back is the value plus that interest.
    const atEnd =
      inv && matured && (!inv.payout || inv.payout === "maturity") ? expectedInterest(inv, inv.maturity_date!) : 0;
    setAmt(inv ? toField(value + atEnd) : "");
    setDate(inv && matured && inv.maturity_date! >= earliest ? inv.maturity_date! : today);
    setSplit(revive(last("invClose"), new Set(goals.map((g) => g.id)), init(TO_SAVINGS)));
    setErr("");
  }
  const amount = paise(amt);
  const gain = Math.max(0, amount - value);
  const plan = exact(split, amount);
  // A gain is income, and money moved on makes entries: both are dated from last cycle on.
  const movesOn = Object.keys(plan).some((k) => k !== TO_SAVINGS && plan[k] > 0);
  const min = !inv ? undefined : (gain > 0 || movesOn) && earliest > inv.start_date ? earliest : inv.start_date;
  const label = (k: string) =>
    k === TO_SAVINGS ? "to savings" : k === TO_SPEND ? "to safe to spend" : goalLabel(goals)(k);

  const save = async () => {
    if (!inv) return;
    if (amt === "" || amount < 0) return setErr("Enter how much came back.");
    if (!date || (min && date < min) || date > today) return setErr("Pick the day it closed.");
    const why = check(split, amount);
    if (why) return setErr(why);
    remember("invClose", split);
    const { to, moves } = closeTo(plan, gain);
    setBusy(true);
    const db = createClient();
    await act(
      () =>
        db.rpc("close_investment", {
          p_inv: inv.id,
          p_date: date,
          p_amount: amount,
          p_gain: gain,
          p_to: to,
          p_moves: moves,
        }),
      `${inv.name} closed${amount > 0 ? ` · ${placedText(plan, label)}` : ""}`,
      FAIL,
      () => db.rpc("reopen_investment", { p_inv: inv.id }),
    );
    setBusy(false);
    onClose();
  };

  return (
    <Dialog
      open={!!inv}
      onClose={onClose}
      eyebrow={inv?.name ?? "Investment"}
      title={matured ? "Mark matured" : "Close investment"}
      size="sm"
      onSubmit={() => void save()}
      submitLabel="Close it"
      busy={busy}
      hint=""
      error={err || undefined}
    >
      <p className="tabular m-0 text-sm text-pretty text-ink-2">
        You put in {inr(value)}. Enter what came back to your bank.
      </p>
      <AmountInput
        id="cl-amt"
        label="Amount received"
        value={amt}
        onChange={(v) => {
          setAmt(v);
          setErr("");
        }}
        bad={!!err && /nter/.test(err)}
      />
      <DatePicker
        id="cl-date"
        label="Closed on"
        value={date}
        onChange={(e) => {
          setDate(e.target.value);
          setErr("");
        }}
        today={today}
        min={min}
        max={today}
        kind="past"
      />
      {amt !== "" && (gain > 0 || amount < value) && (
        <p className="tabular m-0 text-[13px] text-pretty text-muted">
          {gain > 0
            ? `${inr(gain)} of it is more than you put in, so it counts as income.`
            : `That’s ${inr(value - amount)} less than you put in.`}
        </p>
      )}
      {amount > 0 && (
        <MoneySplit
          total={amount}
          heading={`Where should ${inr(amount)} go?`}
          places={[savingsPlace("Back to savings"), SPEND_PLACE]}
          goals={goals}
          value={split}
          onChange={(v) => {
            setSplit(v);
            setErr("");
          }}
        />
      )}
    </Dialog>
  );
}

/** Reports › Overview: Investments (handoff §6, screenshot 12). */
export function InvestmentsReport({
  investments,
  interest,
  today,
  onOpen,
}: {
  investments: Investment[];
  interest: InvestmentInterest[];
  today: string;
  onOpen: () => void;
}) {
  const open = investments.filter((v) => !v.closed_on);
  const total = open.reduce((s, v) => s + valueOf(v, interest, today), 0);
  const fy = fyStart(today);
  const thisYear = interest.filter((i) => i.date >= fy).reduce((s, i) => s + Number(i.amount), 0);
  const next = open
    .filter((v) => v.maturity_date && v.maturity_date >= today)
    .sort((a, b) => (a.maturity_date! < b.maturity_date! ? -1 : 1))[0];
  const months = interestByMonth(interest, today);
  const top = Math.max(1, ...months.map((m) => m.amount));
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const tile = (label: string, value: string, sub: string) => (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-[14px] bg-tile-2 px-4 py-3.5">
      <span className="eyebrow">{label}</span>
      <span className="tabular font-serif text-[34px] leading-none">
        <CountUp text={value} />
      </span>
      <span className="text-[13px] text-ink-2">{sub}</span>
    </div>
  );
  return (
    <section
      aria-labelledby="rep-inv"
      className="flex flex-col gap-4 rounded-[18px] border border-line bg-tile p-[22px]"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-line-2 pb-2.5">
        <div className="flex flex-col gap-1">
          <h2 id="rep-inv" className="m-0 font-serif text-[28px] leading-none font-normal">
            Investments
          </h2>
          <span className="text-[13px] text-muted">FDs, RDs and savings accounts. Kept apart from safe to spend.</span>
        </div>
        <button
          type="button"
          onClick={onOpen}
          className="flex min-h-11 cursor-pointer items-center gap-1.5 border-0 bg-transparent px-0.5 text-[13px] font-semibold text-lime-text"
        >
          See investments
          <ArrowRight size={14} aria-hidden />
        </button>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] gap-3">
        {tile("Invested", inr(total), `${open.length} open ${open.length === 1 ? "investment" : "investments"}`)}
        {tile("Interest this year", inr(thisYear), "Since 1 Apr · as you recorded it")}
        {tile("Next maturity", next ? shortDate(next.maturity_date!) : "None", next ? next.name : "Nothing maturing")}
      </div>
      <span className="eyebrow">Interest recorded by month</span>
      <div
        role="img"
        aria-label={`Interest recorded by month: ${months.map((m) => `${MON[+m.key.slice(5) - 1]} ${inr(m.amount)}`).join(", ")}`}
        className="flex h-[130px] items-end gap-2 border-b border-line-2"
      >
        {months.map((m) => (
          <div key={m.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
            {m.amount > 0 && <span className="tabular text-xs font-semibold text-ink-2">{inr(m.amount)}</span>}
            <span
              data-grow="up"
              className="w-full max-w-11 rounded-t-md bg-lime"
              style={{
                height: `${m.amount > 0 ? Math.max(4, (m.amount / top) * 80) : 1}px`,
                opacity: m.amount > 0 ? 1 : 0.25,
              }}
            />
          </div>
        ))}
      </div>
      <div className="-mt-2 flex gap-2">
        {months.map((m) => (
          <span key={m.key} className="flex-1 text-center text-[13px] text-muted">
            {MON[+m.key.slice(5) - 1]}
          </span>
        ))}
      </div>
      <span className="text-[13px] text-pretty text-muted">
        Interest counts as income in the cycle you record it. It is split like your leftover money unless you change it
        when recording.
      </span>
    </section>
  );
}

/**
 * Delete (handoff v6 §8): as if it was never added, with every entry its interest or closing made.
 * What it took from savings and the bank comes back, since both are worked out from the list. No Undo.
 */
function DeleteDialog({
  inv,
  backToSavings,
  backToBank,
  payments,
  onClose,
  act,
}: {
  inv: Investment | null;
  /** What it took from savings (lib/savings.mjs pool window); 0 = not funded from savings here. */
  backToSavings: number;
  /** What it took from the bank since the balance's "as of" day; null = no balance set. */
  backToBank: number | null;
  payments: number;
  onClose: () => void;
  act: Act;
}) {
  const [busy, setBusy] = useState(false);
  // A closed one may have moved money on (to safe to spend or goals); deleting takes that back too.
  const funded = backToSavings > 0 || (backToBank ?? 0) > 0 || !!inv?.closed_on;
  const made = [
    payments > 0 && `${payments} interest ${payments === 1 ? "payment" : "payments"}`,
    inv?.closed_on && Number(inv.closed_gain) > 0 && "the gain from closing it",
  ].filter(Boolean);
  const del = async () => {
    if (!inv) return;
    setBusy(true);
    const back = [
      backToSavings > 0 && `${inr(backToSavings)} back in savings`,
      backToBank !== null && backToBank > 0 && `balance +${inr(backToBank)}`,
    ].filter(Boolean);
    await act(
      () => createClient().rpc("delete_investment", { p_inv: inv.id }),
      `${inv.name} deleted${back.length ? ` · ${back.join(", ")}` : ""}`,
      FAIL,
    );
    setBusy(false);
    onClose();
  };
  const line = (k: string, v: string, c: string) => (
    <div key={k} className="flex justify-between gap-3 text-sm">
      <span className="text-ink-2">{k}</span>
      <span className="tabular font-semibold whitespace-nowrap" style={{ color: c }}>
        {v}
      </span>
    </div>
  );
  return (
    <Dialog
      open={!!inv}
      onClose={onClose}
      eyebrow={inv?.name ?? "Investment"}
      title="Delete investment"
      size="sm"
      onSubmit={() => void del()}
      submitLabel="Delete investment"
      submitTone="danger"
      busy={busy}
      hint=""
    >
      <p className="m-0 text-sm text-pretty text-ink-2">
        {funded
          ? `${inv?.name} will be removed. The money you put in goes back where it came from.`
          : `${inv?.name} will be removed from your list. It wasn’t taken from your savings here, so nothing else changes.`}
      </p>
      {(funded || made.length > 0) && (
        <div className="flex flex-col gap-2 rounded-[14px] bg-tile-2 px-3.5 py-3">
          {backToSavings > 0 && line("Back to your savings", `+${inr(backToSavings)}`, "var(--lime-text)")}
          {backToBank !== null && backToBank > 0 && line("Account balance", `+${inr(backToBank)}`, "var(--lime-text)")}
          {made.length > 0 && line(`The ${made.join(" and ")}`, "Removed too", "var(--muted)")}
        </div>
      )}
      <p className="m-0 text-[13px] text-pretty text-muted">This can’t be undone.</p>
    </Dialog>
  );
}
