"use client";

// Splitting an expense with people (handoff v7 Trips §10, and the Dashboard's "Others owe me part
// of this"): chips for the people, Add a name, Equally / Custom amounts / By ratio (Money Split),
// a row for you and each person, and a status line. You come last, so you take the rounding.

import { useEffect, useRef, useState } from "react";
import { currencySymbol, inr, showTyped, toMinor } from "@/lib/money.mjs";
import { peopleShares, YOU } from "@/lib/trips.mjs";
import { isSelf } from "@/lib/people.mjs";
import { shareOut } from "@/lib/goalSplit.mjs";
import { check, init, plan, rebalance, type SplitValue } from "@/lib/moneySplit.mjs";
import { cleanAmount, FIELD, toField } from "./popups/parts";
import type { Tx } from "./types";

export const pill = (on: boolean) => ({
  borderColor: on ? "var(--lime)" : "var(--line-2)",
  background: on ? "var(--lime-soft)" : "transparent",
});
export const CHIP =
  "flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold whitespace-nowrap text-ink transition-[border-color,background] duration-200";

/**
 * An "Add a name" field and an Add button (Enter adds too). Yourself is never a person (v8 §5):
 * a name for you shows `self` and isn't added.
 */
export function AddName({
  id,
  onAdd,
  small,
  self,
}: {
  id: string;
  onAdd: (name: string) => void;
  small?: boolean;
  /** Why yourself can't be added here. */
  self: string;
}) {
  const [v, setV] = useState("");
  const [err, setErr] = useState("");
  const add = () => {
    if (isSelf(v)) return setErr(self);
    if (v.trim()) onAdd(v.trim());
    setV("");
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-1.5">
        <input
          id={id}
          value={v}
          maxLength={40}
          aria-invalid={!!err || undefined}
          aria-describedby={err ? `${id}-err` : undefined}
          onChange={(e) => {
            setV(e.target.value);
            setErr("");
          }}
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
      {err && (
        <span id={`${id}-err`} role="alert" className="text-[13px] font-semibold text-pretty text-danger">
          {err}
        </span>
      )}
    </div>
  );
}

/** The split's rows: the people picked, then you. */
const withYou = (picked: string[]) => [...picked, YOU];

export function payerSplitFrom(tx?: Tx) {
  if (!tx?.paid_by) return splitFrom();
  const details = tx.payer_split;
  const rest = Number(tx.amount) - Number(tx.my_share);
  const stored = Object.entries(details?.shares ?? {});
  const storedTotal = stored.reduce((sum, [, amount]) => sum + amount, 0);
  // Rounding off a balance changes my_share. Reopen the actual allocation as custom amounts.
  const changed = details && rest !== storedTotal;
  const scaled =
    changed && storedTotal > 0
      ? shareOut(
          rest,
          stored.map(([, amount]) => amount),
        )
      : [];
  const shares = changed
    ? scaled.length
      ? Object.fromEntries(stored.map(([name], i) => [name, scaled[i]]))
      : { [tx.paid_by]: rest }
    : (details?.shares ?? (rest > 0 ? { [tx.paid_by]: rest } : {}));
  return splitFrom({
    amount: tx.amount,
    shares,
    split_mode: changed ? "custom" : (details?.mode ?? "custom"),
    split_ratios: changed ? null : details?.ratios,
  });
}

export function payerSplitDetails(value: SplitValue, amount: number) {
  const { shares, mine } = peopleShares(value, amount);
  const ratios =
    value.smode === "ratio" ? Object.fromEntries(value.dests.map((k) => [k, Number(value.ratios[k] ?? 1)])) : null;
  const sum = Object.values(plan(value, amount)).reduce((a, b) => a + b, 0);
  const problem =
    value.smode === "custom" && sum !== amount
      ? "Shares must add up to the full bill."
      : ratios && Object.values(ratios).some((n) => !Number.isFinite(n) || n <= 0)
        ? "Enter a positive ratio for everyone."
        : mine <= 0
          ? "Your share must be above zero."
          : value.dests.length > 1
            ? check(value, amount)
            : "";
  return {
    mine,
    problem,
    details: {
      mode: value.smode,
      shares,
      ratios,
    },
  };
}

