"use client";

// Record reimbursement (handoff v7 §9): both ways, one amount split across people
// (lib/trips.mjs reimburse), netting with offset records. From an expense row it's linked to that
// expense, without the direction switch, the total box or the people list. With trip EVERYDAY
// (lib/trips.mjs) it's the Ledger's: money others owe you on everyday expenses, paid back to you only.

import { useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { inr } from "@/lib/money.mjs";
import { backByTx, outByTx, reimburse, tripPeople } from "@/lib/trips.mjs";
import Dialog from "../ui/Dialog";
import DatePicker from "../ui/DatePicker";
import { AmountInput, type Act } from "./Investments";
import { CASH_WHOLE, notWhole, paise, toField } from "./popups/parts";
import type { PopupContext } from "./popups/context";
import type { Trip, Tx } from "./types";

const FAIL = "Couldn’t save. Check your connection and try again.";
/** Decision G: no Bank; Other moves the bank like UPI. */
const HOW = [
  ["upi", "UPI"],
  ["cash", "Cash"],
  ["other", "Other"],
] as const;
type How = (typeof HOW)[number][0];
type Dir = "in" | "out";

/** What opens the dialog: the header button (no person), or an expense row (person + expense). */
export type ReimburseOpen = { trip: Trip; dir?: Dir; person?: string; tx?: Tx };

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex min-h-11 gap-0.5 rounded-full border border-line p-[3px]">
      {options.map(([k, l]) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={value === k}
          onClick={() => onChange(k)}
          className="min-w-0 flex-1 cursor-pointer rounded-full border-0 px-2 text-[13px] font-semibold transition-[background,color] duration-200 motion-reduce:transition-none"
          style={{
            background: value === k ? "var(--ink)" : "transparent",
            color: value === k ? "var(--bg)" : "var(--ink-2)",
          }}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

export default function ReimburseDialog({
  state,
  ctx,
  act,
  onClose,
}: {
  state: ReimburseOpen | null;
  ctx: PopupContext;
  act: Act;
  onClose: () => void;
}) {
  const entries = ctx.transactions;
  const [dir, setDir] = useState<Dir>("in");
  const [person, setPerson] = useState("");
  const [amt, setAmt] = useState("");
  const [offset, setOffset] = useState(true);
  const [date, setDate] = useState(ctx.today);
  const [how, setHow] = useState<How>("upi");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState<ReimburseOpen | null>(null);

  const trip = state?.trip;
  const tx = state?.tx;
  const single = !!tx;
  const ps = trip ? tripPeople(trip, entries) : [];
  const me = ps.find((p) => p.name === person);
  // Left on the linked expense: their share less what's back (in), or your share less what you paid (out).
  const onTx = (d: Dir, p: string) =>
    !trip || !tx
      ? 0
      : d === "in"
        ? Math.max(0, Number(tx.shares?.[p] ?? 0) - (backByTx(trip, entries).back[tx.id]?.[p] ?? 0))
        : Math.max(0, Number(tx.my_share ?? 0) - (outByTx(trip, entries).back[tx.id]?.[p] ?? 0));
  // The amount to prefill: what's left, less what netting covers (out).
  const fill = (d: Dir, p: string, off: boolean) => {
    const q = ps.find((x) => x.name === p);
    if (!q) return "";
    if (d === "in") return toField(single ? onTx("in", p) : q.left);
    const base = single ? onTx("out", p) : q.oLeft;
    return toField(Math.max(0, base - (off ? Math.min(q.left, base) : 0)));
  };
  const pick = (d: Dir, p?: string) => {
    const x =
      d === "out"
        ? (ps.find((q) => q.name === p) ?? ps.find((q) => q.oLeft > 0) ?? ps.find((q) => q.owe > 0))
        : (ps.find((q) => q.name === p) ?? ps.find((q) => q.left > 0) ?? ps[0]);
    setDir(d);
    setPerson(x?.name ?? "");
    setAmt(x ? fill(d, x.name, true) : "");
    setOffset(true);
    setErr("");
  };
  if (seen !== state) {
    setSeen(state);
    if (state) {
      pick(state.dir ?? (ps.some((x) => x.left > 0) || !ps.some((x) => x.oLeft > 0) ? "in" : "out"), state.person);
      setDate(ctx.today);
      setHow("upi");
    }
  }
  if (!state || !trip) return null;

  const a = paise(amt);
  const out = dir === "out";
  const base = out ? (single ? onTx("out", person) : (me?.oLeft ?? 0)) : 0;
  const netOn = out && !!me && me.left > 0 && base > 0;
  const off = netOn && offset ? Math.min(me.left, base) : 0;
  const plan =
    person && (a > 0 || off > 0)
      ? reimburse(trip, entries, {
          dir,
          person,
          amount: a,
          how,
          auto: !single,
          repays: tx?.id ?? null,
          offset: out && offset,
        })
      : null;
  const got = new Map<string, number>(plan && plan.error === undefined ? plan.parts : []);
  const list = out ? ps.filter((p) => p.owe > 0) : trip.id ? ps : ps.filter((p) => p.owed > 0);
  const totalLeft = ps.reduce((s, p) => s + (out ? p.oLeft : p.left), 0);
  const totalDone = ps.reduce((s, p) => s + (out ? Math.min(p.paid, p.owe) : Math.min(p.back, p.owed)), 0);
  const owing = ps.filter((p) => (out ? p.oLeft : p.left) > 0).length;

  const save = async () => {
    if (!person) return setErr(out ? "Pick who you paid." : "Pick who paid you back.");
    if (a > 0 && how === "cash" && notWhole(a)) return setErr(CASH_WHOLE);
    const r = reimburse(trip, entries, {
      dir,
      person,
      amount: a,
      how,
      auto: !single,
      repays: tx?.id ?? null,
      offset: out && offset,
    });
    if (r.error !== undefined) return setErr(r.error);
    const note = (p: string) => (out ? `Paid ${p} back` : `${p} paid you back`);
    const rows = r.rows.map((x) => ({
      user_id: ctx.userId,
      trip_id: trip.id,
      date,
      note: x.payment_method === "offset" ? `Netted out with ${x.payee}` : note(x.payee),
      ...x,
    }));
    const msg = out
      ? `${a ? `Paid ${r.parts.length > 1 ? inr(a) : `${person} ${inr(a)}`}` : `Netted out with ${person}`}${r.parts.length > 1 ? ` · covers ${r.parts.map(([p, v]) => `${p} ${inr(v)}`).join(", ")}` : ""}${r.netted ? ` · ${inr(r.netted)} netted` : ""}${r.rest > 0 ? ` · ${inr(r.rest)} still to pay` : " · all square"}`
      : r.parts.length === 1 && r.parts[0][0] === person
        ? r.rest > 0
          ? `Got ${inr(a)} from ${person}${tx ? ` for ${tx.note || "it"}` : ""} · ${inr(r.rest)} to go`
          : `${person} is settled`
        : `Got ${inr(a)} from ${person} · covers ${r.parts.map(([p, v]) => `${p === person ? "their own " : `${p} `}${inr(v)}`).join(", ")}`;
    setBusy(true);
    const db = createClient();
    await act(
      () =>
        db
          .from("transactions")
          .insert(rows)
          .select("id")
          .then((res) => ({ error: res.error, data: (res.data ?? []).map((x) => x.id) })),
      msg,
      FAIL,
      (ids) =>
        db
          .from("transactions")
          .delete()
          .in("id", ids as string[]),
    );
    setBusy(false);
    onClose();
  };

  // The linked-expense note (§9 single row).
  const left = single ? onTx(dir, person) : 0;
  const linkNote =
    single && a > 0
      ? a + off < left
        ? `Linked to ${tx.note || "this expense"}. ${inr(left - a - off)} still to ${out ? "pay" : "come"} on it.`
        : a + off === left
          ? "Settles that share."
          : `${inr(left)} settles it; the other ${inr(a + off - left)} goes to the oldest open share.`
      : "";

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={
        trip.id
          ? single
            ? `${trip.name} · ${tx.note || "expense"}`
            : `${trip.name} · reimbursements`
          : single
            ? tx.note || "Expense"
            : "Money others owe you"
      }
      title={single ? (out ? `Pay back ${person}` : `From ${person}`) : "Record reimbursement"}
      onSubmit={() => void save()}
      submitLabel={out ? (a > 0 ? `Record ${inr(a)} paid` : "Net it out") : a > 0 ? `Record ${inr(a)}` : "Record"}
      busy={busy}
      hint=""
    >
      {!single && trip.id && (
        <Segmented
          label="Direction"
          value={dir}
          options={[
            ["in", "Paid back to me"],
            ["out", "I paid back"],
          ]}
          onChange={(d) => pick(d)}
        />
      )}
      <div className="flex flex-col gap-1.5">
        <AmountInput
          id="reimb-amt"
          label={out ? "Amount you paid" : "Amount received"}
          value={amt}
          onChange={(v) => {
            setAmt(v);
            setErr("");
          }}
          bad={!!err}
        />
        {(err || (plan?.error && a > 0)) && (
          <span role="alert" className="tabular text-[13px] text-danger">
            {err || plan?.error}
          </span>
        )}
        {!err && linkNote && <span className="tabular text-[13px] text-muted">{linkNote}</span>}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] gap-3">
        <DatePicker
          id="reimb-date"
          label={out ? "Paid on" : "Received on"}
          value={date}
          onChange={(e) => setDate(e.target.value)}
          today={ctx.today}
          min={ctx.earliest}
          max={ctx.today}
          kind="past"
        />
        <div className="flex flex-col gap-2">
          <span className="eyebrow">How</span>
          <Segmented label="How" value={how} options={HOW} onChange={setHow} />
        </div>
      </div>
      {!single && (
        <>
          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 rounded-[14px] border border-line bg-tile-2 px-4 py-3.5">
            <span className="flex flex-col gap-1">
              <span className="eyebrow">{out ? "You owe in total" : "Owed to you in total"}</span>
              <span className="tabular font-serif text-[34px] leading-none">{inr(totalLeft)}</span>
            </span>
            <span className="tabular text-[13px] text-ink-2">
              {totalLeft > 0
                ? `${out ? "to" : "from"} ${owing} ${owing === 1 ? "person" : "people"} · ${inr(totalDone)} ${out ? "paid" : "back"} so far`
                : out
                  ? "You’re all square"
                  : "Nobody owes you right now"}
            </span>
          </div>
          <div className="flex flex-col gap-2">
            <span id="reimb-who" className="eyebrow">
              {out ? "To" : "From"}
            </span>
            <div role="radiogroup" aria-labelledby="reimb-who" className="flex flex-wrap gap-2">
              {list.map((p) => {
                const on = p.name === person;
                const d = (got.get(p.name) ?? 0) + (on && out ? off : 0);
                const rest = (out ? p.oLeft : p.left) - d;
                const st = out
                  ? rest > 0
                    ? [`you owe ${inr(rest)}`, "var(--warn)"]
                    : ["settled", "var(--lime-text)"]
                  : rest > 0
                    ? [`owes ${inr(rest)}`, "var(--muted)"]
                    : p.owed > 0
                      ? ["settled", "var(--lime-text)"]
                      : ["owes nothing", "var(--muted)"];
                return (
                  <button
                    key={p.name}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => {
                      setPerson(p.name);
                      setAmt(fill(dir, p.name, offset));
                      setErr("");
                    }}
                    className="flex min-h-12 cursor-pointer flex-col items-start justify-center rounded-[14px] border px-3.5 py-[5px] text-left text-ink transition-[border-color,background] duration-200 motion-reduce:transition-none"
                    style={{
                      borderColor: on ? "var(--lime)" : "var(--line-2)",
                      background: on ? "var(--lime-soft)" : "transparent",
                    }}
                  >
                    <span className="flex items-baseline gap-1.5 text-sm font-semibold">
                      {p.name}
                      {d > 0 && <span className="tabular text-xs font-bold text-lime-text">−{inr(d)}</span>}
                    </span>
                    <span className="tabular text-xs" style={{ color: st[1] }}>
                      {st[0]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
      {netOn && me && (
        <div className="flex items-start justify-between gap-4">
          <span className="flex flex-col gap-0.5">
            <span id="reimb-net" className="text-sm font-semibold">
              Net out what {person} owes you
            </span>
            <span className="tabular text-[13px] text-pretty text-ink-2">
              {person} owes you {inr(me.left)} for this trip. {inr(Math.min(me.left, base))} of it cancels against what
              you owe, so you only pay the rest.
            </span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={offset}
            aria-labelledby="reimb-net"
            onClick={() => {
              setOffset(!offset);
              setAmt(fill(dir, person, !offset));
            }}
            className="relative h-[26px] w-11 flex-none cursor-pointer rounded-full border-0 transition-[background] duration-[250ms] motion-reduce:transition-none"
            style={{ background: offset ? "var(--lime)" : "var(--line-2)" }}
          >
            <span
              aria-hidden
              className="absolute top-[3px] left-[3px] h-5 w-5 rounded-full bg-bg transition-transform duration-[250ms] ease-[cubic-bezier(.3,1.4,.5,1)] motion-reduce:transition-none"
              style={{ transform: `translateX(${offset ? 18 : 0}px)` }}
            />
          </button>
        </div>
      )}
    </Dialog>
  );
}
