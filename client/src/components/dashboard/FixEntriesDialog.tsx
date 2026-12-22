"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { bankSign, fixEffect, suggestFix } from "@/lib/accountBalance.mjs";
import { cashSign } from "@/lib/cash.mjs";
import { dayLabel } from "@/lib/cycle.mjs";
import { currencySymbol, formatTrimmed as inr, showTyped } from "@/lib/money.mjs";
import { createClient } from "@/utils/supabase/client";
import Dialog from "../ui/Dialog";
import { CASH_WHOLE, cleanAmount, notWhole, paise, toField } from "./popups/parts";
import type { Category, Tx } from "./types";

export type BalanceAction = (
  write: () => PromiseLike<{ error: unknown; data?: unknown }>,
  message: string,
  failMessage: string,
  undo?: (data: unknown) => PromiseLike<{ error: unknown }>,
) => Promise<boolean>;

const FAIL = "Couldn’t save. Check your connection and try again.";

/** "Fix old entries": tick the entries logged with the wrong amount and type the right one. */
export default function FixEntriesDialog({
  open,
  onClose,
  onSaved = onClose,
  gap,
  candidates,
  byId,
  today,
  cycleStart,
  act,
  balance = "bank",
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
  gap: number;
  candidates: Tx[];
  byId: Map<string, Category>;
  today: string;
  cycleStart: string;
  act: BalanceAction;
  balance?: "bank" | "cash";
}) {
  // id -> typed amount ("" while being typed).
  const [sel, setSel] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    setSel({});
    setSearch("");
    setErr("");
  }

  const isCash = balance === "cash";
  const sign = isCash ? cashSign : bankSign;
  const matched = isCash ? "Matches your cash count" : "Matches your bank";
  const kindOf = (t: Tx) =>
    t.type === "income"
      ? "Income"
      : t.type === "card_payment"
        ? "Card bill paid"
        : t.type === "cash_withdrawal"
          ? "Cash withdrawal"
          : ((t.category_id && byId.get(t.category_id)?.name) ?? "Expense");
  const noteOf = (t: Tx) => (t.type === "card_payment" ? "Card bill paid" : t.payee || t.note || kindOf(t));
  let left = gap;
  for (const t of candidates)
    if (sel[t.id] !== undefined && paise(sel[t.id]) > 0) left -= fixEffect(t, paise(sel[t.id]), sign);
  const qx = search.trim().toLowerCase();
  const shown = candidates
    .filter(
      (t) =>
        sel[t.id] !== undefined ||
        !qx ||
        [noteOf(t), kindOf(t), t.note ?? ""].some((label) => label.toLowerCase().includes(qx)),
    )
    .slice(0, 60);
  const n = Object.keys(sel).length;

  const toggle = (t: Tx) => {
    setErr("");
    setSel((s) => {
      const next = { ...s };
      if (next[t.id] !== undefined) delete next[t.id];
      else next[t.id] = toField(Number(t.amount));
      return next;
    });
  };

  const save = async () => {
    if (!n) return setErr("Tick at least one entry to change.");
    const changes: { id: string; amount: number }[] = [];
    for (const t of candidates) {
      if (sel[t.id] === undefined) continue;
      const v = paise(sel[t.id]);
      if (!(v > 0)) return setErr(`Enter an amount above 0 for ${noteOf(t)}.`);
      if (v === Number(t.amount)) continue;
      if (isCash && notWhole(v)) return setErr(CASH_WHOLE);
      changes.push({ id: t.id, amount: v });
    }
    if (!changes.length) return setErr("None of the amounts changed yet.");
    setBusy(true);
    const db = createClient();
    const saved = await act(
      () => db.rpc("fix_entries", { p_changes: changes }),
      `Updated ${changes.length} ${changes.length === 1 ? "entry" : "entries"} · ${left ? `${inr(Math.abs(left))} still to fix` : matched.toLowerCase()}`,
      FAIL,
      (data) => db.rpc("restore_amounts", { p_rows: data }),
    );
    setBusy(false);
    if (saved) onSaved();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow={gap < 0 ? `${inr(-gap)} went out, not logged` : `${inr(gap)} came in, not logged`}
      title="Fix old entries"
      onSubmit={() => void save()}
      submitLabel={n ? `Save ${n} ${n === 1 ? "change" : "changes"}` : "Save changes"}
      busy={busy}
      hint=""
      dirty={n > 0}
      error={err || undefined}
    >
      <p className="m-0 text-sm text-pretty text-ink-2">
        Tick every entry that was logged with the wrong amount and type the correct amount. You can spread the
        difference over several entries.
      </p>
      <input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search entries"
        aria-label="Search entries"
        className="h-11 w-full rounded-xl border border-line-2 bg-tile-2 px-3.5 text-[15px] text-ink outline-none focus:border-lime focus:shadow-[0_0_0_3px_var(--lime-soft)]"
      />
      <div className="-mt-1 flex flex-col">
        {shown.map((t) => {
          const on = sel[t.id] !== undefined;
          const v = on ? paise(sel[t.id]) : 0;
          const bad = on && (!(v > 0) || (isCash && v !== Number(t.amount) && notWhole(v)));
          const eff = on && v > 0 ? fixEffect(t, v, sign) : 0;
          const suggested = on ? suggestFix(t, left + eff, sign) : v;
          const canUseDifference =
            on && suggested !== v && suggested !== Number(t.amount) && (!isCash || !notWhole(suggested));
          const note = noteOf(t);
          return (
            <div
              key={t.id}
              className="-mx-2 flex flex-col border-t border-line px-2"
              style={{ background: on ? "var(--tile-2)" : "transparent" }}
            >
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => toggle(t)}
                aria-label={`${note}, ${dayLabel(t.date, today)}, ${inr(Number(t.amount))}`}
                className="flex min-h-[60px] cursor-pointer items-center gap-3 border-0 bg-transparent py-2.5 text-left text-ink"
              >
                <span
                  aria-hidden
                  className="flex h-5 w-5 flex-none items-center justify-center rounded-md border-[1.5px]"
                  style={{
                    borderColor: on ? "var(--lime)" : "var(--line-2)",
                    background: on ? "var(--lime)" : "transparent",
                  }}
                >
                  {on && <Check size={14} className="text-lime-ink" />}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-semibold">{note}</span>
                  <span className="text-[13px] text-muted">
                    {kindOf(t)} · {dayLabel(t.date, today)}
                    {t.date < cycleStart ? " · last cycle" : ""}
                  </span>
                </span>
                <span
                  className="tabular flex-none font-bold"
                  style={{
                    color: on ? "var(--muted)" : "var(--ink)",
                    textDecoration: on && v !== Number(t.amount) ? "line-through" : "none",
                  }}
                >
                  {inr(Number(t.amount))}
                </span>
              </button>
              {on && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-3 pl-8">
                  <label htmlFor={`fx-${t.id}`} className="eyebrow">
                    Correct amount
                  </label>
                  <span
                    className="flex h-11 w-40 items-center gap-1.5 rounded-xl border bg-tile px-3"
                    style={{ borderColor: bad ? "var(--danger)" : "var(--line-2)" }}
                  >
                    <span className="text-muted">{currencySymbol()}</span>
                    <input
                      id={`fx-${t.id}`}
                      inputMode="decimal"
                      autoComplete="off"
                      value={showTyped(sel[t.id])}
                      onChange={(e) => {
                        const val = cleanAmount(e.target.value);
                        setErr("");
                        setSel((s) => ({ ...s, [t.id]: val }));
                      }}
                      aria-invalid={bad || undefined}
                      className="tabular min-w-0 flex-1 border-0 bg-transparent text-[15px] font-semibold text-ink outline-none focus-visible:outline-none"
                    />
                  </span>
                  {canUseDifference && (
                    <button
                      type="button"
                      onClick={() => {
                        setErr("");
                        setSel((values) => ({ ...values, [t.id]: toField(suggested) }));
                      }}
                      className="cursor-pointer rounded-full border border-line-2 bg-transparent px-3 py-2 text-xs font-semibold text-ink hover:border-lime"
                    >
                      Use difference
                    </button>
                  )}
                  <span className="tabular text-[13px] text-ink-2">
                    {bad
                      ? v > 0
                        ? CASH_WHOLE
                        : "Enter an amount"
                      : eff === 0
                        ? "No change yet"
                        : `${eff > 0 ? "Adds" : "Takes"} ${inr(Math.abs(eff))} ${eff > 0 ? "to" : "from"} your balance`}
                  </span>
                </div>
              )}
            </div>
          );
        })}
        {!shown.length && (
          <span className="border-t border-line py-4 text-sm text-muted">
            {qx ? "No entries match that search." : "No entries from this cycle or last cycle can take this change."}
          </span>
        )}
      </div>
      {/* Sticks into the dialog body's bottom padding (pb-6, pb-5 on phones) so no rows show beneath it. */}
      <div className="sticky -bottom-6 -mx-1 -mb-6 flex flex-col gap-1.5 border-t border-line bg-tile px-1 pt-3 pb-6 max-[640px]:-bottom-5 max-[640px]:-mb-5 max-[640px]:pb-5">
        <div role="status" aria-live="polite" className="tabular flex items-baseline justify-between gap-3">
          <span className="text-sm text-ink-2">{left === 0 ? matched : "Still to fix"}</span>
          <strong className="text-lg" style={{ color: left === 0 ? "var(--lime-text)" : "var(--ink)" }}>
            {inr(Math.abs(left))}
          </strong>
        </div>
        <span className="text-xs text-pretty text-muted">
          Only entries from this cycle and last cycle can be changed. Changes to last cycle come off this cycle’s safe
          to spend.
        </span>
      </div>
    </Dialog>
  );
}
