"use client";

// Money Split (handoff v6 §10, Money Split.dc.html): one "where should this money go" choice.
// Choice cards (each place, "Another goal", "Split it"), the Split it panel (Equally, Custom
// amounts, By ratio), impact rows and a note. The maths is lib/moneySplit.mjs; the dialog using it
// blocks saving on check() and saves exact().

import { useExampleMoney } from "@/components/site/ExampleMoney";
import { useEffect, useId, useRef } from "react";
import { plan, rebalance, type SplitValue } from "@/lib/moneySplit.mjs";
import { currencySymbol as symbolFor, formatTrimmed } from "@/lib/money.mjs";
import { cleanAmount, FIELD } from "./dashboard/popups/parts";

export type SplitPlace = {
  key: string;
  /** Card title ("Back to savings"). */
  card: string;
  /** Card sub-line. */
  sub: string;
  /** Name in the split rows, chips and impact ("Savings"). */
  label: string;
};
export type SplitGoal = { id: string; name: string; saved?: number };

const EYEBROW = "text-xs font-semibold tracking-[.09em] text-muted uppercase";
const pick = (on: boolean) => ({
  borderColor: on ? "var(--lime)" : "var(--line-2)",
  background: on ? "var(--lime-soft)" : "transparent",
});
const BOX =
  "flex h-10 items-center gap-1 rounded-[10px] border border-line-2 bg-bg px-2.5 focus-within:border-lime focus-within:shadow-[0_0_0_3px_var(--lime-soft)]";
const BOX_INPUT =
  "tabular w-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[15px] font-semibold text-ink outline-none focus-visible:outline-none";

