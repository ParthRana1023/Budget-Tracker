"use client";

// Investments (handoff v5 §5, Investments.dc.html, screenshots 10, 11, 23) and the Dashboard card
// (§4, screenshot 02). Kept apart from safe to spend (D1): money put in comes out of savings and
// the bank; closing brings it back to savings. Fixed-rate interest is worked out and reminded (D2);
// monthly types take their instalment from savings each month (D3).

import { useEffect, useState } from "react";
import { ArrowRight, Bell, ChevronDown, ChevronLeft, CircleAlert, PiggyBank, Plus } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { addDaysStr, dayLabel, shortDate } from "@/lib/cycle.mjs";
import { currencySymbol, inr, showTyped } from "@/lib/money.mjs";
import { liveGoals } from "@/lib/rollover.mjs";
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
  KINDS,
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
import { chartItem, staleValues } from "@/lib/invChart.mjs";
import DatePicker from "../ui/DatePicker";
import Dialog from "../ui/Dialog";
import { cleanAmount, FIELD, paise, Switch, toField } from "./popups/parts";
import type { Contribution, Goal, Investment, InvestmentInterest, InvestmentValue } from "./types";
import { investNeeds, type savingsPool } from "@/lib/savings.mjs";
import { check, exact, init, last, remember, revive, type SplitValue } from "@/lib/moneySplit.mjs";
import MoneySplit, { type SplitGoal, type SplitPlace } from "../MoneySplit";

export type Act = (
  write: () => PromiseLike<{ error: unknown; data?: unknown }>,
  message: string,
  failMessage: string,
  undo?: (data: unknown) => PromiseLike<{ error: unknown }>,
) => Promise<unknown>;
type Pool = ReturnType<typeof savingsPool>;

