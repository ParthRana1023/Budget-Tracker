"use client";

// Net worth (design handoff v12, Net Worth.dc.html; plans/v12-ui-plan.md UI-3): the total with its
// change since the last tracked month and why, what you have against what you owe, the last 12
// months with gaps you can fill in, and where each figure comes from. Numbers: lib/netWorth.mjs.

import { useEffect, useState } from "react";
import {
  CreditCard,
  HandCoins,
  Landmark,
  LineChart,
  Plus,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { outstanding } from "@/lib/debts.mjs";
import { monthLabel, shortDate } from "@/lib/cycle.mjs";
import { currencySymbol, inr, showTyped, toMinor } from "@/lib/money.mjs";
import {
  netWorthOn,
  partChanges,
  reasonLine,
  type Input,
  type NetWorth as Worth,
  type Point,
} from "@/lib/netWorth.mjs";
import type { Act } from "../dashboard/Investments";
import { cleanAmount, paise, toField } from "../dashboard/popups/parts";
import Dialog from "../ui/Dialog";

/** Where a breakdown row or "Add my bank balance" goes in the shell. */
type View = "dashboard" | "investments" | "people" | "debts";
const FAIL = "Couldn’t save. Check your connection and try again.";
const MONTH = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const CARD = "rounded-[18px] border border-line bg-tile";
const name = (month: string) => MONTH[Number(month.slice(5, 7)) - 1];
const short = (month: string) => name(month).slice(0, 3);
const long = (month: string) => `${name(month)} ${month.slice(0, 4)}`;
const signed = (n: number) => `${n < 0 ? "−" : "+"}${inr(Math.abs(n))}`;

type Change = { month: string; now: number; from: string; change: number; skipped: boolean } | null;

export default function NetWorth({
  userId,
  today,
  input,
  worth,
  history,
  change,
  loans,
  act,
  onGo,
  onAddBank,
}: {
  userId: string;
  today: string;
  /** What netWorth was worked out from: earlier months and the reason line use it too. */
  input: Input;
  worth: Worth;
  history: Point[];
  change: Change;
  /** Open loans, for "3 loans · see Debts". */
  loans: number;
  act: Act;
  onGo: (v: View) => void;
  /** To the Dashboard with the Account balance sheet open. */
  onAddBank: () => void;
}) {
  const last = history.length - 1;
  const [pick, setPick] = useState(last);
  const [fill, setFill] = useState<Point | null>(null);
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get("m");
    const i = history.findIndex((p) => p.month === m);
    if (i >= 0) setPick(i);
    // Only the address it opened with.
  }, []);
  const choose = (i: number) => {
    setPick(i);
    window.history.replaceState(null, "", i === last ? "/net-worth" : `/net-worth?m=${history[i].month}`);
  };

  const noBank = worth.total == null;
  const from = change ? history.find((p) => p.month === change.from) : null;
  // What moved it: part by part when the earlier month was worked out, not typed in.
  const reason = change
    ? change.skipped
      ? `${name(history[last - 1].month)} wasn’t tracked, so this compares with ${name(change.from)}.`
      : from && !from.manual
        ? reasonLine(partChanges(netWorthOn(input, from.date), worth), change.change)
        : null
    : null;
  const gaps = history.filter((p, i) => p.total == null && i < last).length;
  const per100 = worth.assetsTotal > 0 ? Math.round((worth.liabilitiesTotal / worth.assetsTotal) * 100) : null;
  const db = createClient();

  const save = (p: Point, row: { bank: number; investments: number; cash: number; cards: number }) => {
    setFill(null);
    void act(
      () =>
        db
          .from("net_worth_months")
          .upsert({ user_id: userId, month: p.month, ...row }, { onConflict: "user_id,month" }),
      `${long(p.month)} added`,
      FAIL,
      () => db.from("net_worth_months").delete().eq("user_id", userId).eq("month", p.month),
    );
  };
  const unfill = (p: Point) => {
    const was = input.manualMonths?.find((m) => m.month === p.month);
    setFill(null);
    void act(
      () => db.from("net_worth_months").delete().eq("user_id", userId).eq("month", p.month),
      `${long(p.month)} is a gap again`,
      FAIL,
      () =>
        db.from("net_worth_months").insert({
          user_id: userId,
          month: p.month,
          bank: was?.bank ?? 0,
          investments: was?.investments ?? 0,
          cash: was?.cash ?? 0,
          cards: was?.cards ?? 0,
        }),
    );
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <h1 className="m-0 font-serif text-[56px] leading-none font-normal">Net worth</h1>
        <span className="text-[13px] text-muted">
          As of {shortDate(today)} {today.slice(0, 4)}
        </span>
      </div>

      <div className={`${CARD} flex flex-col gap-4 p-[clamp(20px,4vw,34px)]`}>
        {noBank ? (
          <>
            <span
              aria-label="Not known yet"
              className="font-serif text-[clamp(60px,13vw,124px)] leading-none text-line-2"
            >
              {currencySymbol()} ——
            </span>
            <p className="m-0 max-w-[560px] font-serif text-[24px] leading-snug text-pretty text-ink-2 italic">
              Add what’s in your bank and your net worth fills in. Everything else is already counted.
            </p>
            <button
              type="button"
              onClick={onAddBank}
              aria-haspopup="dialog"
              className="flex h-12 cursor-pointer items-center gap-2 self-start rounded-full border-0 bg-lime px-5 text-sm font-bold text-lime-ink"
            >
              <Plus size={16} aria-hidden />
              Add my bank balance
            </button>
            <span className="tabular text-[13px] text-muted">
              Without the bank it’s {inr(worth.withoutBank)}, so it isn’t shown yet.
            </span>
          </>
        ) : (
          <>
            <span className="tabular font-serif text-[clamp(60px,13vw,124px)] leading-none">{inr(worth.total!)}</span>
            {change && (
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
                <span
                  className="tabular flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-bold"
                  style={{
                    background: change.change < 0 ? "var(--danger-soft)" : "var(--lime-soft)",
                    color: change.change < 0 ? "var(--danger)" : "var(--lime-text)",
                  }}
                >
                  {change.change < 0 ? <TrendingDown size={15} aria-hidden /> : <TrendingUp size={15} aria-hidden />}
                  {signed(change.change)} since {name(change.from)}
                </span>
                {reason && <span className="text-sm text-pretty text-ink-2">{reason}</span>}
              </div>
            )}
          </>
        )}
        <SplitBar have={worth.assetsTotal} owe={worth.liabilitiesTotal} />
        {per100 != null && (
          <span className="tabular text-[13px] text-muted">
            For every {inr(toMinor(100))} you have, you owe {inr(toMinor(per100))}.
          </span>
        )}
      </div>

      <section className={`${CARD} flex flex-col gap-4 p-[clamp(18px,3vw,26px)]`}>
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="m-0 font-serif text-[30px] leading-none font-normal">Last 12 months</h2>
          <span className="flex gap-4 text-[12px] text-muted" aria-hidden>
            <span className="flex items-center gap-1.5">
              <span className="h-[3px] w-4 rounded-full bg-lime" />
              Tracked
            </span>
            <span className="flex items-center gap-1.5">
              <span className="size-3 rounded-[3px] border border-dashed border-line-2" />
              Not tracked
            </span>
          </span>
        </div>
        <Chart history={history} pick={pick} />
        <div role="radiogroup" aria-label="Month" className="grid grid-cols-12 gap-0.5">
          {history.map((p, i) => (
            <button
              key={p.month}
              type="button"
              role="radio"
              aria-checked={pick === i}
              aria-label={`${long(p.month)}${p.total == null ? ", not tracked" : ""}`}
              onClick={() => choose(i)}
              className="flex h-11 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-0 text-[13px] font-semibold"
              style={{
                background: pick === i ? "var(--ink)" : "transparent",
                color: pick === i ? "var(--bg)" : p.total == null ? "var(--muted)" : "var(--ink-2)",
              }}
            >
              <span className="max-[520px]:hidden">{short(p.month)}</span>
              <span className="min-[521px]:hidden">{name(p.month)[0]}</span>
              <span
                aria-hidden
                className="size-1 rounded-full"
                style={{
                  background: p.total == null ? "transparent" : i === last ? "var(--lime)" : "var(--muted)",
                }}
              />
            </button>
          ))}
        </div>
        <Panel
          history={history}
          i={pick}
          last={last}
          noBank={noBank}
          onFill={() => setFill(history[pick])}
          onGo={onGo}
        />
        {gaps > 0 && (
          <span className="text-[13px] text-muted">
            {gaps === 1
              ? "1 month wasn’t tracked. Pick it to add what you had then."
              : `${gaps} months weren’t tracked. Pick one to add what you had then.`}
          </span>
        )}
      </section>

      <div className="grid items-start gap-4 min-[860px]:grid-cols-2">
        <Breakdown
          title="What you have"
          total={worth.assetsTotal}
          tone="var(--lime)"
          rows={[
            noBank
              ? {
                  icon: Landmark,
                  label: "Bank",
                  sub: "Not added yet. Add it on the Dashboard.",
                  value: null,
                  go: "dashboard" as View,
                }
              : {
                  icon: Landmark,
                  label: worth.goals > 0 ? "Bank, with goal money" : "Bank",
                  sub:
                    worth.goals > 0 ? `${inr(worth.goals)} of it is set aside for goals` : "Your account balance today",
                  value: worth.assets.bank,
                  go: "dashboard" as View,
                },
            {
              icon: LineChart,
              label: "Investments",
              sub: "Deposits, PPF, funds and stocks",
              value: worth.assets.investments,
              go: "investments",
            },
            { icon: Wallet, label: "Cash", sub: "In your wallet", value: worth.assets.cash, go: "dashboard" },
            {
              icon: HandCoins,
              label: "Owed to you",
              sub: "Splits people haven’t paid back",
              value: worth.assets.owedToYou,
              go: "people",
            },
          ]}
          onGo={onGo}
        />
        <Breakdown
          title="What you owe"
          total={worth.liabilitiesTotal}
          tone="var(--danger)"
          rows={[
            {
              icon: TrendingDown,
              label: "Loans",
              sub: loans ? `${loans} ${loans === 1 ? "loan" : "loans"} · see Debts` : "No loans · add one in Debts",
              value: worth.liabilities.loans,
              go: "debts",
            },
            {
              icon: CreditCard,
              label: "Card dues",
              sub: "Everything owed on your cards today",
              value: worth.liabilities.cards,
              go: "dashboard",
            },
            {
              icon: Users,
              label: "You owe people",
              sub: "Splits you haven’t paid back",
              value: worth.liabilities.youOwe,
              go: "people",
            },
          ]}
          onGo={onGo}
        />
      </div>

      <details className="group px-1">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink-2 hover:text-ink">
          How it’s worked out
        </summary>
        <ul className="m-0 mt-1 flex flex-col gap-1.5 pl-5 text-sm text-pretty text-ink-2">
          <li>Goal money is counted once, inside the bank figure.</li>
          <li>Funds and stocks use their last updated value.</li>
          <li>Card dues are the full amount owed on the cards.</li>
          <li>A month without a bank figure stays a gap, never zero.</li>
        </ul>
      </details>

      {fill && (
        <FillSheet
          point={fill}
          loans={(input.debts ?? []).reduce((s, d) => s + outstanding(d, input.payments ?? [], fill.date), 0)}
          was={input.manualMonths?.find((m) => m.month === fill.month) ?? null}
          onClose={() => setFill(null)}
          onSave={(row) => save(fill, row)}
          onUnfill={() => unfill(fill)}
        />
      )}
    </section>
  );
}