export default function MoneySplit({
  total,
  places,
  goals = [],
  value,
  onChange,
  heading = "Where should it go?",
  goalCard = "Another goal",
  extra = [],
  note,
}: {
  /** Minor units. */
  total: number;
  places: SplitPlace[];
  goals?: SplitGoal[];
  value: SplitValue;
  onChange: (v: SplitValue) => void;
  heading?: string;
  goalCard?: string;
  /** More impact rows: label, amount text, colour. */
  extra?: Array<{ k: string; v: string; c: string }>;
  note?: string;
}) {
  const money = useExampleMoney();
  const id = useId();
  const L = Math.round(total || 0);
  const v = value;
  const inr = v.currency ? (amount: number) => formatTrimmed(amount, v.currency) : money.inr;
  const ds = v.dests ?? [];
  const custom = v.smode === "custom";
  const P = plan(v, L);
  const sum = Object.values(P).reduce((a, b) => a + b, 0);
  const label = (k: string) =>
    places.find((x) => x.key === k)?.label ?? goals.find((g) => `g:${g.id}` === k)?.name ?? "a goal";

  const cards: Array<[string, string, string]> = [
    ...places.map((x) => [x.key, x.card, x.sub] as [string, string, string]),
    ...(goals.length ? [["goal", goalCard, "Moves it to a goal you pick"] as [string, string, string]] : []),
    ["split", "Split it", "Share it between them"],
  ];
  const offBy = custom && ds.length >= 2 && Math.abs(sum - L) > money.toMinor(1, v.currency);
  const bad = v.mode === "split" && (ds.length < 2 || offBy);
  const status = !ds.length
    ? "Pick where it goes."
    : ds.length < 2
      ? "Pick one more, or choose a single option above."
      : offBy
        ? `Adds up to ${inr(sum)} of ${inr(L)} · ${sum < L ? `${inr(L - sum)} unassigned` : `${inr(sum - L)} too much`}`
        : ds.map((k) => `${label(k)} ${inr(P[k] ?? 0)}`).join(" · ");
  const impact = [
    ...(L > 0
      ? Object.keys(P)
          .filter((k) => P[k] > 0)
          .map((k) => ({ k: label(k), v: `+${inr(P[k])}`, c: "var(--lime-text)" }))
      : []),
    ...extra,
  ];

  return (
    <div className="flex flex-col gap-3">
      {heading && (
        <span id={`${id}-h`} className={EYEBROW}>
          {heading}
        </span>
      )}
      <div
        role="radiogroup"
        aria-labelledby={heading ? `${id}-h` : undefined}
        aria-label={heading ? undefined : "Where it goes"}
        className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-2"
      >
        {cards.map(([k, card, sub]) => {
          const on = v.mode === k;
          return (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() =>
                onChange(
                  k === "split" && custom
                    ? rebalance({ ...v, mode: k, locked: [] }, L)
                    : { ...v, mode: k, goal: v.goal || goals[0]?.id || "" },
                )
              }
              className="flex cursor-pointer flex-col gap-0.5 rounded-xl border px-3.5 py-3 text-left text-ink transition-[border-color,background] duration-200"
              style={{ ...pick(on), borderColor: on ? "var(--lime)" : "var(--line)" }}
            >
              <span className="text-sm font-semibold">{card}</span>
              <span className="text-xs text-pretty text-muted">{sub}</span>
            </button>
          );
        })}
      </div>

      {v.mode === "goal" && (
        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-goal`} className={EYEBROW}>
            Goal
          </label>
          <select
            id={`${id}-goal`}
            value={v.goal}
            onChange={(e) => onChange({ ...v, goal: e.target.value })}
            className={`${FIELD} cursor-pointer px-3`}
          >
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
                {g.saved != null ? ` · ${inr(g.saved)} saved` : ""}
              </option>
            ))}
          </select>
        </div>
      )}

      {v.mode === "split" && (
        <SplitAllocation
          total={L}
          options={[
            ...places.map(({ key, label }) => ({ key, label })),
            ...goals.map(({ id, name }) => ({ key: `g:${id}`, label: name })),
          ]}
          value={v}
          onChange={onChange}
          status={status}
          invalid={bad}
          formatAmount={inr}
        />
      )}

      {impact.length > 0 && (
        <div className="flex flex-col border-t border-line">
          {impact.map((r) => (
            <div key={r.k} className="flex justify-between gap-3 border-b border-line py-2.5 text-sm">
              <span className="text-ink-2">{r.k}</span>
              <span className="tabular font-semibold whitespace-nowrap" style={{ color: r.c }}>
                {r.v}
              </span>
            </div>
          ))}
        </div>
      )}
      {note && <span className="text-[13px] text-pretty text-muted">{note}</span>}
    </div>
  );
}

export function toggleSplitDestination(value: SplitValue, total: number, key: string) {
  const next = {
    ...value,
    dests: value.dests.includes(key) ? value.dests.filter((id) => id !== key) : [...value.dests, key],
    locked: (value.locked ?? []).filter((id) => id !== key),
  };
  return value.smode === "custom" ? rebalance(next, total) : next;
}

/** Shared selection and amount controls for an allocation across several destinations. */
export function SplitAllocation({
  total: L,
  options,
  value: v,
  onChange,
  status,
  invalid: bad,
  heading = "Pick where it goes",
  showChoices = true,
  selectAll = false,
  formatAmount: formatOverride,
  allocation,
}: {
  total: number;
  options: { key: string; label: string }[];
  value: SplitValue;
  onChange: (value: SplitValue) => void;
  status: string;
  invalid?: boolean;
  heading?: string;
  showChoices?: boolean;
  selectAll?: boolean;
  formatAmount?: (amount: number) => string;
  allocation?: Record<string, number>;
}) {
  const { currencySymbol, showTyped, inr } = useExampleMoney();
  const formatAmount = formatOverride ?? inr;
  const id = useId();
  const ds = v.dests;
  const allSelected = options.every(({ key }) => ds.includes(key));
  const custom = v.smode === "custom";
  const P = allocation ?? plan(v, L);
  const label = (key: string) => options.find((option) => option.key === key)?.label ?? key;
  // A new total re-spreads the custom rows that weren't set by hand.
  const prevTotal = useRef(L);
  useEffect(() => {
    if (prevTotal.current !== L && v.mode === "split" && custom) onChange(rebalance(v, L));
    prevTotal.current = L;
  }, [L]);

  return (
    <div className="flex flex-col gap-3 rounded-[14px] bg-tile-2 p-3.5">
      {showChoices && (
        <>
          <span className="text-[13px] text-ink-2">{heading}</span>
          <div className="flex flex-wrap gap-1.5">
            {selectAll && options.length > 1 && (
              <button
                type="button"
                aria-label="Select all participants"
                aria-disabled={allSelected}
                onClick={() => {
                  if (allSelected) return;
                  const next = { ...v, dests: options.map(({ key }) => key) };
                  onChange(custom ? rebalance(next, L) : next);
                }}
                className="min-h-9 cursor-pointer rounded-full border px-3 py-1 text-[13px] font-semibold text-ink aria-disabled:cursor-default"
                style={pick(allSelected)}
              >
                All
              </button>
            )}
            {options.map(({ key: k }) => {
              const on = ds.includes(k);
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onChange(toggleSplitDestination(v, L, k))}
                  className="min-h-9 cursor-pointer rounded-full border px-3 py-1 text-[13px] font-semibold whitespace-nowrap text-ink transition-[border-color,background] duration-200"
                  style={pick(on)}
                >
                  {on ? "✓ " : ""}
                  {label(k)}
                </button>
              );
            })}
          </div>
        </>
      )}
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
          const on = (v.smode || "equal") === k;
          return (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() =>
                onChange(k === "custom" ? rebalance({ ...v, smode: k, locked: [] }, L) : { ...v, smode: k })
              }
              className="min-h-9 min-w-0 flex-1 cursor-pointer rounded-full border-0 px-2 py-1 text-[13px] font-semibold transition-[background,color] duration-200"
              style={{ background: on ? "var(--ink)" : "transparent", color: on ? "var(--bg)" : "var(--muted)" }}
            >
              {l}
            </button>
          );
        })}
      </div>
      {ds.length > 0 && (
        <div className="flex flex-col border-t border-line">
          {ds.map((k, i) => {
            const rid = `${id}-r${i}`;
            return (
              <div key={k} className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-line py-2.5">
                <span className="flex min-w-0 flex-[1_1_120px] flex-col">
                  <label htmlFor={custom || v.smode === "ratio" ? rid : undefined} className="text-sm font-semibold">
                    {label(k)}
                  </label>
                  <span className="text-xs text-muted">
                    {custom
                      ? (v.locked ?? []).includes(k)
                        ? "Set by you"
                        : "Adjusts automatically"
                      : v.smode === "ratio"
                        ? "Its share by parts"
                        : "Equal share"}
                  </span>
                </span>
                {v.smode === "ratio" && (
                  <span className={`${BOX} w-[100px]`}>
                    <input
                      id={rid}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="1"
                      value={v.ratios?.[k] ?? "1"}
                      onChange={(e) =>
                        onChange({ ...v, ratios: { ...v.ratios, [k]: e.target.value.replace(/[^0-9.]/g, "") } })
                      }
                      className={`${BOX_INPUT} text-right`}
                    />
                    <span className="text-xs text-muted">parts</span>
                  </span>
                )}
                {custom ? (
                  <span className={`${BOX} w-[130px]`}>
                    <span className="text-muted">{v.currency ? symbolFor(v.currency) : currencySymbol()}</span>
                    <input
                      id={rid}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="0"
                      value={showTyped(v.vals?.[k] ?? "")}
                      onChange={(e) => onChange(rebalance(v, L, k, cleanAmount(e.target.value)))}
                      className={BOX_INPUT}
                    />
                  </span>
                ) : (
                  <span className="tabular min-w-[84px] text-right text-[15px] font-bold">
                    {formatAmount(P[k] ?? 0)}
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
  );
}
