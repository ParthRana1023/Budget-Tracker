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
  netSinceLogging,
  seenBy,
  trackedBalance,
  whenSaid,
} from "@/lib/accountBalance.mjs";
import { addDaysStr, dayLabel, shortDate } from "@/lib/cycle.mjs";
import { currencySymbol, formatTrimmed, showTyped } from "@/lib/money.mjs";
import DatePicker from "../ui/DatePicker";
import Dialog from "../ui/Dialog";
import FixEntriesDialog, { type BalanceAction } from "./FixEntriesDialog";
import { cleanAmount, paise, toField } from "./popups/parts";
import { bankMoves } from "@/lib/investments.mjs";
import { bankEntries } from "@/lib/cash.mjs";
import type { Category, Investment, Settings, Tx } from "./types";
import CountUp from "@/components/ui/CountUp";

// Bank figures show their decimals when they have any ("₹47,500.50"), so a gap of a few paise is visible.
const inr = (minor: number) => formatTrimmed(minor);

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
  act: BalanceAction;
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
        <FixEntriesDialog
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
  act: BalanceAction;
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
