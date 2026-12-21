"use client";

import { useState } from "react";

// Log expense (design handoff, Popups).

import { createClient } from "@/utils/supabase/client";
import { Split, Target, X } from "lucide-react";
import { currencySymbol, inr, showTyped } from "@/lib/money.mjs";
import { splitProblem } from "@/lib/split.mjs";
import { splitFor, type RecSplit } from "@/lib/people.mjs";
import Dialog from "../../ui/Dialog";
import type { Category } from "../types";
import type { PopupContext } from "./context";
import CardBox from "./CardBox";
import { CashBox } from "../CashInHand";
import { cycleKeyFor } from "@/lib/cycle.mjs";
import { DEFAULT_PAYMENT_METHOD, type PaymentMethod } from "@/lib/paymentMethods.mjs";
import { CurrencyChip, CurrencyList, RateLine } from "./currency";
import { useKeyboardInset } from "../../ui/useKeyboardInset";
import { useDragScroll } from "../../ui/useDragScroll";
import {
  AddTabs,
  AmountField,
  cleanAmount,
  DateField,
  DueDayField,
  FIELD,
  Labeled,
  MethodPicker,
  paise,
  Preview,
  safeAfterPreview,
  SAVE_FAILED,
  SwitchRow,
  toField,
  type PreviewProps,
  useForeign,
  usePopupForm,
  CASH_WHOLE,
  notWhole,
} from "./parts";
import { setPref } from "@/lib/consent.mjs";
import { EVERYDAY, owedBy } from "@/lib/trips.mjs";
import PeopleSplit, { PaidBySplit, WhoPaid, payerSplitDetails, splitFrom, splitState } from "../PeopleSplit";
import type { Trip } from "../types";

export type ExpensePrefill = {
  categoryId?: string;
  amount?: number;
  note?: string;
  /** The amount as typed, carried over from the Income tab. */
  typed?: string;
  currency?: string;
  /** A recurring item to record (a tapped bill reminder): fills amount, category, note and method. */
  itemId?: string;
  /** "Add a monthly bill" (Bills & recurring, empty): Repeat every month starts on. */
  repeat?: boolean;
  /** "Use this money" on a reached goal: paid from it, outside safe to spend (handoff v5 §4). */
  fromGoal?: { id: string; name: string; held: number };
  /** A bank SMS draft (v10): its date, payee, how it was paid, and the draft to mark logged. */
  date?: string;
  payee?: string;
  method?: PaymentMethod | null;
  cardId?: string | null;
  draft?: { id: string; key: string };
};
const QUICK = [100, 250, 500, 1000, 2000];
const LAST_METHOD_KEY = "sf-last-method";

/**
 * "Paid with" starts on the last one used (design handoff v3, Payment): what this device logged
 * last, else the newest saved expense's method (rows come newest first).
 */
function lastMethod(transactions: { type: string; payment_method?: string | null }[]): string | null {
  try {
    const here = localStorage.getItem(LAST_METHOD_KEY);
    if (here !== null) return here || null;
  } catch {}
  return transactions.find((t) => t.type === "expense")?.payment_method ?? null;
}
const rememberMethod = (method: string | null) => {
  try {
    setPref(LAST_METHOD_KEY, method ?? "");
  } catch {}
};
/** "Which card" starts on the card this user picked last on this device (handoff v4 §1). */
const lastCardKey = (userId: string) => `sf-last-card:${userId}`;
function lastCard(userId: string) {
  try {
    return localStorage.getItem(lastCardKey(userId));
  } catch {
    return null;
  }
}