const FAIL = "Couldn’t save. Check your connection and try again.";
const PAYOUT_LABEL = Object.fromEntries(PAYOUTS) as Record<string, string>;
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
  const total = open.reduce((s, v) => s + valueOf(v, interest, today), 0);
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
    try {
      localStorage.setItem(NUDGE_KEY, cycle);
    } catch {}
  };
  return (
    <section
      aria-labelledby="inv-h"
      className="sf-rise flex min-w-0 flex-[1_1_300px] flex-col gap-2.5 rounded-[18px] border border-line bg-tile p-[22px]"
      style={{ animationDelay: ".5s" }}
    >
      <span id="inv-h" className="eyebrow">
        Investments
      </span>
      {open.length > 0 ? (
        <>
          <span className="tabular font-serif text-[44px] leading-none">{inr(total)}</span>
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

/** The Investments page. */
export default function Investments({
  investments,
  interest,
  goals,
  contributions,
  balanceFrom = null,
  today,
  earliest,
  pool,
  act,
  onBack,
}: {
  investments: Investment[];
  interest: InvestmentInterest[];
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
  onBack: () => void;
}) {
  const open = investments.filter((v) => !v.closed_on);
  const closed = investments.filter((v) => v.closed_on);
  const total = open.reduce((s, v) => s + valueOf(v, interest, today), 0);
  const earned = interestTotal(interest);
  const soon = maturityNotice(open, today);
  const due = interestDue(open, interest, today);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [form, setForm] = useState<{ edit: Investment | null } | null>(null);
  const [recording, setRecording] = useState<{ inv: Investment; expected: number; date: string } | null>(null);
  const [closing, setClosing] = useState<Investment | null>(null);
  const [deleting, setDeleting] = useState<Investment | null>(null);
  const live = liveGoals(goals, contributions);
  const splitGoals: SplitGoal[] = goals.filter((g) => live.has(g.id)).map((g) => ({ id: g.id, name: g.name }));

  const row = (v: Investment) => {
    const isOpen = expanded === v.id;
    const market = isMarket(v.kind),
      monthly = isMonthly(v.kind);
    const value = valueOf(v, interest, today);
    const days = v.maturity_date ? daysBetween(today, v.maturity_date) : null;
    const sub = [
      kindOf(v.kind).label,
      v.rate ? `${Number(v.rate)}%` : null,
      monthly ? `${inr(Number(v.amount))} a month` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const right = v.closed_on
      ? `Closed ${when(v.closed_on, today)}`
      : v.maturity_date
        ? days! <= 0
          ? `Matured ${when(v.maturity_date, today)}`
          : `Matures ${when(v.maturity_date, today)}`
        : "No maturity";
    const history = interest.filter((i) => i.investment_id === v.id).sort((a, b) => (a.date < b.date ? 1 : -1));
    const projected = projectedReturn(v);
    const dueHere = due.find((d) => d.inv.id === v.id);
    const detail = (label: string, val: string) => (
      <div className="flex min-w-[130px] flex-1 flex-col gap-0.5">
        <span className="text-[13px] text-muted">{label}</span>
        <span className="tabular font-semibold">{val}</span>
      </div>
    );
    return (
      <div
        key={v.id}
        className="flex flex-col border-t border-line first:border-t-0"
        data-testid="inv-row"
        data-name={v.name}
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
            <span className="tabular font-bold">{inr(v.closed_on ? Number(v.closed_amount) : value)}</span>
            <span
              className="text-[13px]"
              style={{ color: !v.closed_on && days !== null && days <= 45 ? "var(--warn)" : "var(--muted)" }}
            >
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
        {isOpen && (
          <div id={`inv-${v.id}`} className="flex flex-col gap-3.5 pb-4 pl-[54px] max-[480px]:pl-0">
            <div className="flex flex-wrap gap-x-6 gap-y-3">
              {detail("Started", when(v.start_date, today))}
              {detail(monthly ? "Paid in so far" : "Put in", inr(paidIn(v, today)))}
              {monthly && detail("Each month", inr(Number(v.amount)))}
              {!market && detail("Interest paid", PAYOUT_LABEL[v.payout] ?? "—")}
              {!market && detail("Interest so far", inr(interestTotal(interest, v.id)))}
            </div>
            {market ? (
              <p className="m-0 text-sm text-pretty text-ink-2">
                Market-linked, so there’s no interest to record. SaveFirst tracks what you put in, not the market value.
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
                        <span className="font-semibold">{inr(Number(i.amount))}</span>
                      </div>
                    ))
                  ) : (
                    <span className="text-sm text-muted">Nothing recorded yet.</span>
                  )}
                </div>
              </>
            )}
            <div className="flex flex-wrap gap-2">
              {!v.closed_on && (
                <>
                  {!market && (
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
                    className="h-11 cursor-pointer rounded-full border border-line-2 bg-transparent px-4 text-[13px] font-semibold text-ink"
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
        <button
          type="button"
          onClick={onBack}
          className="-ml-2.5 flex h-11 cursor-pointer items-center gap-0.5 rounded-full border-0 bg-transparent pr-3.5 pl-1.5 text-sm font-semibold text-ink-2 hover:text-ink"
        >
          <ChevronLeft size={20} aria-hidden />
          Dashboard
        </button>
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
        <h1 className="tabular m-0 font-serif text-[clamp(64px,12vw,112px)] leading-[.95] font-normal tracking-[-0.02em]">
          {inr(total)}
        </h1>
        <p className="m-0 text-[15px] text-pretty text-ink-2">
          {open.length} open · {inr(earned)} interest recorded so far. This money is kept apart from your monthly plan.
        </p>
        <p className="tabular m-0 text-[15px] text-pretty text-ink-2" data-testid="free-savings">
          {pool.free >= 0
            ? `${inr(pool.free)} of your savings is free to invest.`
            : `${inr(-pool.free)} more is invested than you’ve saved since ${shortDate(pool.since)}.`}{" "}
          Money in goals stays there.
        </p>
      </section>

      {soon && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[18px] border border-line bg-warn-soft px-5 py-4"
        >
          <CircleAlert size={16} aria-hidden className="flex-none text-warn" />
          <span className="min-w-0 flex-[1_1_260px] text-sm text-pretty">
            {soon.days > 0
              ? `${soon.inv.name} matures in ${soon.days} ${soon.days === 1 ? "day" : "days"}, on ${shortDate(soon.inv.maturity_date!)}. Decide whether to renew it or move the money.`
              : `${soon.inv.name} matured on ${shortDate(soon.inv.maturity_date!)}. Mark it closed and choose where the money goes.`}
          </span>
          <button
            type="button"
            onClick={() => (soon.days > 0 ? setExpanded(soon.inv.id) : setClosing(soon.inv))}
            className="h-11 cursor-pointer rounded-full border border-line-2 bg-tile px-4 text-[13px] font-bold text-ink"
          >
            {soon.days > 0 ? "Plan for it" : "Mark matured"}
          </button>
        </div>
      )}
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

      <section className="flex flex-col rounded-[18px] border border-line bg-tile px-6 py-5 max-[480px]:px-4">
        <h2 className="m-0 border-b border-line pb-4 font-serif text-[28px] leading-none font-normal">Open</h2>
        {open.length ? (
          open.map(row)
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
        value={closing ? valueOf(closing, interest, today) : 0}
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
    </>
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
  const chips = (group: string, title: string, sub: string) => (
    <div className="flex flex-col gap-2">
      <span className="flex flex-wrap items-baseline gap-x-2.5">
        <span className="eyebrow">{title}</span>
        {sub && <span className="text-[13px] text-muted">{sub}</span>}
      </span>
      <div role="radiogroup" aria-label={title} className="flex flex-wrap gap-1.5">
        {KINDS.filter((k) => k.group === group).map((k) => {
          const on = f.kind === k.k;
          return (
            <button
              key={k.k}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => put({ kind: k.k, ...(!hasMaturity(k.k) ? { maturity: "" } : {}) })}
              className="flex h-11 cursor-pointer items-center gap-2 rounded-full border py-1 pr-4 pl-1.5 text-sm font-semibold text-ink"
              style={{
                borderColor: on ? "var(--lime)" : "var(--line-2)",
                background: on ? "var(--lime-soft)" : "transparent",
              }}
            >
              <span
                aria-hidden
                className="flex h-8 min-w-8 items-center justify-center rounded-full px-1 text-[10px] font-bold"
                style={{
                  background: on ? "var(--lime)" : "var(--tile-2)",
                  color: on ? "var(--lime-ink)" : "var(--ink-2)",
                }}
              >
                {k.tag}
              </span>
              {k.label}
            </button>
          );
        })}
      </div>
    </div>
  );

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
      {chips("interest", "With interest", "Has a fixed rate")}
      {chips("market", "Market-linked", "No fixed rate. Tracks what you put in")}
      {chips("other", "Other", "")}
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
      <MoneySplit
        total={amount}
        heading="Where should the interest go?"
        places={[
          {
            key: KEEP,
            card: "Keep it invested",
            sub: `Adds to ${inv?.name ?? "the investment"}`,
            label: "Kept invested",
          },
          savingsPlace("To savings"),
          SPEND_PLACE,
        ]}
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
      <span className="tabular font-serif text-[34px] leading-none">{value}</span>
      <span className="text-[13px] text-ink-2">{sub}</span>
    </div>
  );
  return (
    <section
      aria-labelledby="rep-inv"
      className="sf-rise flex flex-col gap-4 rounded-[18px] border border-line bg-tile p-[22px]"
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