function SplitBar({ have, owe }: { have: number; owe: number }) {
  const sum = have + owe;
  return (
    <div className="flex flex-col gap-2">
      <div aria-hidden className="flex h-3.5 gap-[3px]">
        {sum > 0 ? (
          <>
            {have > 0 && <span className="h-full rounded-full bg-lime" style={{ flexGrow: have }} />}
            {owe > 0 && <span className="h-full rounded-full bg-danger" style={{ flexGrow: owe }} />}
          </>
        ) : (
          <span className="h-full flex-1 rounded-full bg-track" />
        )}
      </div>
      <div className="tabular flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm">
        <span className="flex items-center gap-2 text-ink-2">
          <span aria-hidden className="size-2.5 rounded-[3px] bg-lime" />
          You have <b className="text-ink">{inr(have)}</b>
        </span>
        <span className="flex items-center gap-2 text-ink-2">
          <span aria-hidden className="size-2.5 rounded-[3px] bg-danger" />
          You owe <b className="text-ink">{inr(owe)}</b>
        </span>
      </div>
    </div>
  );
}

/** Tracked months joined by a line; a gap is a dashed full-height column. */
function Chart({ history, pick }: { history: Point[]; pick: number }) {
  const vals = history.map((p) => p.total).filter((v): v is number => v != null);
  const lo = Math.min(...vals),
    hi = Math.max(...vals);
  const n = history.length;
  const x = (i: number) => ((i + 0.5) / n) * 100;
  const y = (v: number) => (hi === lo ? 50 : 8 + (1 - (v - lo) / (hi - lo)) * 84);
  const last = n - 1;
  const gaps = history.filter((p) => p.total == null).map((p) => long(p.month));
  const label =
    (vals.length
      ? `Net worth by month: ${history
          .filter((p) => p.total != null)
          .map((p) => `${long(p.month)} ${inr(p.total!)}`)
          .join(", ")}.`
      : "No months tracked yet.") + (gaps.length ? ` Not tracked: ${gaps.join(", ")}.` : "");
  return (
    <div role="img" aria-label={label} className="relative h-[220px]">
      {history.map((p, i) =>
        p.total == null ? (
          <span
            key={p.month}
            aria-hidden
            className="absolute inset-y-0 rounded-md border border-dashed border-line-2 bg-tile-2"
            style={{ left: `calc(${(i / n) * 100}% + 3px)`, width: `calc(${100 / n}% - 6px)` }}
          />
        ) : null,
      )}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
        {history.slice(1).map((p, k) => {
          const a = history[k];
          return a.total != null && p.total != null ? (
            <line
              key={p.month}
              x1={x(k)}
              x2={x(k + 1)}
              y1={y(a.total)}
              y2={y(p.total)}
              stroke="var(--lime)"
              strokeWidth={2.5}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : null;
        })}
      </svg>
      {history.map((p, i) =>
        p.total == null ? null : (
          <span
            key={p.month}
            aria-hidden
            className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-lime"
            style={{
              left: `${x(i)}%`,
              top: `${y(p.total)}%`,
              width: i === last || i === pick ? 16 : 10,
              height: i === last || i === pick ? 16 : 10,
              boxShadow: i === last || i === pick ? "0 0 0 3px var(--tile), 0 0 0 5px var(--lime)" : "none",
            }}
          />
        ),
      )}
    </div>
  );
}

function Panel({
  history,
  i,
  last,
  noBank,
  onFill,
  onGo,
}: {
  history: Point[];
  i: number;
  last: number;
  noBank: boolean;
  onFill: () => void;
  onGo: (v: View) => void;
}) {
  const p = history[i];
  const prev = history.slice(0, i).findLast((q) => q.total != null);
  const isNow = i === last;
  const BTN = "h-11 cursor-pointer rounded-full border-0 px-4 text-sm font-bold";
  let body;
  if (p.total != null) {
    const diff = prev ? p.total - prev.total! : null;
    body = (
      <>
        <span className="tabular text-xl font-bold">{inr(p.total)}</span>
        {diff != null && (
          <span className="tabular text-[13px]" style={{ color: diff < 0 ? "var(--danger)" : "var(--lime-text)" }}>
            {diff === 0
              ? `Same as ${monthLabel(prev!.date)}`
              : `${diff < 0 ? "Down" : "Up"} ${inr(Math.abs(diff))} from ${monthLabel(prev!.date)}`}
          </span>
        )}
      </>
    );
  } else if (isNow && noBank) {
    body = (
      <>
        <b className="text-[17px]">Waiting for your bank balance</b>
        <span className="text-[13px] text-muted">
          <button
            type="button"
            onClick={() => onGo("dashboard")}
            className="cursor-pointer border-0 bg-transparent p-0 text-[13px] text-muted underline"
          >
            Add it on the Dashboard
          </button>{" "}
          and this month fills in.
        </span>
      </>
    );
  } else {
    body = (
      <>
        <b className="text-[17px]">Not tracked</b>
        <span className="text-[13px] text-muted">Add what you had at the end of {name(p.month)} and it fills in.</span>
      </>
    );
  }
  const canFill = !isNow && (p.total == null || p.manual);
  return (
    <div aria-live="polite" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-tile-2 p-4">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-[13px] text-muted">
          {long(p.month)}
          {isNow && p.total != null ? " · so far" : ""}
          {p.manual ? " · filled in by you" : ""}
        </span>
        {body}
      </div>
      {canFill && (
        <button
          type="button"
          onClick={onFill}
          aria-haspopup="dialog"
          className={`${BTN} ${p.manual ? "border border-line-2 bg-transparent text-ink" : "bg-lime text-lime-ink"}`}
        >
          {p.manual ? `Change ${short(p.month)} balances` : `Add ${short(p.month)} balances`}
        </button>
      )}
    </div>
  );
}

type BRow = { icon: LucideIcon; label: string; sub: string; value: number | null; go: View };
function Breakdown({
  title,
  total,
  tone,
  rows,
  onGo,
}: {
  title: string;
  total: number;
  tone: string;
  rows: BRow[];
  onGo: (v: View) => void;
}) {
  return (
    <section className={`${CARD} flex flex-col p-[clamp(18px,3vw,24px)] pb-2`}>
      <div className="flex items-baseline justify-between gap-3 border-b border-line pb-3">
        <h2 className="m-0 font-serif text-[30px] leading-none font-normal">{title}</h2>
        <b className="tabular text-lg" style={{ color: tone === "var(--danger)" ? tone : "var(--ink)" }}>
          {inr(total)}
        </b>
      </div>
      <ul className="m-0 flex list-none flex-col p-0">
        {rows.map((r) => (
          <li key={r.label} className="border-b border-line last:border-0">
            <button
              type="button"
              onClick={() => onGo(r.go)}
              className="flex w-full cursor-pointer flex-col gap-2.5 border-0 bg-transparent py-3.5 text-left text-ink"
            >
              <span className="flex w-full items-center gap-3">
                <span className="grid size-9 flex-none place-items-center rounded-xl bg-tile-2 text-ink-2">
                  <r.icon size={17} aria-hidden />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <b className="text-[15px]">{r.label}</b>
                  <span className="text-[13px] text-muted">{r.sub}</span>
                </span>
                {r.value == null ? (
                  <b className="text-sm text-lime-text">Add</b>
                ) : (
                  <b className="tabular text-[15px]">{inr(r.value)}</b>
                )}
              </span>
              <span aria-hidden className="ml-12 block h-1 overflow-hidden rounded-full bg-track">
                <span
                  className="block h-full min-w-1.5 rounded-full"
                  style={{
                    background: tone,
                    width: `${total > 0 && r.value ? Math.max(0, Math.min(100, (r.value / total) * 100)) : 0}%`,
                  }}
                />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function FillSheet({
  point,
  loans,
  was,
  onClose,
  onSave,
  onUnfill,
}: {
  point: Point;
  loans: number;
  was: { bank: number; investments?: number; cash?: number; cards?: number } | null;
  onClose: () => void;
  onSave: (row: { bank: number; investments: number; cash: number; cards: number }) => void;
  onUnfill: () => void;
}) {
  const field = (v?: number) => (v ? toField(Number(v)) : "");
  const [f, setF] = useState({
    bank: field(was?.bank),
    investments: field(was?.investments),
    cash: field(was?.cash),
    cards: field(was?.cards),
  });
  const [err, setErr] = useState<string | null>(null);
  const row = { bank: paise(f.bank), investments: paise(f.investments), cash: paise(f.cash), cards: paise(f.cards) };
  const total = row.bank + row.investments + row.cash - row.cards - loans;
  const m = short(point.month);
  const FIELDS = [
    ["bank", "Bank", "Including goal money"],
    ["investments", "Investments", "What they were worth"],
    ["cash", "Cash", "Optional"],
    ["cards", "Card dues", "What you owed on cards"],
  ] as const;

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow="Fill a gap"
      title={long(point.month)}
      dirty={Object.values(f).some(Boolean)}
      error={err}
      submitLabel={`Save ${m}`}
      cancelLabel={was ? "Make it a gap again" : "Leave it as a gap"}
      onCancel={was ? onUnfill : onClose}
      onSubmit={(e) => {
        e.preventDefault();
        if (f.bank.trim() === "") return setErr("Add at least what was in your bank that month.");
        onSave(row);
      }}
    >
      <p className="m-0 text-sm text-pretty text-ink-2">
        Use your statements from the end of that month. Rough is fine; you can change it later.
      </p>
      {FIELDS.map(([k, l, s]) => (
        <div key={k} className="flex items-center justify-between gap-4">
          <label htmlFor={`nw-${k}`} className="flex flex-col gap-0.5">
            <b className="text-sm">{l}</b>
            <span className="text-[12px] text-muted">{s}</span>
          </label>
          <span
            className="flex h-12 w-[min(232px,55%)] items-center gap-1.5 rounded-xl border bg-tile-2 px-3.5 focus-within:border-lime focus-within:shadow-[0_0_0_3px_var(--lime-soft)]"
            style={{ borderColor: err && k === "bank" ? "var(--danger)" : "var(--line-2)" }}
          >
            <span className="text-muted">{currencySymbol()}</span>
            <input
              id={`nw-${k}`}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              value={showTyped(f[k])}
              aria-invalid={(!!err && k === "bank") || undefined}
              onChange={(e) => {
                setErr(null);
                setF((x) => ({ ...x, [k]: cleanAmount(e.target.value) }));
              }}
              className="tabular h-full w-full min-w-0 border-0 bg-transparent p-0 text-[15px] text-ink outline-none"
            />
          </span>
        </div>
      ))}
      <div className="tabular flex justify-between gap-3 rounded-xl bg-tile-2 px-4 py-3.5 text-sm">
        <span className="text-ink-2">Loans, from Debts</span>
        <b>{inr(loans)}</b>
      </div>
      <div aria-live="polite" className="flex items-baseline justify-between gap-3">
        <b className="text-sm">Net worth for {monthLabel(point.date)}</b>
        <span className="tabular font-serif text-[34px] leading-none">
          {total < 0 ? "−" : ""}
          {inr(Math.abs(total))}
        </span>
      </div>
    </Dialog>
  );
}
