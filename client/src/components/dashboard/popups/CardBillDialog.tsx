"use client";

// "Card bill paid" records a transfer from the account to the card. The bank and card balances
// change together, while the budget continues to use the purchase entries.

import { ShieldCheck } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { formatTrimmed, inr } from "@/lib/money.mjs";
import { cardsSummary } from "@/lib/cards.mjs";
import Dialog from "../../ui/Dialog";
import { cardTone, owedText, type CardState } from "../CardBills";
import { shortDate } from "@/lib/cycle.mjs";
import type { PopupContext } from "./context";
import { AmountField, DateField, FIELD, Labeled, paise, Preview, SAVE_FAILED, toField, usePopupForm } from "./parts";

export default function CardBillDialog({
  ctx,
  cardId,
  onClose,
}: {
  ctx: PopupContext;
  /** The card tapped; else the most urgent one. */
  cardId?: string | null;
  onClose: () => void;
}) {
  const { today, period, model } = ctx;
  const { cards, urgent } = cardsSummary(ctx.cards, ctx.transactions, today);
  const first = cards.find((c) => c.id === cardId) ?? urgent ?? cards[0];
  // Quick picks (handoff v4.1 A): this bill when there is one, else the full balance.
  const pickFor = (c?: CardState) =>
    !c || c.owed <= 0
      ? { pick: "other", amount: "" }
      : c.statement > 0
        ? { pick: "bill", amount: toField(c.statement) }
        : { pick: "full", amount: toField(c.owed) };
  const { form, set, dirty, error, setError, busy, save } = usePopupForm({
    cardId: first?.id ?? "",
    ...pickFor(first),
    date: today,
    note: "",
  });
  const card = cards.find((c) => c.id === form.cardId);
  const amount = paise(form.amount);
  if (!card) return null;
  const bankAfter = amount > 0 ? ctx.bankBalance?.([{ type: "card_payment", amount, date: form.date }]) : null;
  const picks = [
    ["bill", "This bill", card.statement, card.statement <= 0],
    ["full", "Full balance", card.owed, card.owed <= 0],
    ["other", "Other", null, false],
  ] as const;
  const note =
    amount <= 0
      ? null
      : card.owed > 0 && amount === card.owed
        ? { text: `Clears ${card.name}.` }
        : amount > card.owed
          ? { text: `${inr(amount - Math.max(0, card.owed))} becomes credit on ${card.name}.` }
          : card.statement > 0 && amount === card.statement
            ? { text: `Clears this bill. ${inr(card.sinceStatement)} since the statement goes on the next one.` }
            : card.statement > 0 && amount < card.statement
              ? { text: `${inr(card.statement - amount)} of this bill is still to clear.`, warn: true }
              : { text: `${inr(card.owed - amount)} still owed on ${card.name} after this.` };

  const submit = () => {
    if (amount <= 0) return setError(`Enter an amount above ${inr(0)}.`);
    if (form.date > today) return setError("Pick a date up to today.");
    const supabase = createClient();
    save(
      () =>
        supabase
          .from("transactions")
          .insert({
            user_id: ctx.userId,
            type: "card_payment",
            card_id: card.id,
            amount,
            date: form.date,
            note: form.note.trim().slice(0, 120) || null,
          })
          .select("id")
          .single()
          .then((r) => ({ error: r.error, data: r.data?.id })),
      async (txId) => {
        onClose();
        await ctx.saved(`${card.name} bill paid · ${inr(amount)}`, () =>
          supabase
            .from("transactions")
            .delete()
            .eq("id", txId as string),
        );
      },
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={`${card.name} · ${card.owed > 0 ? `this bill ${inr(card.statement)} · ${inr(card.owed)} owed` : card.owed < 0 ? `${inr(-card.owed)} in credit` : "nothing owed"}`}
      title="Card bill paid"
      dirty={dirty}
      error={error}
      onSubmit={submit}
      busy={busy}
      submitLabel={
        busy
          ? "Saving…"
          : error === SAVE_FAILED
            ? "Try again"
            : amount > 0
              ? `Mark ${inr(amount)} paid`
              : "Mark as paid"
      }
    >
      {cards.length > 1 && (
        <div className="flex flex-col gap-2">
          <span id="pc-card-l" className="eyebrow">
            Card
          </span>
          <div
            role="radiogroup"
            aria-labelledby="pc-card-l"
            className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-2"
          >
            {cards.map((c) => {
              const on = c.id === card.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => set({ cardId: c.id, ...pickFor(c) })}
                  className="flex min-w-0 cursor-pointer flex-col gap-0.5 rounded-xl border px-3.5 py-3 text-left transition-[border-color,background] duration-200"
                  style={{
                    borderColor: on ? "var(--lime)" : "var(--line)",
                    background: on ? "var(--lime-soft)" : "transparent",
                    boxShadow: on ? "inset 0 0 0 1px var(--lime)" : "none",
                  }}
                >
                  <span className="truncate text-sm font-semibold">{c.name}</span>
                  <span
                    className="tabular text-[13px]"
                    style={{ color: c.status === "overdue" || c.status === "soon" ? cardTone(c) : "var(--muted)" }}
                  >
                    {c.owed > 0
                      ? c.statement > 0
                        ? `${inr(c.statement)} · due ${shortDate(c.dueDate).toLowerCase()}`
                        : "Nothing due yet"
                      : c.owed < 0
                        ? owedText(c)
                        : "Nothing owed"}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <AmountField id="pc-amt" value={form.amount} onChange={(v) => set({ amount: v, pick: "other" })}>
        {card.owed > 0 && (
          <div role="radiogroup" aria-label="How much" className="grid grid-cols-3 gap-2">
            {picks.map(([k, label, value, off]) => {
              const on = form.pick === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={off}
                  onClick={() => {
                    set({ pick: k, amount: value === null ? "" : toField(value) });
                    if (value === null) document.getElementById("pc-amt")?.focus();
                  }}
                  className="flex min-w-0 cursor-pointer flex-col gap-0.5 rounded-xl border px-3 py-2.5 text-left transition-[border-color,background] duration-200 disabled:cursor-not-allowed disabled:opacity-45"
                  style={{
                    borderColor: on ? "var(--lime)" : "var(--line)",
                    background: on ? "var(--lime-soft)" : "transparent",
                    boxShadow: on ? "inset 0 0 0 1px var(--lime)" : "none",
                  }}
                >
                  <span className="truncate text-[13px] font-semibold">{label}</span>
                  {value !== null && <span className="tabular truncate text-xs text-muted">{inr(value)}</span>}
                </button>
              );
            })}
          </div>
        )}
        {note && (
          <p
            role="status"
            aria-live="polite"
            className="tabular m-0 text-sm font-semibold text-pretty"
            style={{ color: note.warn ? "var(--warn)" : "var(--ink-2)" }}
          >
            {note.text}
          </p>
        )}
      </AmountField>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] gap-3.5">
        <DateField
          ctx={ctx}
          id="pc-date"
          label="Date paid"
          value={form.date}
          onChange={(date) => set({ date })}
          hint={false}
        />
        <Labeled id="pc-note" label="Note" optional>
          <input
            id="pc-note"
            type="text"
            maxLength={120}
            placeholder="Paid from savings account"
            value={form.note}
            onChange={(e) => set({ note: e.target.value })}
            className={FIELD}
          />
        </Labeled>
      </div>

      <div className="flex items-start gap-2.5 rounded-xl border border-line px-3.5 py-3 text-[13px] text-pretty text-ink-2">
        <ShieldCheck size={16} aria-hidden className="mt-px flex-none text-lime-text" />
        <span>
          A bill payment records money leaving your account and reduces what you owe. Safe to spend stays the same.
        </span>
      </div>
      <Preview
        label="Safe to spend"
        value={inr(model.safe)}
        line="stays the same"
        sub={
          bankAfter == null
            ? `${period.daysRemaining} days to payday`
            : `Account balance after payment ${formatTrimmed(bankAfter)}`
        }
      />
    </Dialog>
  );
}
