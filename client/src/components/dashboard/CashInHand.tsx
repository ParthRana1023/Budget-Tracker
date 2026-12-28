"use client";

// Cash in hand (handoff v6 §2, §4, §5; screenshots 02, 04, 06): the wallet, tracked from the last
// count (lib/cash.mjs). Withdraw moves money from the bank to cash. Differences can be reconciled
// by fixing old entries or recording an expense or income before saving the count.

import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeftRight, Banknote, Wallet } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { fixCandidates } from "@/lib/accountBalance.mjs";
import { cashInHand, cashSign, cashSpentSince, cashTracked, sinceCount } from "@/lib/cash.mjs";
import { dayLabel } from "@/lib/cycle.mjs";
import { currencySymbol, inr, showTyped } from "@/lib/money.mjs";
import Dialog from "../ui/Dialog";
import FixEntriesDialog, { type BalanceAction } from "./FixEntriesDialog";
import type { PopupContext } from "./popups/context";
import {
  AmountField,
  cleanAmount,
  DateField,
  paise,
  Preview,
  SAVE_FAILED,
  toField,
  usePopupForm,
  CASH_WHOLE,
  cashWhole,
  notWhole,
} from "./popups/parts";
import type { Settings } from "./types";
import CountUp from "@/components/ui/CountUp";

const PILL = "flex h-10 cursor-pointer items-center gap-1.5 rounded-full px-4 text-[13px] whitespace-nowrap";
const QUICK = ["500", "1000", "2000", "5000"];
type DifferenceEntry = (difference: number, onClose: () => void, onSaved: () => void) => ReactNode;
/** "today", "yesterday" or "1 Nov". */
const lowDay = (date: string, today: string) => {
  const l = dayLabel(date, today);
  return l === "Today" || l === "Yesterday" ? l.toLowerCase() : l;
};

