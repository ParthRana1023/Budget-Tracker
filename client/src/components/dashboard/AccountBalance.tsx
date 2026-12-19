"use client";

// Account balance (handoff v5 §4, §4a, screenshots 02 and 17): what's in the bank, tracked from
// the entries since the "as of" day, and checked against the bank. SaveFirst never adds or
// removes money by itself: a gap is closed by fixing amounts already logged ("Fix old entries",
// one commit with Undo) or by logging a missed entry. Nothing here changes safe to spend.

import { useEffect, useState } from "react";
import { BellRing, Check, Plus, Scale } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import {
  bankCheckEntries,
  bankGap,
  fixCandidates,
  fixEffect,
  netSinceLogging,
  seenBy,
  suggestFix,
  trackedBalance,
  whenSaid,
} from "@/lib/accountBalance.mjs";
import { addDaysStr, dayLabel, shortDate } from "@/lib/cycle.mjs";
import { currencySymbol, formatTrimmed, showTyped } from "@/lib/money.mjs";
import DatePicker from "../ui/DatePicker";
import Dialog from "../ui/Dialog";
import { cleanAmount, paise, toField } from "./popups/parts";
import { bankMoves } from "@/lib/investments.mjs";
import { bankEntries } from "@/lib/cash.mjs";
import type { Category, Investment, Settings, Tx } from "./types";
import CountUp from "@/components/ui/CountUp";

// Bank figures show their decimals when they have any ("₹47,500.50"), so a gap of a few paise is visible.
const inr = (minor: number) => formatTrimmed(minor);

type Act = (
  write: () => PromiseLike<{ error: unknown; data?: unknown }>,
  message: string,
  failMessage: string,
  undo?: (data: unknown) => PromiseLike<{ error: unknown }>,
) => Promise<unknown>;

const FAIL = "Couldn’t save. Check your connection and try again.";
const AMOUNT_BOX =
  "flex h-14 items-center gap-1.5 rounded-xl border bg-tile-2 px-3.5 focus-within:border-lime focus-within:shadow-[0_0_0_3px_var(--lime-soft)]";