export function WhoPaid({ other, onChange }: { other: boolean; onChange: (other: boolean) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="eyebrow">Who paid</span>
      <div
        role="radiogroup"
        aria-label="Who paid"
        className="flex min-h-10 gap-1 rounded-xl border border-line-2 bg-tile-2 p-1"
      >
        {[false, true].map((option) => (
          <button
            key={String(option)}
            type="button"
            role="radio"
            aria-checked={other === option}
            onClick={() => onChange(option)}
            className="flex-1 cursor-pointer rounded-lg px-2 text-sm font-semibold"
            style={other === option ? { background: "var(--ink)", color: "var(--bg)" } : undefined}
          >
            {option ? "Someone else paid" : "I paid"}
          </button>
        ))}
      </div>
    </div>
  );
}

export function PaidBySplit({
  id,
  amount,
  payer,
  people,
  value,
  onChange,
  selectAll,
}: {
  id: string;
  amount: number;
  payer: string;
  people: string[];
  value: SplitValue;
  onChange: (patch: { payer?: string; people?: string[]; value?: SplitValue }) => void;
  selectAll?: boolean;
}) {
  const choose = (input: string) => {
    const name = people.find((p) => p.toLowerCase() === input.toLowerCase()) ?? input;
    let next = value;
    if (!value.dests.includes(name)) {
      next = { ...value, dests: withYou([...value.dests.filter((p) => p !== YOU), name]) };
      if (next.smode === "custom") next = rebalance(next, amount);
    }
    onChange({ payer: name, people: [...new Set([...people, name])], value: next });
  };
  const { mine } = payerSplitDetails(value, amount);
  return (
    <div className="flex flex-col gap-3 rounded-[14px] border border-line-2 p-4">
      <div role="group" aria-label="Who paid for it?" className="flex flex-col gap-2">
        <span className="text-sm font-semibold">Who paid for it?</span>
        <div className="flex flex-wrap gap-1.5">
          {people.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={payer === p}
              onClick={() => choose(p)}
              className={CHIP}
              style={pill(payer === p)}
            >
              {p}
            </button>
          ))}
        </div>
        <AddName id={`${id}-payer`} small self="Choose I paid if you paid the bill." onAdd={choose} />
      </div>
      {payer && (
        <>
          <PeopleSplit
            id={id}
            amount={amount}
            people={people}
            value={value}
            onChange={onChange}
            payer={payer}
            selectAll={selectAll}
          />
          <p className="m-0 text-sm text-ink-2">
            You owe {payer} {inr(mine)}. Only your share counts as spending.
          </p>
        </>
      )}
    </div>
  );
}

/** A saved expense's split, ready to edit (custom amounts are prefilled as saved). */
export function splitFrom(tx?: {
  amount: number | string;
  shares?: Record<string, number> | null;
  split_mode?: string | null;
  split_ratios?: Record<string, number> | null;
}): SplitValue {
  const shares = tx?.shares ?? {};
  const picked = Object.keys(shares);
  const mine = tx ? Number(tx.amount) - Object.values(shares).reduce((a, b) => a + Number(b), 0) : 0;
  return init("split", withYou(picked), {
    smode: (tx?.split_mode ?? "equal") as SplitValue["smode"],
    vals:
      tx?.split_mode === "custom"
        ? { ...Object.fromEntries(picked.map((p) => [p, toField(Number(shares[p]))])), [YOU]: toField(mine) }
        : {},
    ratios: Object.fromEntries(Object.entries(tx?.split_ratios ?? {}).map(([k, x]) => [k, String(x)])),
  });
}

/**
 * Where the split stands: the shares, the status line, and why it can't be saved ("" when it can).
 * `backOf(person)`: what that person already paid back; their share can't go below it.
 */
export function splitState(v: SplitValue, amount: number, backOf: (p: string) => number = () => 0) {
  const picked = v.dests.filter((d) => d !== YOU);
  const P = plan(v, amount);
  const sum = Object.values(P).reduce((a, b) => a + b, 0);
  const sp = peopleShares(v, amount);
  const offBy = v.smode === "custom" && Math.abs(sum - amount) > toMinor(1);
  const under = picked.find((p) => (sp.shares[p] ?? 0) < backOf(p));
  const status = !picked.length
    ? "Pick who you paid for."
    : offBy
      ? `Shares add up to ${inr(sum)} of ${inr(amount)} · ${sum < amount ? `${inr(amount - sum)} unassigned` : `${inr(sum - amount)} too much`}`
      : sp.mine < 0
        ? `Their shares add up to more than ${inr(amount)}.`
        : under
          ? `${under} already paid back ${inr(backOf(under))}, so their share can’t be less.`
          : `Your share ${inr(sp.mine)} · ${picked.map((p) => `${p} ${inr(sp.shares[p] ?? 0)}`).join(" · ")}`;
  const bad = !!picked.length && (offBy || sp.mine < 0 || !!under);
  const problem = !picked.length
    ? "Pick who owes you part of it."
    : check(v, amount) || (sp.mine < 0 || under ? status : "");
  return { picked, sp, status, bad, problem };
}