export default function ExpenseDialog({
  ctx,
  prefill,
  onClose,
  onSaved,
  onSwitch,
}: {
  ctx: PopupContext;
  prefill: ExpensePrefill;
  onClose: () => void;
  /** Called once the expense is saved (after onClose). */
  onSaved?: () => void;
  /** Opened from Add: the sheet shows Expense | Income tabs; switching passes the typed amount. */
  onSwitch?: (typed: string) => void;
}) {
  const { model, today, period } = ctx;
  const keyboardOpen = useKeyboardInset() > 0;
  const dragScroll = useDragScroll<HTMLDivElement>();
  const item = prefill.itemId ? ctx.recurringItems.find((r) => r.id === prefill.itemId) : undefined;
  // A split recurring item (handoff v8 §1.7): you check its split ("me"), or it's someone else's
  // bill and your share goes on what you owe them ("them": no method, nothing else to split).
  const itemSplit = item ? splitFor(item.split, cycleKeyFor(today, ctx.schedule)) : null;
  const itemThem = itemSplit?.dir === "them";
  const liveCards = ctx.cards.filter((c) => !c.archived_at);
  const startCard = [item?.card_id, lastCard(ctx.userId)].find((id) => liveCards.some((c) => c.id === id));
  const [cardMissing, setCardMissing] = useState(false);
  const { form, set, dirty, error, setError, busy, save } = usePopupForm({
    amount: item ? toField(Number(item.amount)) : (prefill.typed ?? (prefill.amount ? toField(prefill.amount) : "")),
    categoryId: item?.category_id ?? prefill.categoryId ?? "",
    date: prefill.date ?? today,
    note: item?.name ?? prefill.note ?? "",
    payee: prefill.payee ?? "",
    method: (itemThem
      ? null
      : item
        ? (item.payment_method ?? DEFAULT_PAYMENT_METHOD)
        : prefill.method !== undefined
          ? (prefill.method ?? DEFAULT_PAYMENT_METHOD)
          : (lastMethod(ctx.transactions) ?? DEFAULT_PAYMENT_METHOD)) as PaymentMethod | null,
    goal: prefill.fromGoal ?? null,
    repeat: !!prefill.repeat && !item,
    day: "",
    itemId: (item?.id ?? null) as string | null,
    cardId:
      (liveCards.some((c) => c.id === prefill.cardId) ? prefill.cardId : null) ?? startCard ?? liveCards[0]?.id ?? null,
    /** Split across categories (handoff v4 §7): rows of category and typed amount; null = one category. */
    split: null as Array<{ categoryId: string; amount: string }> | null,
    /** Others owe me part of this (handoff update): chips start with everyone who owes you now. */
    owe: itemSplit?.dir === "me",
    other: false,
    payer: "",
    payerSplit: splitFrom(),
    people: [
      ...new Set([
        ...(ctx.people ?? []).map((p) => p.name),
        ...(itemSplit?.dir === "me" ? itemSplit.people : []),
        ...owedBy(EVERYDAY as unknown as Trip, ctx.transactions)
          .filter((p) => p.left > 0)
          .map((p) => p.name),
      ]),
    ],
    owed:
      item && itemSplit?.dir === "me"
        ? splitFrom({
            amount: Number(item.amount),
            shares: itemSplit.shares,
            split_mode: itemSplit.mode ?? "equal",
            split_ratios: itemSplit.ratios ?? null,
          })
        : splitFrom(),
  });
  // Typed in any supported currency; saved in the base currency at this cycle's rate.
  const fx = useForeign(period.startStr, null, prefill.currency);
  const typed = fx.toBase(form.amount);
  const amount = typed.amount;
  // Cash with an INR base is whole rupees: Log stays off while the amount has paise.
  const cashPaise = !form.other && form.method === "cash" && notWhole(amount);
  const cat = form.categoryId ? model.byId.get(form.categoryId) : undefined;
  // Not for repeating entries: those keep one category.
  const canSplit = !form.itemId && !form.repeat && !form.other;
  const goal = form.goal;
  // A category split and a people split don't mix (the database keeps one per entry).
  const oweOn = form.owe && !goal && !form.split && !form.other;
  const external = payerSplitDetails(form.payerSplit, amount);
  const owed = splitState(form.owed, amount);
  const shares = oweOn ? owed.sp.shares : null;
  // Only your share counts toward safe to spend and the category (decision H).
  const counted = form.other ? external.mine : oweOn ? Math.max(0, owed.sp.mine) : amount;
  const splitOn = canSplit && !!form.split;
  const parts = splitOn ? form.split!.map((r) => ({ category_id: r.categoryId, amount: paise(r.amount) })) : [];
  const splitLeft = amount - parts.reduce((t, x) => t + x.amount, 0);
  const putPart = (i: number, p: Partial<{ categoryId: string; amount: string }>) =>
    set({ split: form.split!.map((r, j) => (j === i ? { ...r, ...p } : r)) });
  const spent = (c: Category) => model.spentByCat.get(c.id) ?? 0;

  // Preview of the result.
  let preview: PreviewProps;
  if (goal) {
    preview = {
      label: "Safe to spend stays",
      value: inr(model.safe),
      line:
        amount > 0 && amount < goal.held
          ? `${inr(goal.held - amount)} stays in ${goal.name}.`
          : `Paid from ${goal.name}.`,
    };
  } else if (amount > 0) {
    const after = ctx.previewSafe([
      {
        type: "expense",
        amount,
        date: form.date,
        category_id: (splitOn ? parts[0]?.category_id : form.categoryId) || null,
        split: splitOn && splitLeft === 0 ? parts : null,
        shares,
        ...(form.other && { paid_by: form.payer, my_share: external.mine }),
      },
    ]);
    preview = safeAfterPreview(after, model.safe, period.daysRemaining, model.savingsTarget, "After this");
    if (!splitOn && cat?.type === "flexible" && Number(cat.monthly_limit) > 0) {
      const limit = Number(cat.monthly_limit),
        b4 = spent(cat),
        aft = b4 + counted;
      if (aft > limit)
        preview.notes!.unshift({
          text: `Takes ${cat.name} ${inr(aft - limit)} over its monthly limit.`,
          tone: "danger",
        });
      else if (aft / limit >= 0.8 && b4 / limit < 0.8)
        preview.notes!.unshift({
          text: `Brings ${cat.name} to ${Math.round((aft / limit) * 100)}% of its limit.`,
          tone: "warn",
        });
    }
    if (!splitOn && cat?.type === "fixed" && spent(cat) + counted <= Number(cat.monthly_limit)) {
      preview = {
        ...preview,
        label: "Paid from reserved bills",
        sub: `${inr(Number(cat.monthly_limit) - spent(cat))} was set aside`,
      };
    }
  } else {
    preview = {
      label: "Safe to spend now",
      value: inr(model.safe),
      line: `${inr(Math.max(0, model.safe) / period.daysRemaining)} a day for ${period.daysRemaining} days`,
    };
  }

  const submit = () => {
    if (!fx.rateOk) return setError("Enter the exchange rate for this cycle.");
    if (amount <= 0) return setError(`Enter an amount above ${inr(0)}.`);
    if (form.other && (!form.payer || external.problem))
      return setError(!form.payer ? "Pick who paid." : external.problem);
    if (cashPaise) return setError(CASH_WHOLE);
    if (splitOn) {
      const problem = splitProblem(parts, amount, inr);
      if (problem) return setError(problem);
    } else if (!form.categoryId) return setError("Pick a category.");
    if (oweOn && owed.problem) return setError(owed.problem);
    const owedCols = {
      shares,
      split_mode: shares ? form.owed.smode : null,
      split_ratios:
        shares && form.owed.smode === "ratio"
          ? Object.fromEntries(form.owed.dests.map((k) => [k, parseFloat(form.owed.ratios?.[k] ?? "1") || 0]))
          : null,
    };
    const newSplit: RecSplit | null = shares && {
      dir: "me",
      mode: form.owed.smode,
      ratios: owedCols.split_ratios,
      people: Object.keys(shares),
      shares,
      mine: Math.max(0, owed.sp.mine),
      start: cycleKeyFor(form.date, ctx.schedule),
    };
    const day = form.day ? +form.day : null;
    if (form.repeat && day !== null && !(day >= 1 && day <= 28))
      return setError("Pick a day from 1 to 28, or leave it blank.");
    if (form.date < ctx.earliest || form.date > today)
      return setError("Pick a date from last cycle’s first day up to today.");
    if (goal && amount > goal.held)
      return setError(`That’s more than the ${inr(goal.held)} in ${goal.name}. Lower the amount or remove the goal.`);
    const names = parts.map((x) => model.byId.get(x.category_id)?.name ?? "");
    const draft = prefill.draft;
    const note = form.note.trim() || (draft ? null : splitOn ? names.join(" + ") : cat!.name);
    const payee = form.payee.trim() || null;
    const supabase = createClient();
    const viaRecurring = !!form.itemId || form.repeat;
    // Card spend always names its card (handoff v5 §2; the database refuses it otherwise).
    const card_id = form.method === "credit_card" ? form.cardId : null;
    if (!form.other && form.method === "credit_card" && !card_id) return setCardMissing(true);

    save(
      async () => {
        if (form.other)
          return supabase.rpc("save_payer_expense", {
            p_id: null,
            p_trip: null,
            p: {
              amount,
              date: form.date,
              category_id: form.categoryId,
              note,
              payee,
              paid_by: form.payer,
              my_share: external.mine,
              payer_split: external.details,
              ...typed.original,
            },
          });
        if (goal) {
          // One commit: the expense and the goal giving up the money.
          return supabase.rpc("use_goal", {
            p_goal_id: goal.id,
            p_expense: {
              amount,
              date: form.date,
              category_id: splitOn ? parts[0].category_id : form.categoryId,
              split: splitOn ? parts : null,
              note,
              payee,
              payment_method: form.method,
              card_id,
              ...typed.original,
            },
          });
        }
        if (!viaRecurring) {
          return supabase
            .from("transactions")
            .insert({
              user_id: ctx.userId,
              type: "expense",
              amount,
              date: form.date,
              category_id: splitOn ? parts[0].category_id : form.categoryId,
              split: splitOn ? parts : null,
              note,
              payee,
              payment_method: form.method,
              card_id,
              ...typed.original,
              ...owedCols,
              // Logged from a bank SMS: a second copy of the same SMS is then a duplicate.
              ...(draft && { source: "sms", external_id: `sms:${draft.key}` }),
            })
            .select("id")
            .single()
            .then((r) => ({ error: r.error, data: r.data?.id }));
        }
        const r = await supabase.rpc("record_entry_with_recurring", {
          p_type: "expense",
          p_amount: amount,
          p_date: form.date,
          p_category_id: form.categoryId,
          p_note: note,
          p_item_id: form.itemId,
          p_make_recurring: !form.itemId,
          p_day: form.itemId ? null : day,
          p_cycle_key: cycleKeyFor(form.date, ctx.schedule),
          // Someone else's bill: the item's split makes it theirs (paid_by). Otherwise the
          // shares shown here ({} = not split this time).
          p_shares: itemThem ? null : (shares ?? {}),
          // Repeat with Others owe me: the new item is split the same way every month (§1.6).
          p_split: !form.itemId && shares ? newSplit : null,
        });
        // The recurring path doesn't take these; set them on the new entry. With an item, the
        // method shown here (its default, changed or cleared) replaces the one the database copied.
        // An expense someone else paid has no method.
        if (!r.error && !itemThem && (payee || form.method || form.itemId || fx.foreign || shares)) {
          const u = await supabase
            .from("transactions")
            .update({
              payee,
              payment_method: form.method,
              card_id,
              ...(fx.foreign && typed.original),
              ...owedCols,
            })
            .eq("id", r.data);
          if (u.error) return { error: u.error, data: r.data };
        }
        // A new repeating item keeps how it was paid, so later entries post the same way.
        if (!r.error && !form.itemId && form.method) {
          const { data: row } = await supabase.from("transactions").select("external_id").eq("id", r.data).single();
          const newItem = row?.external_id?.split(":")[1];
          if (newItem) {
            const u = await supabase
              .from("recurring_items")
              .update({ payment_method: form.method, card_id })
              .eq("id", newItem);
            if (u.error) return { error: u.error, data: r.data };
          }
        }
        return r;
      },
      async (txId) => {
        if (draft && typeof txId === "string")
          await supabase.rpc("log_bank_draft", { p_draft: draft.id, p_transaction: txId });
        rememberMethod(form.method);
        if (card_id)
          try {
            setPref(lastCardKey(ctx.userId), card_id);
          } catch {}
        onClose();
        onSaved?.();
        if (form.other)
          return ctx.saved(`Logged your ${inr(external.mine)} share · you owe ${form.payer}`, () =>
            supabase.rpc("bulk_delete", { p_ids: [txId as string] }),
          );
        const madeRule = form.repeat && !form.itemId;
        if (goal)
          return ctx.saved(`Paid ${inr(amount)} from ${goal.name} · safe to spend unchanged`, () =>
            supabase.from("transactions").delete().eq("id", txId),
          );
        const back = shares ? Object.values(shares).reduce((a, b) => a + b, 0) : 0;
        if (itemThem && itemSplit)
          return ctx.saved(
            `Your ${inr(itemSplit.mine)} for ${item!.name} is added to what you owe ${itemSplit.people[0]}.`,
            () => supabase.from("transactions").delete().eq("id", txId),
          );
        await ctx.saved(
          `Logged ${inr(amount)} ${splitOn ? `across ${parts.length} categories` : `to ${cat!.name}`}${back ? ` · ${inr(back)} to get back` : ""}${madeRule ? (day ? ` · due on day ${day}` : " · suggested monthly") : ""}`,
          async () => {
            const { data: row } = await supabase.from("transactions").select("external_id").eq("id", txId).single();
            const del = await supabase.from("transactions").delete().eq("id", txId);
            // Undo puts a bank SMS draft back in the list.
            if (!del.error && draft)
              await supabase
                .from("bank_drafts")
                .update({ status: "new", transaction_id: null, done_at: null })
                .eq("id", draft.id);
            // Undo also removes a schedule this entry created.
            const itemId = madeRule ? row?.external_id?.split(":")[1] : null;
            if (!del.error && itemId) return supabase.from("recurring_items").delete().eq("id", itemId);
            return del;
          },
        );
      },
    );
  };

  const tile = (c: Category) => {
    const sel = form.categoryId === c.id,
      s = spent(c),
      limit = Number(c.monthly_limit);
    const sub =
      c.type === "fixed"
        ? s >= limit
          ? "Paid"
          : `${inr(limit - s)} due`
        : !limit
          ? "No limit"
          : s > limit
            ? `${inr(s - limit)} over`
            : `${inr(limit - s)} left`;
    const subColor =
      c.type === "flexible" && limit && s > limit
        ? "var(--danger)"
        : c.type === "flexible" && limit && s / limit >= 0.8
          ? "var(--warn)"
          : "var(--muted)";
    return (
      <button
        key={c.id}
        type="button"
        aria-pressed={sel}
        onClick={() => set({ categoryId: c.id })}
        className="flex min-h-[54px] cursor-pointer flex-col items-start justify-center gap-px rounded-xl border px-3 py-2 text-left transition-[border-color,background,transform] duration-200 active:scale-[.97]"
        style={{
          borderColor: sel ? "var(--lime)" : "var(--line)",
          background: sel ? "var(--lime-soft)" : "transparent",
          boxShadow: sel ? "inset 0 0 0 1px var(--lime)" : "none",
        }}
      >
        <span className="text-sm leading-[1.25] font-semibold">{c.name}</span>
        <span className="tabular text-xs" style={{ color: subColor }}>
          {sub}
        </span>
      </button>
    );
  };
  const grid = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,132px),1fr))] gap-1.5";
  const catInfo = !cat
    ? "Pick one"
    : cat.type === "flexible"
      ? Number(cat.monthly_limit)
        ? `${inr(spent(cat))} of ${inr(Number(cat.monthly_limit))} used`
        : "No limit set"
      : `${inr(spent(cat))} of ${inr(Number(cat.monthly_limit))} paid`;

  return (
    <Dialog
      open
      main
      onClose={onClose}
      eyebrow={`Day ${period.daysElapsed} of ${period.totalDays} · ${inr(model.safe)} safe to spend`}
      title="Log expense"
      size="lg"
      dirty={dirty}
      error={error ?? (cashPaise ? CASH_WHOLE : null)}
      onSubmit={submit}
      busy={busy}
      disabled={cashPaise}
      submitLabel={
        busy ? "Saving…" : error === SAVE_FAILED ? "Try again" : amount > 0 ? `Log ${inr(amount)}` : "Log expense"
      }
      sheetHeader={onSwitch && <AddTabs current="expense" onSwitch={() => onSwitch(form.amount)} />}
    >
      {goal && (
        <div className="flex items-start gap-3 rounded-[14px] border border-lime bg-lime-soft px-3.5 py-3">
          <Target size={18} aria-hidden className="mt-0.5 flex-none text-lime-text" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="tabular text-sm font-semibold">
              Paid from {goal.name} · {inr(goal.held)} in it
            </span>
            <span className="text-[13px] text-ink-2">Comes out of the goal, not your safe to spend.</span>
          </div>
          <button
            type="button"
            onClick={() => set({ goal: null })}
            className="flex-none cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-ink-2 underline underline-offset-2"
          >
            Don’t use goal
          </button>
        </div>
      )}
      {itemSplit && (
        <span role="status" className="text-[13px] font-semibold text-pretty text-ink-2">
          {itemThem
            ? `${itemSplit.people[0]} pays the bill. Your ${inr(itemSplit.mine)} is added to what you owe ${itemSplit.people[0]} and counts against safe to spend.`
            : "This bill is split every month. Check the amount and the split before saving."}
        </span>
      )}
      <AmountField
        id="ex-amt"
        value={form.amount}
        onChange={(v) => set({ amount: v })}
        currency={fx.currency}
        chip={<CurrencyChip currency={fx.currency} open={fx.listOpen} onToggle={() => fx.setListOpen(!fx.listOpen)} />}
      >
        {fx.listOpen && (
          <CurrencyList
            value={fx.currency}
            onPick={(c) => {
              fx.setCurrency(c);
              set({ amount: "" }); // what was typed meant the old currency
            }}
            onClose={() => fx.setListOpen(false)}
          />
        )}
        <RateLine fx={fx} typed={form.amount} cycleStart={period.startStr} ownRate id="ex" />
        {/* Quick amounts are in the base currency, so they hide for a foreign one. */}
        <div className={fx.foreign ? "hidden" : "flex flex-wrap gap-1.5"}>
          {QUICK.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => set({ amount: String(Math.round(((parseFloat(form.amount) || 0) + q) * 100) / 100) })}
              className="tabular h-[34px] cursor-pointer rounded-full border border-line bg-transparent px-3 text-[13px] font-semibold text-ink-2 transition-[border-color,color,transform] hover:border-ink-2 hover:text-ink active:scale-[.94]"
            >
              +{showTyped(String(q))}
            </button>
          ))}
          {form.amount && (
            <button
              type="button"
              onClick={() => set({ amount: "" })}
              className="h-[34px] cursor-pointer border-0 bg-transparent px-2.5 text-[13px] text-muted hover:text-ink"
            >
              Clear
            </button>
          )}
        </div>
      </AmountField>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span className="eyebrow">Category</span>
          <span className="tabular text-[13px] text-muted">{catInfo}</span>
        </div>
        {/* Phones: one swipeable row of 44px chips, flexible first; the dot shows the type. */}
        <div
          role="group"
          aria-label="Category"
          {...dragScroll}
          className="-mx-[26px] hidden gap-1.5 overflow-x-auto px-[26px] pt-0.5 pb-1 [scrollbar-width:none] max-[720px]:flex max-[640px]:-mx-[18px] max-[640px]:px-[18px] [&::-webkit-scrollbar]:hidden"
        >
          {[...model.flex, ...model.fixed].map((c) => {
            const sel = form.categoryId === c.id;
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={sel}
                onClick={() => set({ categoryId: c.id })}
                className="flex h-11 flex-none cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-semibold whitespace-nowrap transition-[border-color,background] duration-200 active:scale-[.96]"
                style={{
                  borderColor: sel ? "var(--lime)" : "var(--line)",
                  background: sel ? "var(--lime-soft)" : "transparent",
                  boxShadow: sel ? "inset 0 0 0 1px var(--lime)" : "none",
                }}
              >
                <span
                  aria-hidden
                  className="h-[7px] w-[7px] rounded-full"
                  style={{ background: c.type === "fixed" ? "var(--fixed)" : "var(--flex)" }}
                />
                {c.name}
              </button>
            );
          })}
        </div>
        <div className="flex flex-col gap-3 max-[720px]:hidden">
          <span className="font-serif text-[17px] text-ink-2 italic">Flexible</span>
          <div className={grid}>{model.flex.map(tile)}</div>
          <span className="pt-1 font-serif text-[17px] text-ink-2 italic">Fixed bills</span>
          <div className={grid}>{model.fixed.map(tile)}</div>
        </div>
        {canSplit && !splitOn && !oweOn && (
          <button
            type="button"
            onClick={() =>
              set({
                split: [
                  { categoryId: form.categoryId, amount: "" },
                  { categoryId: "", amount: "" },
                ],
              })
            }
            className="flex h-10 cursor-pointer items-center gap-2 self-start rounded-full border border-dashed border-line-2 bg-transparent px-4 text-[13px] font-semibold hover:border-ink-2"
          >
            <Split size={14} aria-hidden />
            Split across categories
          </button>
        )}
      </div>
      {splitOn && (
        <div
          role="group"
          aria-labelledby="ex-split-l"
          className="flex flex-col gap-2.5 rounded-[14px] border border-line-2 bg-tile-2 p-3.5"
        >
          <div className="flex items-center justify-between gap-3">
            <span id="ex-split-l" className="text-sm font-semibold">
              Split this expense
            </span>
            <button
              type="button"
              onClick={() => set({ split: null })}
              className="cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-ink-2 underline underline-offset-2"
            >
              Don’t split
            </button>
          </div>
          {form.split!.map((r, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select
                aria-label={`Part ${i + 1} category`}
                value={r.categoryId}
                onChange={(e) => putPart(i, { categoryId: e.target.value })}
                className={`${FIELD} h-11 min-w-0 flex-[2_1_160px]`}
              >
                <option value="">Pick a category</option>
                {[...model.flex, ...model.fixed]
                  .filter((c) => c.id === r.categoryId || !form.split!.some((x) => x.categoryId === c.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
              <span className="flex h-11 min-w-0 flex-[1_1_120px] items-center gap-1 rounded-xl border border-line-2 bg-tile px-3 focus-within:border-lime">
                <span className="text-muted">{currencySymbol()}</span>
                <input
                  inputMode="decimal"
                  aria-label={`Part ${i + 1} amount`}
                  placeholder="0"
                  value={showTyped(r.amount)}
                  onChange={(e) => putPart(i, { amount: cleanAmount(e.target.value) })}
                  className="tabular min-w-0 flex-1 border-0 bg-transparent text-right text-[15px] font-semibold text-ink outline-none focus-visible:outline-none"
                />
              </span>
              <button
                type="button"
                onClick={() => set({ split: form.split!.filter((_, j) => j !== i) })}
                disabled={form.split!.length <= 2}
                aria-label={`Remove part ${i + 1}`}
                className="flex h-9 w-9 flex-none cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-ink-2 hover:bg-tile disabled:cursor-default disabled:opacity-35"
              >
                <X size={14} aria-hidden />
              </button>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
            {form.split!.length < 5 ? (
              <button
                type="button"
                onClick={() => set({ split: [...form.split!, { categoryId: "", amount: "" }] })}
                className="h-9 cursor-pointer rounded-full border border-dashed border-line-2 bg-transparent px-3.5 text-[13px] font-semibold hover:border-ink-2"
              >
                + Add category
              </button>
            ) : (
              <span />
            )}
            <span
              role="status"
              aria-live="polite"
              className="tabular text-[13px] font-semibold"
              style={{
                color:
                  amount <= 0
                    ? "var(--muted)"
                    : splitLeft === 0
                      ? "var(--lime-text)"
                      : splitLeft > 0
                        ? "var(--ink-2)"
                        : "var(--danger)",
              }}
            >
              {amount <= 0
                ? "Enter the total first"
                : splitLeft === 0
                  ? "Adds up to the total"
                  : splitLeft > 0
                    ? `${inr(splitLeft)} left to assign`
                    : `${inr(-splitLeft)} over the total`}
            </span>
          </div>
        </div>
      )}

      {!form.itemId && !goal && !prefill.draft && !prefill.repeat && (
        <WhoPaid
          other={form.other}
          onChange={(other) => set({ other, ...(other && { repeat: false, split: null }) })}
        />
      )}
      {form.other && (
        <PaidBySplit
          id="ex-external"
          amount={amount}
          payer={form.payer}
          value={form.payerSplit}
          people={form.people}
          onChange={(p) =>
            set({
              ...(p.payer && { payer: p.payer }),
              ...(p.people && { people: p.people }),
              ...(p.value && { payerSplit: p.value }),
            })
          }
        />
      )}
      {!itemThem && !form.other && (
        <MethodPicker
          id="ex-method"
          value={form.method}
          required
          onChange={(method) => set({ method })}
          hint="Defaults to your last method, or Other."
        />
      )}
      {!form.other && form.method === "credit_card" && (
        <CardBox
          ctx={ctx}
          id="ex-card"
          where="expense"
          value={form.cardId}
          onChange={(cardId) => set({ cardId })}
          missing={cardMissing}
        />
      )}
      {!form.other && form.method === "cash" && ctx.cash && (
        <CashBox now={ctx.cash.now} low={ctx.cash.low} amount={amount} />
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-3.5">
        <DateField ctx={ctx} id="ex-date" label="Date" value={form.date} onChange={(date) => set({ date })} />
        <Labeled id="ex-note" label="Note" optional>
          <input
            id="ex-note"
            type="text"
            placeholder="Swiggy lunch, fuel"
            value={form.note}
            onChange={(e) => set({ note: e.target.value })}
            className={FIELD}
          />
        </Labeled>
        <Labeled id="ex-payee" label="Payee" optional>
          <input
            id="ex-payee"
            type="text"
            maxLength={120}
            placeholder="Swiggy, DMart"
            value={form.payee}
            onChange={(e) => set({ payee: e.target.value })}
            className={FIELD}
          />
        </Labeled>
      </div>

      {!goal && !splitOn && !itemThem && !form.other && (
        <SwitchRow
          title="Others owe me part of this"
          sub="Only your share counts toward your budget"
          on={form.owe}
          onToggle={() => set({ owe: !form.owe })}
        >
          <PeopleSplit
            id="ex-owe"
            amount={amount}
            people={form.people}
            value={form.owed}
            onChange={(c) => set({ ...(c.people && { people: c.people }), ...(c.value && { owed: c.value }) })}
          />
        </SwitchRow>
      )}
      {!form.itemId && !goal && !form.other && (
        <SwitchRow
          title="Repeat every month"
          sub="Rent, subscriptions, EMIs"
          on={form.repeat}
          onToggle={() => set({ repeat: !form.repeat })}
        >
          <DueDayField id="ex-day" value={form.day} onChange={(v) => set({ day: v })} />
          {oweOn && (
            <span className="mt-2.5 block text-[13px] text-pretty text-muted">
              It’ll be split the same way every month. Their share shows on People each time it’s recorded.
            </span>
          )}
        </SwitchRow>
      )}
      <Preview {...preview} />
    </Dialog>
  );
}