export default function AccountBalance({
  settings,
  entries: all,
  byId,
  today,
  earliest,
  cycleStart,
  act,
  refresh,
  investments = [],
  ask = false,
  onAsked,
}: {
  /** Open "Add my starting balance" now (Net worth's "Add my balance"); onAsked clears it. */
  ask?: boolean;
  onAsked?: () => void;
  /** Investments: what went into them left the bank. */
  investments?: Investment[];
  settings: Settings | null;
  /** Every entry, in today's base. */
  entries: Tx[];
  byId: Map<string, Category>;
  today: string;
  /** Last cycle's first day: the earliest entry that can still be changed. */
  earliest: string;
  cycleStart: string;
  act: Act;
  refresh: () => Promise<unknown>;
}) {
  // While cash is tracked, cash spending and income stay in the wallet (v6 D5).
  const entries = bankEntries(all, settings);
  // Money put into (or back from) investments moves the bank too (D1).
  const movesTo = (to: string, checkedAt?: string | null) =>
    settings?.balance_as_of ? bankMoves(investments, settings.balance_as_of, to, checkedAt) : 0;
  const currentEntries = seenBy(entries, today);
  const tracked = trackedBalance(settings, currentEntries, movesTo(today));
  // Net money into investments since the "as of" day, named in the line under the figure (v6 §2).
  const investedOut = Math.max(0, -movesTo(today));
  // The bank figure against the entries it had seen: later entries move the balance, not the gap.
  const gap = settings?.bank_date
    ? bankGap(settings, entries, movesTo(settings.bank_date, settings.bank_checked_at))
    : null;
  const seen = settings ? bankCheckEntries(settings, entries) : entries;
  /** What the entries say the bank had on a day (all of that day's entries logged so far). */
  const trackedOn = (date: string) => trackedBalance(settings, seenBy(entries, date), movesTo(date)) ?? 0;
  // Weekly nudge: a week since the last bank check (or since the starting balance, if never).
  const lastCheck = gap === null ? settings?.balance_as_of : settings?.bank_date;
  const due = tracked !== null && !!lastCheck && lastCheck <= addDaysStr(today, -7);
  const fromEntries = tracked === null ? netSinceLogging(currentEntries) : null;
  const logged = fromEntries && {
    ...fromEntries,
    net: fromEntries.net + bankMoves(investments, fromEntries.since, today),
  };
  const [q, setQ] = useState<null | "set" | "check">(null);
  const [fixOpen, setFixOpen] = useState(false);
  const sameDayMatch =
    gap !== null && gap !== 0 && settings?.bank_date === today && Number(settings.bank_amount) === tracked;
  const discrepancy = !sameDayMatch ? gap : 0;
  useEffect(() => {
    if (!ask) return;
    setQ(tracked === null ? "set" : "check");
    onAsked?.();
    // Only when asked; tracked and onAsked change with every render.
  }, [ask]);

  return (
    <section
      aria-labelledby="bal-h"
      className="flex min-w-0 flex-[1_1_300px] flex-col gap-2.5 rounded-[18px] border border-line bg-tile p-[22px]"
      style={{ animationDelay: ".46s" }}
    >
      <span id="bal-h" className="eyebrow">
        Account balance
      </span>
      {tracked === null ? (
        <>
          {/* No starting balance: what the entries alone did since logging began. */}
          {logged && (
            <span className="tabular font-serif text-[44px] leading-none">
              {logged.net < 0 ? "−" : ""}
              {inr(Math.abs(logged.net))}
            </span>
          )}
          <p className="m-0 text-sm text-pretty text-ink-2">
            {logged
              ? `Net since you started logging on ${shortDate(logged.since)}: income in, minus spending and card bills paid. Add your starting balance to see what’s in your bank.`
              : "Log income and expenses and the net shows here. Add your starting balance to see what’s in your bank."}
          </p>
          <button
            type="button"
            onClick={() => setQ("set")}
            aria-haspopup="dialog"
            className="mt-auto -mb-2.5 -ml-0.5 flex min-h-11 cursor-pointer items-center gap-1.5 self-start border-0 bg-transparent px-0.5 text-[13px] font-semibold text-lime-text"
          >
            <Plus size={14} aria-hidden />
            Add my starting balance
          </button>
        </>
      ) : (
        <>
          <span className="tabular font-serif text-[44px] leading-none">
            <CountUp text={inr(tracked)} />
          </span>
          <p className="m-0 text-sm text-pretty text-ink-2">
            From your entries since {dayLabel(settings!.balance_as_of!, today)}
            {investedOut > 0 ? `, less ${inr(investedOut)} invested` : ""}. Credit card spends count when you pay the
            bill.
          </p>
          {discrepancy !== null && discrepancy !== 0 && (
            <div role="status" className="flex flex-col gap-2.5 rounded-[14px] bg-warn-soft px-3.5 py-3">
              <div className="flex items-start gap-2">
                <Scale size={15} aria-hidden className="mt-[3px] flex-none text-warn" />
                <span className="tabular text-sm text-pretty text-ink">
                  Your bank showed {inr(Number(settings!.bank_amount))} {whenSaid(settings!.bank_date!, today)},{" "}
                  {inr(Math.abs(discrepancy))} {discrepancy < 0 ? "less" : "more"} than your entries.
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setFixOpen(true)}
                  aria-haspopup="dialog"
                  className="h-11 cursor-pointer rounded-full border-0 bg-ink px-4 text-[13px] font-bold text-bg"
                >
                  Fix old entries
                </button>
                <button
                  type="button"
                  onClick={() => setQ("check")}
                  aria-haspopup="dialog"
                  className="h-11 cursor-pointer rounded-full border border-line-2 bg-transparent px-4 text-[13px] font-semibold whitespace-nowrap text-ink"
                >
                  Update bank figure
                </button>
              </div>
            </div>
          )}
          {due && (gap === null || gap === 0) && (
            <div
              role="status"
              data-testid="bank-reminder"
              className="flex items-start gap-2 rounded-[14px] bg-tile-2 px-3.5 py-3"
            >
              <BellRing size={15} aria-hidden className="mt-[3px] flex-none text-lime-text" />
              <span className="text-sm text-pretty text-ink">
                {gap !== null && settings?.bank_date
                  ? `Last checked against your bank ${whenSaid(settings.bank_date, today)}.`
                  : "You haven’t checked this against your bank yet."}{" "}
                A weekly check catches anything you missed logging.
              </span>
            </div>
          )}
          {discrepancy === 0 && !due && (
            <span className="flex items-center gap-1.5 text-[13px] font-semibold text-lime-text">
              <Check size={14} aria-hidden />
              {sameDayMatch
                ? "Today’s entries match your saved bank figure"
                : `Matches your bank (checked ${whenSaid(settings!.bank_date!, today).replace(/^on /, "")})`}
            </span>
          )}
          <button
            type="button"
            onClick={() => setQ("check")}
            aria-haspopup="dialog"
            className="mt-auto -mb-2.5 -ml-0.5 flex min-h-11 cursor-pointer items-center gap-1.5 self-start border-0 bg-transparent px-0.5 text-[13px] font-semibold text-lime-text"
          >
            <Scale size={14} aria-hidden />
            Check against my bank
          </button>
        </>
      )}

      <BalanceDialog
        kind={q}
        onClose={() => setQ(null)}
        trackedOn={trackedOn}
        asOf={settings?.balance_as_of ?? null}
        firstDay={logged?.since ?? null}
        today={today}
        act={act}
        onGap={async () => {
          await refresh();
          setQ(null);
          setFixOpen(true);
        }}
      />
      {discrepancy !== null && discrepancy !== 0 && (
        <FixDialog
          open={fixOpen}
          onClose={() => setFixOpen(false)}
          gap={discrepancy}
          candidates={fixCandidates(seen, { asOf: settings!.balance_as_of!, earliest, today })}
          byId={byId}
          today={today}
          cycleStart={cycleStart}
          act={act}
        />
      )}
    </section>
  );
}