export default function PeopleSplit({
  id,
  amount,
  people,
  value: v,
  onChange,
  backOf,
  sub,
  self = "You’re already included. Your share is the You row.",
  payer,
  selectAll = false,
}: {
  id: string;
  /** Why yourself can't be added (you're the You row). */
  self?: string;
  /** A line under each row's name (e.g. "Owes you"); custom amounts show their own. */
  sub?: (row: string) => string;
  /** The total, in minor units of the base currency. */
  amount: number;
  /** Everyone offered as a chip. */
  people: string[];
  value: SplitValue;
  onChange: (next: { people?: string[]; value?: SplitValue }) => void;
  backOf?: (p: string) => number;
  payer?: string;
  selectAll?: boolean;
}) {
  const { picked, sp, status, bad } = splitState(v, amount, backOf);
  const custom = v.smode === "custom";
  const allSelected = people.every((person) => picked.includes(person));
  const put = (nv: SplitValue) => onChange({ value: custom ? rebalance(nv, amount) : nv });
  // A new total re-spreads the custom rows that weren't set by hand.
  const prev = useRef(amount);
  useEffect(() => {
    if (prev.current !== amount && custom) onChange({ value: rebalance(v, amount) });
    prev.current = amount;
  }, [amount]);
  return (
    <div className="flex flex-col gap-3 pt-3.5">
      {payer && (
        <span id={`${id}-participants`} className="text-sm font-semibold">
          Who did {payer} pay for apart from you?
        </span>
      )}
      <div
        role={payer ? "group" : undefined}
        aria-labelledby={payer ? `${id}-participants` : undefined}
        className="flex flex-wrap gap-1.5"
      >
        {selectAll && people.length > 0 && (
          <button
            type="button"
            aria-label="Select all participants"
            aria-disabled={allSelected}
            onClick={() => {
              if (!allSelected) put({ ...v, dests: withYou(people) });
            }}
            className={CHIP}
            style={pill(allSelected)}
          >
            All
          </button>
        )}
        {people.map((p) => {
          const on = picked.includes(p);
          return (
            <button
              key={p}
              type="button"
              aria-pressed={on}
              onClick={() =>
                put({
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
        id={`${id}-ppl`}
        small
        self={self}
        onAdd={(n) => {
          const known = people.find((p) => p.toLowerCase() === n.toLowerCase()) ?? n;
          const nv = { ...v, dests: withYou([...new Set([...picked, known])]) };
          onChange({
            people: people.includes(known) ? people : [...people, known],
            value: custom ? rebalance(nv, amount) : nv,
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
                onChange({
                  value: k === "custom" ? rebalance({ ...v, smode: k, locked: [] }, amount) : { ...v, smode: k },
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
      {(picked.length > 0 || payer) && (
        <div className="flex flex-col border-t border-line">
          {[YOU, ...picked].map((k, i) => {
            const rid = `${id}-r${i}`;
            return (
              <div key={k} className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-line py-2.5">
                <span className="flex min-w-0 flex-[1_1_120px] flex-col">
                  <label htmlFor={custom || v.smode === "ratio" ? rid : undefined} className="text-sm font-semibold">
                    {k}
                  </label>
                  {custom ? (
                    <span className="text-xs text-muted">
                      {(v.locked ?? []).includes(k) ? "Set by you" : "Adjusts automatically"}
                    </span>
                  ) : (
                    sub && <span className="text-xs text-muted">{sub(k)}</span>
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
                        onChange({
                          value: { ...v, ratios: { ...v.ratios, [k]: e.target.value.replace(/[^0-9.]/g, "") } },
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
                      onChange={(e) => onChange({ value: rebalance(v, amount, k, cleanAmount(e.target.value)) })}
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
        {payer && !picked.length ? `Your share ${inr(sp.mine)}` : status}
      </span>
    </div>
  );
}