export default function CashInHand({
  ctx,
  settings,
  act,
  renderDifferenceEntry,
  askCount,
  onAsked,
}: {
  ctx: PopupContext;
  settings: Settings | null;
  act: BalanceAction;
  renderDifferenceEntry: DifferenceEntry;
  askCount?: boolean;
  onAsked?: () => void;
}) {
  const [open, setOpen] = useState<null | "withdraw" | "count">(null);
  useEffect(() => {
    if (!askCount) return;
    setOpen("count");
    onAsked?.();
  }, [askCount, onAsked]);
  const tracked = cashTracked(settings);
  const cash = cashInHand(settings, ctx.transactions);
  const low = Number(settings?.cash_low ?? 0);
  const spent = tracked ? cashSpentSince(settings!, ctx.transactions) : 0;

  return (
    <section
      aria-labelledby="cash-h"
      className="flex min-w-0 flex-[1_1_300px] flex-col gap-2.5 rounded-[18px] border border-line bg-tile p-[22px]"
      style={{ animationDelay: ".48s" }}
    >
      <span id="cash-h" className="eyebrow">
        Cash in hand
      </span>
      {tracked ? (
        <>
          <span className="tabular font-serif text-[44px] leading-none">
            <CountUp text={inr(cash!)} />
          </span>
          <p className="tabular m-0 text-sm text-pretty text-ink-2">
            Counted {lowDay(settings!.cash_as_of!, ctx.today)}
            {spent ? ` · ${inr(spent)} spent in cash since` : ""}.
          </p>
          {low > 0 && cash! < low && (
            <span role="status" className="flex items-center gap-1.5 text-[13px] font-semibold text-warn">
              <Wallet size={14} aria-hidden className="flex-none" />
              Running low. Below your {inr(low)} reminder.
            </span>
          )}
          <div className="mt-auto flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => setOpen("withdraw")}
              aria-haspopup="dialog"
              className={`${PILL} border-0 bg-ink font-bold text-bg`}
            >
              <Banknote size={15} aria-hidden />
              Withdraw
            </button>
            <button
              type="button"
              onClick={() => setOpen("count")}
              aria-haspopup="dialog"
              className={`${PILL} border border-line-2 bg-transparent font-semibold text-ink hover:bg-tile-2`}
            >
              Count my cash
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="m-0 text-sm text-pretty text-ink-2">
            Keep track of the cash in your wallet. Withdrawals move money from your bank, and cash you spend comes off
            it.
          </p>
          <button
            type="button"
            onClick={() => setOpen("count")}
            aria-haspopup="dialog"
            className="mt-auto h-11 cursor-pointer self-start rounded-full border-0 bg-ink px-[18px] text-sm font-bold text-bg"
          >
            Add my cash
          </button>
        </>
      )}
      {open === "withdraw" && <WithdrawDialog ctx={ctx} settings={settings} onClose={() => setOpen(null)} />}
      {open === "count" && (
        <CountDialog
          ctx={ctx}
          settings={settings}
          act={act}
          renderDifferenceEntry={renderDifferenceEntry}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

function WithdrawDialog({
  ctx,
  settings,
  onClose,
}: {
  ctx: PopupContext;
  settings: Settings | null;
  onClose: () => void;
}) {
  const { form, set, dirty, error, setError, busy, save } = usePopupForm({ amount: "", date: ctx.today });
  const amount = paise(form.amount);
  const now = cashInHand(settings, ctx.transactions);
  // A withdrawal dated before the last count is already in it: cash stays, the bank still moves.
  const draft = { id: "", type: "cash_withdrawal" as const, amount: Math.max(0, amount), date: form.date };
  const after = cashInHand(settings, [...ctx.transactions, draft]);
  // It always comes off the account balance (v6 §5).
  const bank = ctx.bankBalance?.() ?? null;
  const bankAfter = ctx.bankBalance?.([draft]) ?? null;

  const submit = () => {
    if (amount <= 0) return setError(`Enter an amount above ${inr(0)}.`);
    if (notWhole(amount)) return setError(CASH_WHOLE);
    if (form.date < ctx.earliest || form.date > ctx.today)
      return setError("Pick a date from last cycle’s first day up to today.");
    const db = createClient();
    save(
      () =>
        db
          .from("transactions")
          .insert({
            user_id: ctx.userId,
            type: "cash_withdrawal",
            amount,
            date: form.date,
            note: "ATM withdrawal",
          })
          .select("id")
          .single()
          .then((r) => ({ error: r.error, data: r.data?.id })),
      async (id) => {
        onClose();
        await ctx.saved(`${inr(amount)} moved to cash`, () =>
          db
            .from("transactions")
            .delete()
            .eq("id", id as string),
        );
      },
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={now !== null ? `${inr(now)} in hand now` : "Bank → cash"}
      title="Withdraw cash"
      dirty={dirty}
      error={error ?? (notWhole(amount) ? CASH_WHOLE : null)}
      onSubmit={submit}
      busy={busy}
      disabled={notWhole(amount)}
      submitLabel={
        busy ? "Saving…" : error === SAVE_FAILED ? "Try again" : amount > 0 ? `Withdraw ${inr(amount)}` : "Withdraw"
      }
    >
      <AmountField id="wd-amt" value={form.amount} onChange={(amount) => set({ amount })} whole={cashWhole()}>
        <div className="flex flex-wrap gap-2">
          {QUICK.map((q) => (
            <button
              key={q}
              type="button"
              aria-pressed={form.amount === q}
              onClick={() => set({ amount: q })}
              className="h-9 cursor-pointer rounded-full border px-3.5 text-[13px] font-semibold whitespace-nowrap transition-colors duration-200"
              style={{
                borderColor: form.amount === q ? "var(--ink)" : "var(--line-2)",
                background: form.amount === q ? "var(--ink)" : "transparent",
                color: form.amount === q ? "var(--bg)" : "var(--ink)",
              }}
            >
              {inr(paise(q))}
            </button>
          ))}
        </div>
      </AmountField>
      <DateField ctx={ctx} id="wd-date" label="Date" value={form.date} onChange={(date) => set({ date })} />
      <div className="flex items-start gap-2.5 rounded-xl border border-line px-3.5 py-3 text-[13px] text-pretty text-ink-2">
        <ArrowLeftRight size={16} aria-hidden className="mt-px flex-none text-lime-text" />
        <span>
          Moves money from your bank to cash, so your account balance goes down by the same amount. It isn’t spending,
          so safe to spend doesn’t change. What you pay in cash is counted when you log it.
        </span>
      </div>
      <Preview
        label="Cash in hand after"
        value={inr(after ?? 0)}
        line={`${bank === null || bankAfter === null ? "Your account balance goes down by the same amount" : `Account balance ${inr(bank)} → ${inr(bankAfter)}`} · Safe to spend stays the same`}
      />
    </Dialog>
  );
}

/**
 * Log expense with Cash (v6 §5, screenshots 14, 15): the wallet now and after this entry, with a
 * note below the reminder or past zero. Saving is never blocked.
 */
export function CashBox({ now, low, amount }: { now: number; low: number; amount: number }) {
  const after = now - amount;
  const has = amount > 0;
  return (
    <div
      role="status"
      className="flex flex-col gap-1.5 rounded-[14px] p-3.5 transition-colors duration-200"
      style={{ background: has && after < 0 ? "var(--danger-soft)" : "var(--tile-2)" }}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="eyebrow flex items-center gap-1.5">
          <Wallet size={14} aria-hidden className="flex-none" />
          Cash in hand
        </span>
        <span className="tabular text-[22px] font-bold">
          <CountUp text={inr(now)} />
        </span>
      </div>
      {has && (
        <span
          className="tabular text-sm"
          style={{ color: after < 0 ? "var(--danger)" : after < low ? "var(--warn)" : "var(--ink)" }}
        >
          After this {after < 0 ? "−" : ""}
          {inr(Math.abs(after))}
        </span>
      )}
      {has && after < low && (
        <span className="text-[13px] font-semibold text-pretty text-warn">
          {after < 0
            ? `That’s ${inr(-after)} more than the cash you have. You can still save it; count your cash later to fix the balance.`
            : `That leaves you below your ${inr(low)} reminder.`}
        </span>
      )}
    </div>
  );
}

function CountDialog({
  ctx,
  settings,
  act,
  renderDifferenceEntry,
  onClose,
}: {
  ctx: PopupContext;
  settings: Settings | null;
  act: BalanceAction;
  renderDifferenceEntry: DifferenceEntry;
  onClose: () => void;
}) {
  const [fixing, setFixing] = useState(false);
  const [entryDifference, setEntryDifference] = useState<number | null>(null);
  const tracked = cashTracked(settings);
  const expected = cashInHand(settings, ctx.transactions) ?? 0;
  const { form, set, dirty, error, setError, busy, save } = usePopupForm({
    amount: "",
    low: toField(settings?.cash_low ?? paise("100")),
  });
  const has = form.amount.trim() !== "";
  const counted = paise(form.amount);
  const gap = tracked && has ? counted - expected : 0;

  const submit = () => {
    if (!has) return setError("Enter how much cash you have.");
    if (notWhole(counted)) return setError(CASH_WHOLE);
    if (gap !== 0) return;
    save(
      () =>
        createClient().rpc("count_cash", {
          p_amount: counted,
          p_low: paise(form.low),
          p_today: ctx.today,
        }),
      async () => {
        onClose();
        await ctx.saved(tracked ? "Cash matches" : `Cash in hand set to ${inr(counted)}`);
      },
    );
  };

  if (entryDifference !== null) return renderDifferenceEntry(entryDifference, () => setEntryDifference(null), onClose);

  if (fixing && settings) {
    const entries = sinceCount(settings, ctx.transactions).filter((t) => t.type !== "cash_correction" && !t.paid_by);
    return (
      <FixEntriesDialog
        open
        onClose={() => setFixing(false)}
        onSaved={onClose}
        balance="cash"
        gap={gap}
        candidates={fixCandidates(entries, { asOf: ctx.earliest, earliest: ctx.earliest, today: ctx.today }, cashSign)}
        byId={ctx.model.byId}
        today={ctx.today}
        cycleStart={ctx.period.startStr}
        act={act}
      />
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={tracked ? `Expected ${inr(expected)}` : "Start tracking your wallet"}
      title={tracked ? "Count my cash" : "Cash in hand"}
      dirty={dirty}
      error={error}
      onSubmit={submit}
      busy={busy}
      disabled={gap !== 0}
      submitLabel={busy ? "Saving…" : error === SAVE_FAILED ? "Try again" : tracked ? "Save count" : "Start tracking"}
    >
      {tracked && (
        <p className="tabular m-0 text-sm text-pretty text-ink-2">
          SaveFirst expects {inr(expected)} from what you’ve logged since {lowDay(settings!.cash_as_of!, ctx.today)}.
        </p>
      )}
      <div className="flex flex-col gap-3">
        <label htmlFor="cc-amt" className="eyebrow">
          Cash in your wallet now
        </label>
        <div className="flex items-baseline gap-1.5 border-b-[1.5px] border-line-2 pb-1.5 transition-colors duration-200 focus-within:border-lime">
          <span className="font-serif text-[44px] leading-none text-muted">{currencySymbol()}</span>
          <input
            id="cc-amt"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            placeholder="0"
            value={showTyped(form.amount)}
            onChange={(e) => set({ amount: cleanAmount(e.target.value) })}
            className="tabular w-full min-w-0 flex-1 border-0 bg-transparent p-0 font-serif text-[clamp(48px,13vw,64px)] leading-[1.05] tracking-[-0.02em] text-ink outline-none focus-visible:outline-none"
          />
        </div>
      </div>
      {gap !== 0 && (
        <div className="flex flex-col gap-2.5">
          <p role="status" className="tabular m-0 text-sm font-semibold text-warn">
            {inr(Math.abs(gap))} {gap < 0 ? "less" : "more"} than expected.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setFixing(true)}
              className={`${PILL} border-0 bg-ink font-bold text-bg`}
            >
              Fix old entries
            </button>
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setEntryDifference(gap)}
              className={`${PILL} border border-line-2 bg-transparent font-semibold text-ink hover:bg-tile-2`}
            >
              {gap < 0 ? "Log new expense" : "Record income"}
            </button>
          </div>
        </div>
      )}
      {tracked && has && gap === 0 && (
        <p className="m-0 text-sm font-semibold text-lime-text">Matches what SaveFirst expected.</p>
      )}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <label htmlFor="cc-low" className="flex-[1_1_200px] pt-3 text-sm text-ink-2">
          Remind me when cash drops below
        </label>
        <div className="flex h-12 w-[130px] items-center gap-1 rounded-xl border border-line-2 bg-tile-2 px-3 focus-within:border-lime focus-within:shadow-[0_0_0_3px_var(--lime-soft)]">
          <span className="text-muted">{currencySymbol()}</span>
          <input
            id="cc-low"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={showTyped(form.low)}
            onChange={(e) => set({ low: cleanAmount(e.target.value) })}
            className="tabular w-full min-w-0 border-0 bg-transparent p-0 text-[15px] text-ink outline-none focus-visible:outline-none"
          />
        </div>
      </div>
    </Dialog>
  );
}