/** "Add my balance" and "Check against my bank". */
function BalanceDialog({
  kind,
  onClose,
  trackedOn,
  asOf,
  firstDay,
  today,
  act,
  onGap,
}: {
  kind: null | "set" | "check";
  /** The first logged entry's day: where a starting balance starts by default. */
  firstDay: string | null;
  onClose: () => void;
  /** What the entries say the bank had on the chosen day. */
  trackedOn: (date: string) => number;
  asOf: string | null;
  today: string;
  act: Act;
  onGap: () => Promise<void>;
}) {
  const [amt, setAmt] = useState("");
  const [date, setDate] = useState(today);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState(kind);
  if (seen !== kind) {
    setSeen(kind);
    setAmt("");
    setDate(kind === "set" && firstDay ? firstDay : today);
    setErr("");
  }
  const check = kind === "check";
  const tracked = check && date ? trackedOn(date) : 0;
  const amount = paise(amt);
  const diff = check && amt !== "" ? amount - tracked : 0;
  const amtErr = !!err && /nter/.test(err);

  const save = async (later = false) => {
    if (!date) return setErr("Pick a date.");
    if (amt === "")
      return setErr(check ? "Enter the balance your bank shows." : "Enter what’s in your bank, even if it’s 0.");
    setBusy(true);
    const db = createClient();
    if (!check) {
      await act(
        () => db.rpc("set_balance", { p_amount: amount, p_as_of: date }),
        `Balance set to ${inr(amount)}`,
        FAIL,
      );
      setBusy(false);
      return onClose();
    }
    if (!diff || later) {
      await act(
        () => db.rpc("set_bank_figure", { p_amount: amount, p_date: date }),
        diff ? "Saved. The difference stays on the balance card until you fix it" : "Matches your bank",
        FAIL,
      );
      setBusy(false);
      return onClose();
    }
    // A gap: save the bank figure, then straight on to fixing entries.
    if (!navigator.onLine) {
      setBusy(false);
      return setErr("You’re offline, so this wasn’t saved.");
    }
    const r = await db.rpc("set_bank_figure", { p_amount: amount, p_date: date });
    setBusy(false);
    if (r.error) return setErr(FAIL);
    await onGap();
  };

  return (
    <Dialog
      open={kind !== null}
      onClose={onClose}
      eyebrow="Account balance"
      title={check ? "Check against my bank" : "Add my starting balance"}
      size="sm"
      onSubmit={() => void save()}
      submitLabel={check ? (diff ? "Next: fix entries" : "Done") : "Save balance"}
      cancelLabel={check && diff ? "Find it later" : undefined}
      onCancel={check && diff ? () => void save(true) : undefined}
      busy={busy}
      hint=""
      dirty={amt !== ""}
    >
      <p className="m-0 text-sm text-pretty text-ink-2">
        {check
          ? `From your entries, you should have ${inr(tracked)}. Enter what your bank shows. If they differ, you correct the amounts on entries you’ve already logged. SaveFirst never adds or removes money by itself.`
          : "What your bank showed on the day you started logging, before that day’s entries. Don’t know it? Pick today and enter what your bank showed before today’s entries. It doesn’t change safe to spend."}
      </p>
      <div className="flex flex-col gap-2">
        <label htmlFor="bal-amt" className="eyebrow">
          {check ? "Balance your bank shows" : "Balance"}
        </label>
        <span className={AMOUNT_BOX} style={{ borderColor: amtErr ? "var(--danger)" : "var(--line-2)" }}>
          <span className="font-serif text-[28px] text-muted">{currencySymbol()}</span>
          <input
            id="bal-amt"
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            value={showTyped(amt)}
            onChange={(e) => {
              setAmt(cleanAmount(e.target.value));
              setErr("");
            }}
            placeholder="0"
            aria-invalid={amtErr || undefined}
            aria-describedby="bal-err"
            className="tabular min-w-0 flex-1 border-0 bg-transparent font-serif text-[32px] text-ink outline-none focus-visible:outline-none"
          />
        </span>
      </div>
      <DatePicker
        id="bal-date"
        label="As of"
        value={date}
        onChange={(e) => {
          setDate(e.target.value);
          setErr("");
        }}
        today={today}
        min={check && asOf ? asOf : undefined}
        max={today}
        kind="past"
      />
      {check && amt !== "" && (
        <>
          <div role="status" className="tabular flex justify-between gap-3 rounded-xl bg-tile-2 px-3.5 py-3 text-sm">
            <span className="text-ink-2">Difference</span>
            <strong style={{ color: diff ? "var(--ink)" : "var(--lime-text)" }}>
              {diff ? `${diff < 0 ? "−" : "+"}${inr(Math.abs(diff))}` : "Nothing, it matches"}
            </strong>
          </div>
          {diff !== 0 && (
            <span className="-mt-1.5 text-[13px] text-pretty text-ink-2">
              {diff < 0
                ? "More left your account than your entries show. Next, pick the entries with the wrong amount and correct them. You can spread it over several."
                : "More came in than your entries show. Next, pick the entries with the wrong amount and correct them. You can spread it over several."}
            </span>
          )}
        </>
      )}
      {err && (
        <span id="bal-err" role="alert" className="text-[13px] font-semibold text-danger">
          {err}
        </span>
      )}
    </Dialog>
  );
}

