"use client";

// Record reimbursement (handoff v7 §9): both ways, one amount split across people
// (lib/trips.mjs reimburse), netting with offset records. From an expense row it's linked to that
// expense, without the direction switch; From lists everyone with a share on it (To: only who paid).
// Paid back to you, an amount past their share still covers others who owe you. Forgive the rest: a rounded or smaller
// payment settles them, their share dropping to what they paid (lib/trips.mjs forgiveShares). With trip EVERYDAY
// (lib/trips.mjs) it's the Ledger's: money others owe you on everyday expenses, paid back to you only.

import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { currencySymbol, formatTrimmed, inr, showTyped } from "@/lib/money.mjs";
import { shortDate } from "@/lib/cycle.mjs";
import { peopleItems } from "@/lib/people.mjs";
import { backByTx, forgiveMine, forgiveShares, outByTx, reimburse, tripPeople } from "@/lib/trips.mjs";
import Dialog from "../ui/Dialog";
import DatePicker from "../ui/DatePicker";
import type { Act } from "./Investments";
import { AmountField, CASH_WHOLE, cleanAmount, notWhole, paise, Preview, toField } from "./popups/parts";
import type { PopupContext } from "./popups/context";
import type { Trip, Tx } from "./types";
import CountUp from "@/components/ui/CountUp";

const FAIL = "Couldn’t save. Check your connection and try again.";
/** Decision G: no Bank; Other moves the bank like UPI. */
const HOW = [
  ["upi", "UPI"],
  ["cash", "Cash"],
  ["other", "Other"],
] as const;
type How = (typeof HOW)[number][0];
type Dir = "in" | "out";
/** Paid back past what they owe: it covers others who owe you, you owe it back, or it's yours. */
type Extra = "others" | "owe" | "keep";

/** What opens the dialog: the header button (no person), or an expense row (person + expense). */
export type ReimburseOpen = { trip: Trip; dir?: Dir; person?: string; tx?: Tx };

