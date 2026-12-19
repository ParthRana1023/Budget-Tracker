"use client";

// People page dialogs (handoff v8 §2.4): Settle up, Add person, and a recurring split's
// Change from a month / Pause a month / End split.

import { useState } from "react";
import { Check } from "lucide-react";
import { shortDate } from "@/lib/cycle.mjs";
import { formatTrimmed, inr, showTyped } from "@/lib/money.mjs";
import {
  SETTLE_METHODS,
  editSplit,
  isSelf,
  label,
  nameClash,
  settlementRemainder,
  shareFor,
  type Item,
  type RecSplit,
} from "@/lib/people.mjs";
import type { RecurringItem } from "@/lib/recurringTypes";
import Dialog from "../ui/Dialog";
import { CASH_WHOLE, FIELD, Labeled, Switch, cleanAmount, notWhole, paise, toField } from "../dashboard/popups/parts";

export type RuleOp = "change" | "pause" | "end";

const CHIP = "flex h-10 cursor-pointer items-center rounded-full border px-3.5 text-[13px] font-semibold text-ink";
const chipStyle = (on: boolean) => ({
  borderColor: on ? "var(--lime)" : "var(--line-2)",
  background: on ? "var(--lime-soft)" : "transparent",
});

export function SettleUp({
  name,
  items,
  earliest,
  ctxName,
  onClose,
  onSave,
}: {
  name: string;
  /** This person's open items. */
  items: Item[];
  earliest: string;
  ctxName: (i: Item) => string;
  onClose: () => void;
  /** Records the payment; returns what's wrong, or null. */
  onSave: (
    dir: "in" | "out",
    picks: Array<{ item: string; amount: number }>,
    how: string,
    waive: boolean,
  ) => string | null;
}) {
  const hasIn = items.some((i) => i.kind === "owed");
  const hasOut = items.some((i) => i.kind === "owe");
  const [dir, setDir] = useState<"in" | "out">(hasIn ? "in" : "out");
  const [sel, setSel] = useState<Record<string, string>>({});
  const [how, setHow] = useState("upi");
  const [waive, setWaive] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const open = items
    .filter((i) => i.kind === (dir === "in" ? "owed" : "owe"))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const picks = Object.entries(sel).map(([item, v]) => ({ item, amount: paise(v) }));
  const total = picks.reduce((s, p) => s + p.amount, 0);
  const { amount: remainder, changes } = settlementRemainder(open, picks, earliest);
  const waiveLabel =
    dir === "in" ? `Waive the remaining ${formatTrimmed(remainder)}` : `${name} waived ${formatTrimmed(remainder)}`;
  const select = (next: Record<string, string>) => {
    setSel(next);
    setWaive(false);
    setErr(null);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={name}
      title={`Settle up with ${name}`}
      dirty={Object.keys(sel).length > 0}
      error={err}
      submitLabel={total ? `Record ${formatTrimmed(total)}` : "Record payment"}
      hint={total ? `Total ${formatTrimmed(total)}` : "Nothing picked yet"}
      onSubmit={(e) => {
        e.preventDefault();
        if (how === "cash" && notWhole(total)) return setErr(CASH_WHOLE);
        setErr(onSave(dir, picks, how, waive && remainder > 0));
      }}
    >
      {hasIn && hasOut && (
        <div role="radiogroup" aria-label="Who paid" className="flex gap-0.5 rounded-full border border-line p-[3px]">
          {(
            [
              ["in", `${name} paid me`],
              ["out", `I paid ${name}`],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={dir === k}
              onClick={() => {
                setDir(k);
                select({});
              }}
              className="min-h-9 flex-1 cursor-pointer rounded-full border-0 px-2 text-[13px] font-semibold"
              style={{
                background: dir === k ? "var(--ink)" : "transparent",
                color: dir === k ? "var(--bg)" : "var(--muted)",
              }}
            >
              {l}
            </button>
          ))}
        </div>
      )}
      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className="eyebrow mb-2">What’s it for?</legend>
        {open.map((i) => {
          const on = sel[i.id] != null;
          const v = paise(sel[i.id] ?? "");
          return (
            <div
              key={i.id}
              className="flex flex-col gap-2 rounded-xl p-2.5"
              style={{ background: on ? "var(--tile-2)" : "transparent" }}
            >
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => {
                  const next = { ...sel };
                  if (on) delete next[i.id];
                  else next[i.id] = toField(i.left);
                  select(next);
                }}
                className="flex cursor-pointer items-center gap-3 border-0 bg-transparent p-0 text-left text-ink"
              >
                <span
                  aria-hidden
                  className="flex h-5 w-5 flex-none items-center justify-center rounded-md border"
                  style={{
                    borderColor: on ? "var(--lime)" : "var(--line-2)",
                    background: on ? "var(--lime)" : "transparent",
                  }}
                >
                  {on && <Check size={14} className="text-lime-ink" />}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-semibold">{i.note || "Split"}</span>
                  <span className="truncate text-xs text-muted">
                    {ctxName(i)} · {shortDate(i.date)}
                  </span>
                </span>
                <span className="tabular text-sm">{formatTrimmed(i.left)}</span>
              </button>
              {on && (
                <div className="flex flex-col gap-1 pl-8">
                  <input
                    aria-label={`Amount for ${label(i)}`}
                    inputMode="decimal"
                    value={showTyped(sel[i.id])}
                    onChange={(e) => select({ ...sel, [i.id]: cleanAmount(e.target.value) })}
                    className={`${FIELD} tabular h-11`}
                  />
                  {v > 0 && v < i.left && (
                    <span className="text-xs text-muted">
                      {formatTrimmed(i.left - v)}{" "}
                      {waive && changes.some((change) => change.id === i.tx.id) ? "waived" : "stays open"}
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </fieldset>
      {remainder > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-[14px] border border-line px-4 py-3.5">
          <span className="flex min-w-0 flex-col gap-1">
            <span className="text-sm font-semibold">{waiveLabel}</span>
            <span className="text-xs text-muted">Close the remaining balance on the selected expenses.</span>
          </span>
          <Switch label={waiveLabel} on={waive} onToggle={() => setWaive(!waive)} />
        </div>
      )}
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="eyebrow mb-2">Paid with</legend>
        <div role="radiogroup" aria-label="Paid with" className="flex flex-wrap gap-2">
          {SETTLE_METHODS.map(([k, l]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={how === k}
              onClick={() => setHow(k)}
              className={CHIP}
              style={chipStyle(how === k)}
            >
              {l}
            </button>
          ))}
        </div>
      </fieldset>
    </Dialog>
  );
}

export function AddPerson({
  list,
  onClose,
  onSave,
}: {
  list: Array<{ name: string }>;
  onClose: () => void;
  onSave: (name: string, note: string) => void;
}) {
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const clean = name.trim().replace(/\s+/g, " ");
  const clash = nameClash(clean, list);
  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow="People"
      title="Add person"
      size="sm"
      dirty={!!name || !!note}
      error={err}
      submitLabel="Add person"
      onSubmit={(e) => {
        e.preventDefault();
        if (!clean) return setErr("Add a name.");
        if (isSelf(clean)) return setErr("That’s you. People is for the others you split with.");
        if (clash?.kind === "dup") return setErr(`${clash.name} is already in People.`);
        onSave(clean, note.trim());
      }}
    >
      <Labeled id="pp-name" label="Name">
        <input id="pp-name" value={name} onChange={(e) => setName(e.target.value)} className={FIELD} autoFocus />
      </Labeled>
      {clash?.kind === "near" && (
        <p className="m-0 text-[13px] text-pretty text-warn">
          {clash.name} is already here. Add this name only if it’s someone else.
        </p>
      )}
      <Labeled id="pp-note" label="Note" optional>
        <input
          id="pp-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Flatmate, colleague…"
          className={FIELD}
        />
      </Labeled>
    </Dialog>
  );
}

export function RuleDialog({
  op,
  rule,
  name,
  months,
  long,
  short,
  recorded,
  onClose,
  onSave,
}: {
  op: RuleOp;
  rule: RecurringItem;
  /** The person whose page it was opened from. */
  name: string;
  /** This cycle and the next three, as cycle keys. */
  months: string[];
  long: (key: string) => string;
  short: (key: string) => string;
  recorded: (key: string) => boolean;
  onClose: () => void;
  onSave: (split: RecSplit, msg: string) => void;
}) {
  const sp = rule.split!;
  const amount = Number(rule.amount);
  const them = sp.dir === "them";
  const opts = op === "pause" ? months.filter((m) => !(sp.paused ?? []).includes(m)) : months;
  const [month, setMonth] = useState(opts[0] ?? months[0]);
  const start = shareFor(sp, month);
  const [vals, setVals] = useState<Record<string, string>>(
    them
      ? { __me: toField(Number(start.mine)) }
      : Object.fromEntries(sp.people.map((n) => [n, toField(Number(start.shares[n] ?? 0))])),
  );
  const [err, setErr] = useState<string | null>(null);
  const who = sp.people.join(" and ");
  const title =
    op === "change"
      ? `Change ${rule.name}`
      : op === "pause"
        ? `Pause ${rule.name} for a month`
        : `End splitting ${rule.name}`;
  const note =
    op === "change"
      ? `Months before ${long(month)} keep the old shares.`
      : op === "pause"
        ? `${them ? `Nothing is added to what you owe ${name} in ${long(month)}.` : `In ${long(month)} the whole bill is yours, and nothing is added for ${who}.`} It goes back to normal the month after.`
        : `${rule.name} keeps repeating, just not split. Anything still open stays on ${name}’s page until it’s settled.`;
  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow="Shared every month"
      title={title}
      error={err}
      submitLabel={op === "change" ? "Save change" : op === "pause" ? `Pause ${short(month)}` : "End split"}
      submitTone={op === "end" ? "danger" : "primary"}
      onSubmit={(e) => {
        e.preventDefault();
        const r = editSplit(
          sp,
          {
            op,
            month,
            amount,
            recorded: recorded(month),
            mine: paise(vals.__me ?? ""),
            shares: Object.fromEntries(sp.people.map((n) => [n, paise(vals[n] ?? "")])),
          },
          inr,
          long(month),
        );
        if (r.error !== undefined) return setErr(r.error);
        onSave(
          r.split,
          op === "change"
            ? `${rule.name} changes from ${long(month)}`
            : op === "pause"
              ? `${rule.name} isn’t split in ${long(month)}`
              : `${rule.name} is no longer split from ${long(month)}`,
        );
      }}
    >
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="eyebrow mb-2">
          {op === "change" ? "From" : op === "pause" ? "Month" : "No longer split from"}
        </legend>
        <div role="radiogroup" aria-label="Month" className="flex flex-wrap gap-2">
          {opts.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={month === m}
              onClick={() => setMonth(m)}
              className={CHIP}
              style={chipStyle(month === m)}
            >
              {long(m)}
            </button>
          ))}
        </div>
      </fieldset>
      {op === "change" &&
        (them ? ["__me"] : sp.people).map((n) => (
          <Labeled
            key={n}
            id={`pp-ch-${n}`}
            label={n === "__me" ? `Your share of ${inr(amount)}` : `${n}’s share of ${inr(amount)}`}
          >
            <input
              id={`pp-ch-${n}`}
              inputMode="decimal"
              value={showTyped(vals[n] ?? "")}
              onChange={(e) => setVals({ ...vals, [n]: cleanAmount(e.target.value) })}
              className={`${FIELD} tabular`}
            />
          </Labeled>
        ))}
      <p className="m-0 text-[13px] text-pretty text-muted">{note}</p>
    </Dialog>
  );
}