/** "Fix old entries": tick the entries logged with the wrong amount and type the right one. */
function FixDialog({
  open,
  onClose,
  gap,
  candidates,
  byId,
  today,
  cycleStart,
  act,
}: {
  open: boolean;
  onClose: () => void;
  gap: number;
  candidates: Tx[];
  byId: Map<string, Category>;
  today: string;
  cycleStart: string;
  act: Act;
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

  const kindOf = (t: Tx) =>
    t.type === "income"
      ? "Income"
      : t.type === "card_payment"
        ? "Card bill paid"
        : t.type === "cash_withdrawal"
          ? "Cash withdrawal"
          : ((t.category_id && byId.get(t.category_id)?.name) ?? "Expense");
  const noteOf = (t: Tx) => (t.type === "card_payment" ? "Card bill paid" : t.note || kindOf(t));
  let left = gap;
  for (const t of candidates)
    if (sel[t.id] !== undefined && paise(sel[t.id]) > 0) left -= fixEffect(t, paise(sel[t.id]));
  const qx = search.trim().toLowerCase();
  const shown = candidates
    .filter(
      (t) =>
        sel[t.id] !== undefined || !qx || noteOf(t).toLowerCase().includes(qx) || kindOf(t).toLowerCase().includes(qx),
    )
    .slice(0, 60);
  const n = Object.keys(sel).length;

  const toggle = (t: Tx) => {
    setErr("");
    setSel((s) => {
      const next = { ...s };
      if (next[t.id] !== undefined) delete next[t.id];
      else next[t.id] = toField(suggestFix(t, left));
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
      if (v !== Number(t.amount)) changes.push({ id: t.id, amount: v });
    }
    if (!changes.length) return setErr("None of the amounts changed yet.");
    setBusy(true);
    const db = createClient();
    await act(
      () => db.rpc("fix_entries", { p_changes: changes }),
      `Updated ${changes.length} ${changes.length === 1 ? "entry" : "entries"} · ${left ? `${inr(Math.abs(left))} still to fix` : "matches your bank"}`,
      FAIL,
      (data) => db.rpc("restore_amounts", { p_rows: data }),
    );
    setBusy(false);
    onClose();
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
          const bad = on && !(v > 0);
          const eff = on && v > 0 ? fixEffect(t, v) : 0;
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
                  <span className="tabular text-[13px] text-ink-2">
                    {bad
                      ? "Enter an amount"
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
          <span className="text-sm text-ink-2">{left === 0 ? "Matches your bank" : "Still to fix"}</span>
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