export function Segmented<T extends string>({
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
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [offset, setOffset] = useState(true);
  const [forgive, setForgive] = useState(false);
  const [extra, setExtra] = useState<Extra>("others");
  // Who the extra covers, typed by you; null: spread over the others automatically.
  const [cover, setCover] = useState<Record<string, string> | null>(null);
  const [date, setDate] = useState(ctx.today);
  const [how, setHow] = useState<How>("upi");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState<ReimburseOpen | null>(null);

  const trip = state?.trip;
  const tx = state?.tx;
  const ledgerOpen = !!state && !trip?.id;
  const openItems = useMemo(
    () => (ledgerOpen ? peopleItems(entries.filter((entry) => !entry.trip_id)).filter((item) => item.left > 0) : []),
    [entries, ledgerOpen],
  );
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
    setSelectedIds([]);
    setAmt(x ? fill(d, x.name, true) : "");
    setOffset(true);
    setForgive(false);
    setExtra("others");
    setCover(null);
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
  const selected = openItems.filter((item) => selectedIds.includes(item.id) && item.name === person);
  const selectedTotal = selected.reduce((sum, item) => sum + item.left, 0);
  const base = out ? (single ? onTx("out", person) : (me?.oLeft ?? 0)) : 0;
  const netOn = out && !!me && me.left > 0 && base > 0;
  const off = netOn && offset ? Math.min(me.left, base) : 0;
  // Paid past all that's owed between you and them (either way).
  const over = !me || selectedIds.length ? 0 : out ? Math.max(0, a + off - me.oLeft) : Math.max(0, a - me.left);
  // Who else the extra can cover: others who owe you (in), or others you owe (out, header only).
  const othersOwe = ps.filter((p) => p.name !== person && (out ? !single && p.oLeft > 0 : p.left > 0));
  const modes: Extra[] = [
    ...(othersOwe.length ? (["others"] as const) : []),
    "owe",
    ...(out ? [] : (["keep"] as const)),
  ];
  const mode: Extra = modes.includes(extra) ? extra : modes[0];
  const coverPaise =
    over > 0 && mode === "others" && cover
      ? Object.fromEntries(Object.entries(cover).map(([k, v]) => [k, paise(v)]))
      : undefined;
  const opts = {
    dir,
    person,
    amount: a,
    how,
    auto: !single || !out,
    repays: tx?.id ?? null,
    offset: out && offset,
    extra: mode,
    cover: coverPaise,
  };
  const planPayment = (): ReturnType<typeof reimburse> => {
    if (!selectedIds.length) return reimburse(trip, entries, opts);
    if (selected.length !== selectedIds.length) return { error: "An expense has changed. Pick the expenses again." };
    if (a <= 0) return { error: "Enter an amount above zero." };
    if (a > selectedTotal) return { error: `Only ${formatTrimmed(selectedTotal)} is owed on the selected expenses.` };
    let remaining = a;
    const rows = selected.flatMap((item) => {
      const amount = Math.min(item.left, remaining);
      remaining -= amount;
      return amount > 0
        ? [{ type: "repayment" as const, payee: person, amount, payment_method: how, repays: item.tx.id }]
        : [];
    });
    return { rows, parts: [[person, a]], netted: 0, rest: (me?.left ?? 0) - a, over: 0 };
  };
  const plan = person && (a > 0 || off > 0) ? planPayment() : null;
  const got = new Map<string, number>(plan && plan.error === undefined ? plan.parts : []);
  const list = out ? ps.filter((p) => p.owe > 0) : trip.id ? ps : ps.filter((p) => p.owed > 0);
  const totalLeft = ps.reduce((s, p) => s + (out ? p.oLeft : p.left), 0);
  const totalDone = ps.reduce((s, p) => s + (out ? Math.min(p.paid, p.owe) : Math.min(p.back, p.owed)), 0);
  const owing = ps.filter((p) => (out ? p.oLeft : p.left) > 0).length;
  // Something still open after this payment can be let go: what they owe you (in), or what you
  // owe them, when they take a rounded amount (out).
  const rowsOf = (rs: Array<Record<string, unknown>>) =>
    rs.map((x) => ({ ...x, date }) as Parameters<typeof forgiveShares>[2][number]);
  const fzOpts = { txId: tx?.id ?? null, from: ctx.earliest };
  const fz =
    plan && plan.error === undefined && a > 0
      ? out
        ? forgiveMine(trip, entries, rowsOf(plan.rows), person, fzOpts)
        : forgiveShares(trip, entries, rowsOf(plan.rows), person, {
            ...fzOpts,
            txIds: selected.length ? selected.map((item) => item.tx.id) : undefined,
          })
      : null;
  const canForgive = !!fz && fz.amount > 0;

  const save = async () => {
    if (!person) return setErr(out ? "Pick who you paid." : "Pick who paid you back.");
    if (a > 0 && how === "cash" && notWhole(a)) return setErr(CASH_WHOLE);
    const r = planPayment();
    if (r.error !== undefined) return setErr(r.error);
    const note = (p: string) => (out ? `Paid ${p} back` : `${p} paid you back`);
    const reimbursementId = crypto.randomUUID();
    const rows = r.rows.map((x) => ({
      reimbursement_id: reimbursementId,
      user_id: ctx.userId,
      trip_id: trip.id,
      date,
      note:
        x.payment_method === "offset"
          ? `Netted out with ${x.payee}`
          : x.extra
            ? x.type === "settlement"
              ? `Paid ${x.payee} extra, they owe it back`
              : `${x.payee} paid you ${x.extra === "owe" ? "extra, to pay back" : "extra, kept"}`
            : note(x.payee),
      ...x,
    }));
    const fzNow = forgive && canForgive ? fz : null;
    const msg = out
      ? `${a ? `Paid ${r.parts.length > 1 ? formatTrimmed(a) : `${person} ${formatTrimmed(a)}`}` : `Netted out with ${person}`}${r.parts.length > 1 ? ` · covers ${r.parts.map(([p, v]) => `${p} ${formatTrimmed(v)}`).join(", ")}` : ""}${r.netted ? ` · ${formatTrimmed(r.netted)} netted` : ""}${r.rest - (fzNow?.amount ?? 0) > 0 ? ` · ${formatTrimmed(r.rest - (fzNow?.amount ?? 0))} still to pay` : " · all square"}${fzNow ? ` · ${formatTrimmed(fzNow.amount)} rounded off` : ""}${r.over > 0 && mode === "owe" ? ` · ${person} owes you ${formatTrimmed(r.over)} back` : ""}`
      : r.parts.length === 1 && r.parts[0][0] === person
        ? r.rest > 0
          ? `Got ${formatTrimmed(a)} from ${person}${tx && !selected.length ? ` for ${tx.note || "it"}` : ""} · ${formatTrimmed(r.rest)} to go`
          : `${person} is settled`
        : `Got ${formatTrimmed(a)} from ${person} · covers ${r.parts.map(([p, v]) => `${p === person ? "their own " : `${p} `}${formatTrimmed(v)}`).join(", ")}`;
    const kept = !out && r.over > 0 && mode !== "others";
    const msgAll =
      fzNow && !out
        ? r.parts.length === 1 && r.parts[0][0] === person
          ? selected.length && r.rest > fzNow.amount
            ? `Got ${formatTrimmed(a)} from ${person} · ${formatTrimmed(fzNow.amount)} forgiven`
            : `${person} is settled · ${formatTrimmed(fzNow.amount)} forgiven`
          : `${msg} · ${formatTrimmed(fzNow.amount)} forgiven`
        : kept
          ? `${r.parts.length ? `${person} is settled` : `Got ${formatTrimmed(a)} from ${person}`} · ${mode === "owe" ? `you owe them ${formatTrimmed(r.over)} back` : `${formatTrimmed(r.over)} extra kept`}`
          : msg;
    setBusy(true);
    const db = createClient();
    const saved = await act(
      async () => {
        if (fzNow) {
          const changes = fzNow.changes.map((change) => ({
            ...change,
            expected_updated_at: entries.find((entry) => entry.id === change.id)?.updated_at,
          }));
          return db.rpc("save_rounded_reimbursement", { p_rows: rows, p_shares: changes });
        }
        const res = await db.from("transactions").insert(rows).select("id");
        return { error: res.error, data: { ids: (res.data ?? []).map((entry) => entry.id as string) } };
      },
      msgAll,
      FAIL,
      async (d) => {
        const { ids, old } = d as { ids: string[]; old?: unknown };
        if (old) return db.rpc("save_rounded_reimbursement", { p_rows: [], p_shares: old, p_remove: ids });
        return db.from("transactions").delete().in("id", ids);
      },
    );
    setBusy(false);
    if (saved) onClose();
  };

  // Under the amount, linked to an expense (Dashboard handoff: "For Dinner. Anything more goes to…").
  const linkNote =
    single && !selectedIds.length
      ? out
        ? `For ${tx.note || "this expense"}. Anything more goes to what you owe ${person} on other expenses.`
        : `For ${tx.note || "this expense"}. Anything more goes to ${person}’s other shares, then to others who owe you.`
      : "";
  const safe = ctx.model.safe;
  const days = ctx.period.daysRemaining;

  /** A switch row (Forgive, Net out). */
  const toggle = (id: string, title: string, sub: string, on: boolean, flip: () => void) => (
    <div className="flex items-start justify-between gap-4">
      <span className="flex flex-col gap-0.5">
        <span id={id} className="text-sm font-semibold">
          {title}
        </span>
        <span className="tabular text-[13px] text-pretty text-ink-2">{sub}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby={id}
        onClick={flip}
        className="relative h-[26px] w-11 flex-none cursor-pointer rounded-full border-0 transition-[background] duration-[250ms] motion-reduce:transition-none"
        style={{ background: on ? "var(--lime)" : "var(--line-2)" }}
      >
        <span
          aria-hidden
          className="absolute top-[3px] left-[3px] h-5 w-5 rounded-full bg-bg transition-transform duration-[250ms] ease-[cubic-bezier(.3,1.4,.5,1)] motion-reduce:transition-none"
          style={{ transform: `translateX(${on ? 18 : 0}px)` }}
        />
      </button>
    </div>
  );

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={
        single
          ? `${out ? "You paid back" : "Paid back"} · ${tx.note || "expense"}`
          : trip.id
            ? `${trip.name} · reimbursements`
            : out
              ? "Money you owe"
              : "Money people owe you"
      }
      title={single ? (out ? `Pay back ${person}` : `From ${person}`) : "Record reimbursement"}
      onSubmit={() => void save()}
      submitLabel={
        out
          ? a > 0
            ? `Record ${formatTrimmed(a)} paid`
            : "Net it out"
          : a > 0
            ? `Record ${formatTrimmed(a)}`
            : "Record"
      }
      busy={busy}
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
      <AmountField
        id="reimb-amt"
        label={out ? "Amount you paid" : "Amount received"}
        value={amt}
        onChange={(v) => {
          setAmt(v);
          setForgive(false);
          setCover(null);
          setErr("");
        }}
      >
        {(err || (plan?.error && a > 0)) && (
          <span role="alert" className="tabular -mt-1.5 text-[13px] font-semibold text-danger">
            {err || plan?.error}
          </span>
        )}
        {linkNote && <span className="-mt-1.5 text-[13px] text-pretty text-muted">{linkNote}</span>}
      </AmountField>
      {canForgive &&
        toggle(
          "reimb-forgive",
          out
            ? `${person} let the other ${formatTrimmed(fz!.amount)} go`
            : `Forgive the other ${formatTrimmed(fz!.amount)}`,
          out
            ? forgive
              ? `You’re settled with ${person}. Your share drops to what you paid.`
              : `Off: you still owe ${person} ${formatTrimmed(fz!.amount)}.`
            : forgive
              ? `${person} is settled. Their share drops to what they paid; the ${formatTrimmed(fz!.amount)} counts as yours.`
              : `Off: ${person} still owes ${formatTrimmed(fz!.amount)}.`,
          forgive,
          () => setForgive(!forgive),
        )}
      {over > 0 && (
        <div className="flex flex-col gap-2.5">
          <span className="eyebrow">The extra {formatTrimmed(over)}</span>
          {modes.length > 1 && (
            <Segmented
              label={`The extra ${formatTrimmed(over)}`}
              value={mode}
              options={modes.map(
                (m) =>
                  [
                    m,
                    m === "others"
                      ? "Covers others"
                      : m === "keep"
                        ? "Keep it"
                        : out
                          ? "They owe it back"
                          : "I owe it back",
                  ] as const,
              )}
              onChange={(v) => {
                setExtra(v);
                setErr("");
              }}
            />
          )}
          {mode === "others" && (
            <div className="flex flex-col border-t border-line">
              {othersOwe.map((p, i) => {
                const rid = `reimb-cover-${i}`;
                const auto = got.get(p.name) ?? 0;
                return (
                  <div key={p.name} className="flex items-center gap-2.5 border-b border-line py-2">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <label htmlFor={rid} className="text-sm font-semibold">
                        {p.name}
                      </label>
                      <span className="tabular text-xs text-muted">
                        {out ? `you owe ${formatTrimmed(p.oLeft)}` : `owes ${formatTrimmed(p.left)}`}
                      </span>
                    </span>
                    <span className="flex h-10 w-[130px] items-center gap-1 rounded-[10px] border border-line-2 bg-bg px-2.5 focus-within:border-lime">
                      <span className="text-muted">{currencySymbol()}</span>
                      <input
                        id={rid}
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="0"
                        value={showTyped(cover ? (cover[p.name] ?? "") : auto ? toField(auto) : "")}
                        onChange={(e) => {
                          const now =
                            cover ?? Object.fromEntries(othersOwe.map((q) => [q.name, toField(got.get(q.name) ?? 0)]));
                          setCover({ ...now, [p.name]: cleanAmount(e.target.value) });
                          setErr("");
                        }}
                        className="tabular w-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[15px] font-semibold text-ink outline-none"
                      />
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          <span className="text-[13px] text-pretty text-muted">
            {out
              ? mode === "others"
                ? `${person} passes it on: what you owe them drops by what it covers.`
                : `${person} will owe you ${formatTrimmed(over)}. Record it when they pay you back.`
              : mode === "others"
                ? `Their shares drop by what it covers. Who owes ${person} for it isn’t tracked here.`
                : mode === "owe"
                  ? `You’ll owe ${person} ${formatTrimmed(over)}. Pay it back with ${trip.id ? "I paid back" : "Pay back"}, or net it out against what they owe you next.`
                  : `${formatTrimmed(over)} is yours: the balance goes up, safe to spend doesn’t change, and nobody owes anything for it.`}
          </span>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-[14px] border border-line bg-tile-2 px-4 py-3.5">
        <span className="flex flex-col gap-1">
          <span className="eyebrow">{out ? "You owe in total" : "Owed to you in total"}</span>
          <span className="tabular font-serif text-[34px] leading-none">
            <CountUp text={formatTrimmed(totalLeft)} />
          </span>
        </span>
        <span className="tabular text-right text-[13px] text-ink-2">
          {totalLeft > 0
            ? `${out ? "to" : "from"} ${owing} ${owing === 1 ? "person" : "people"}${totalDone ? ` · ${formatTrimmed(totalDone)} ${out ? "paid" : "back"} so far` : ""}`
            : out
              ? "You’re all square"
              : "Nobody owes you right now"}
        </span>
      </div>
      <div className="flex flex-col gap-2.5">
        <span id="reimb-who" className="eyebrow">
          {out ? "To" : "From"}
        </span>
        <div role="radiogroup" aria-labelledby="reimb-who" className="flex flex-wrap gap-1.5">
          {(single ? list.filter((p) => (out ? p.name === person : Number(tx.shares?.[p.name] ?? 0) > 0)) : list).map(
            (p) => {
              const on = p.name === person;
              const d = (got.get(p.name) ?? 0) + (on && out ? off : 0);
              const rest = (out ? p.oLeft : p.left) - d;
              const st = out
                ? rest > 0
                  ? [`you owe ${formatTrimmed(rest)}`, "var(--warn)"]
                  : ["settled", "var(--lime-text)"]
                : rest > 0
                  ? [`owes ${formatTrimmed(rest)}`, "var(--muted)"]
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
                    if (single && out) return;
                    setPerson(p.name);
                    setSelectedIds([]);
                    setForgive(false);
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
                    {d > 0 && <span className="tabular text-xs font-bold text-lime-text">−{formatTrimmed(d)}</span>}
                  </span>
                  <span className="tabular text-xs" style={{ color: st[1] }}>
                    {st[0]}
                  </span>
                </button>
              );
            },
          )}
        </div>
      </div>
      {(["owed", "owe"] as const).map((kind) => {
        const items = openItems.filter((item) => item.name === person && item.kind === kind);
        if (!items.length) return null;
        const heading = kind === "owed" ? `${person} owes you` : `You owe ${person}`;
        return (
          <section key={kind} aria-label={heading} className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="eyebrow m-0">{heading}</h3>
              {!out && kind === "owed" && (
                <span aria-live="polite" className="tabular text-xs text-muted">
                  {selected.length ? `${formatTrimmed(selectedTotal)} selected` : ""}
                </span>
              )}
            </div>
            <ul className="m-0 list-none divide-y divide-line rounded-[14px] border border-line p-0">
              {items.map((item) => {
                const checked = selectedIds.includes(item.id);
                const content = (
                  <>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-sm font-semibold wrap-break-word">{item.note || "Shared expense"}</span>
                      <span className="text-xs text-muted">
                        {shortDate(item.date)}
                        {item.tx.id === tx?.id ? " · This expense" : ""}
                      </span>
                    </span>
                    <span className="tabular shrink-0 text-sm">{formatTrimmed(item.left)}</span>
                  </>
                );
                return (
                  <li key={item.id}>
                    {!out && kind === "owed" && item.tx.type === "expense" ? (
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        className="flex w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-3 py-2.5 text-left text-ink hover:bg-tile-2"
                        onClick={() => {
                          const next = checked ? selectedIds.filter((id) => id !== item.id) : [...selectedIds, item.id];
                          const total = openItems.reduce((sum, row) => sum + (next.includes(row.id) ? row.left : 0), 0);
                          setSelectedIds(next);
                          setAmt(total ? toField(total) : "");
                          setForgive(false);
                          setCover(null);
                          setErr("");
                        }}
                      >
                        <span
                          aria-hidden
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${checked ? "border-lime bg-lime" : "border-line-2"}`}
                        >
                          {checked && <Check size={14} className="text-lime-ink" />}
                        </span>
                        {content}
                      </button>
                    ) : (
                      <div className="flex items-center gap-3 px-3 py-2.5">{content}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] gap-3">
        <DatePicker
          id="reimb-date"
          label={out ? "Paid on" : "Received on"}
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            setForgive(false);
          }}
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
      {netOn &&
        me &&
        toggle(
          "reimb-net",
          `Net out what ${person} owes you`,
          `${person} owes you ${formatTrimmed(me.left)}${trip.id ? " for this trip" : ""}. ${formatTrimmed(Math.min(me.left, base))} of it cancels against what you owe, so you only pay the rest.`,
          offset,
          () => {
            setOffset(!offset);
            setForgive(false);
            setAmt(fill(dir, person, !offset));
          },
        )}
      <p className="m-0 text-[13px] text-pretty text-muted">
        {out
          ? "Paying back moves money out of your account (or cash). It isn’t spending: your share counted when the expense was logged."
          : "Money paid back goes into your account balance (or cash). It isn’t income, and safe to spend doesn’t change: only your share ever counted."}
      </p>
      <Preview
        label="Safe to spend now"
        value={inr(safe)}
        danger={safe < 0}
        line={`${inr(Math.max(0, safe) / days)} a day for ${days} ${days === 1 ? "day" : "days"}`}
      />
    </Dialog>
  );
}
