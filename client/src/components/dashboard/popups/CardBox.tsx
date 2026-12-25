"use client";

// "Which card" for credit-card spend (handoff v5 §2, Dashboard.dc.html, screenshots 05 and 16):
// always shown when the method is Credit card, each card with what's been spent on it since its
// last bill payment, a New card chip, and the Add a card dialog stacked over the form.

import { useState } from "react";
import { CircleAlert, CreditCard, Plus } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { spentSincePaid } from "@/lib/cards.mjs";
import { shortDate } from "@/lib/cycle.mjs";
import { currencySymbol, inr } from "@/lib/money.mjs";
import { saveCard } from "@/lib/settings.mjs";
import Dialog from "../../ui/Dialog";
import type { PopupContext } from "./context";
import { cleanAmount, FIELD, paise, Switch } from "./parts";

type Where = "expense" | "entry" | "recurring";
const DAYS = [
  ...Array.from({ length: 28 }, (_, i) => ({ v: String(i + 1), l: String(i + 1) })),
  { v: "31", l: "31 (or last day)" },
];
const SELECT = `${FIELD} cursor-pointer px-3`;

/**
 * @param where which form it's in (the dialog's eyebrow and note)
 * @param missing true once a save was tried without a card
 * @param exceptId the entry being edited, left out of the spend figures
 */
export default function CardBox({
  ctx,
  id,
  where,
  value,
  onChange,
  missing,
  exceptId,
  allowAdd = true,
}: {
  ctx: Pick<PopupContext, "cards" | "transactions" | "refreshCards">;
  id: string;
  where: Where;
  value: string | null;
  onChange: (cardId: string) => void;
  missing: boolean;
  exceptId?: string | null;
  allowAdd?: boolean;
}) {
  // Live cards, plus an archived one the entry is already on.
  const cards = ctx.cards.filter((c) => !c.archived_at || c.id === value);
  const [adding, setAdding] = useState(false);
  const errOn = missing && !value;
  const labelId = `${id}-l`;

  return (
    <div
      className="flex flex-col gap-2.5 rounded-[14px] border bg-tile-2 p-3.5"
      style={{ borderColor: errOn ? "var(--danger)" : "transparent" }}
    >
      <span id={labelId} className="eyebrow">
        Which card
      </span>
      {cards.length > 0 ? (
        <>
          <div
            role="radiogroup"
            aria-labelledby={labelId}
            aria-invalid={errOn || undefined}
            className="flex flex-wrap gap-1.5"
          >
            {cards.map((c) => {
              const on = c.id === value;
              const { amount, paidOn } = spentSincePaid(c, ctx.transactions, { exceptId });
              const spent = `${inr(amount)} ${paidOn ? `since paid ${shortDate(paidOn)}` : "spent so far"}`;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  data-card-chip={c.id}
                  aria-checked={on}
                  aria-label={`${c.name}, ${spent}`}
                  onClick={() => onChange(c.id)}
                  className="flex min-h-[52px] cursor-pointer items-center gap-2.5 rounded-2xl border py-1.5 pr-[18px] pl-3.5 text-left text-sm font-semibold text-ink transition-[border-color,background] duration-200"
                  style={{
                    borderColor: on ? "var(--lime)" : "var(--line-2)",
                    background: on ? "var(--lime-soft)" : "transparent",
                  }}
                >
                  <CreditCard size={15} aria-hidden className="flex-none" />
                  <span className="flex flex-col gap-px leading-tight">
                    {c.name}
                    <span
                      className="tabular text-xs font-medium"
                      style={{ color: on ? "var(--ink-2)" : "var(--muted)" }}
                    >
                      {spent}
                    </span>
                  </span>
                </button>
              );
            })}
            {allowAdd && (
              <button
                type="button"
                onClick={() => setAdding(true)}
                aria-haspopup="dialog"
                className="flex h-11 cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-line-2 bg-transparent px-4 text-sm font-semibold text-ink-2 hover:border-ink-2 hover:text-ink"
              >
                <Plus size={14} aria-hidden />
                New card
              </button>
            )}
          </div>
          <span className="text-xs text-pretty text-muted">
            {cards.length === 1
              ? "Your only card, so it’s picked for you. Counts toward its bill."
              : "Under each card: what’s been spent on it since its last bill payment. Defaults to the card you used last."}
          </span>
        </>
      ) : (
        <>
          <div className="flex flex-col gap-0.5">
            <span className="text-[15px] font-semibold">Add the card you paid with</span>
            <span className="text-[13px] text-pretty text-ink-2">
              So this goes on the right card bill. What you’ve typed here stays put.
            </span>
          </div>
          {allowAdd && (
            <button
              type="button"
              onClick={() => setAdding(true)}
              aria-haspopup="dialog"
              className="flex h-11 cursor-pointer items-center gap-2 self-start rounded-full border-0 bg-ink px-[18px] text-sm font-bold text-bg"
            >
              <Plus size={15} aria-hidden />
              Add a new card
            </button>
          )}
        </>
      )}
      {errOn && (
        <span role="alert" className="flex items-center gap-1.5 text-[13px] font-semibold text-danger">
          <CircleAlert size={14} aria-hidden className="flex-none" />
          {cards.length
            ? allowAdd
              ? "Pick the card you paid with, or add it."
              : "Pick the card you paid with."
            : "Add the card you paid with first."}
        </span>
      )}
      <AddCardDialog
        open={adding}
        where={where}
        names={ctx.cards.filter((c) => !c.archived_at).map((c) => c.name)}
        onClose={() => setAdding(false)}
        onAdded={async (cardId) => {
          await ctx.refreshCards();
          onChange(cardId);
          setAdding(false);
          // The new chip takes focus once it's on screen.
          setTimeout(() => document.querySelector<HTMLElement>(`[data-card-chip="${cardId}"]`)?.focus(), 300);
        }}
      />
    </div>
  );
}

/** Add a card, on top of the form that opened it (handoff v5 §2). */
function AddCardDialog({
  open,
  where,
  names,
  onClose,
  onAdded,
}: {
  open: boolean;
  where: Where;
  names: string[];
  onClose: () => void;
  onAdded: (cardId: string) => Promise<void>;
}) {
  const empty = { name: "", stmt: "", due: "", open: "", remind: true };
  const [d, setD] = useState(empty);
  const [err, setErr] = useState<{ text: string; field: "name" | "stmt" | "due" | "" } | null>(null);
  const [busy, setBusy] = useState(false);
  const put = (p: Partial<typeof empty>) => {
    setD({ ...d, ...p });
    setErr(null);
  };
  const close = () => {
    setD(empty);
    setErr(null);
    onClose();
  };
  const bad = (text: string, field: "name" | "stmt" | "due" | "") => {
    setErr({ text, field });
    if (field) document.getElementById(`ac-${field}`)?.focus();
  };
  const save = async () => {
    const name = d.name.trim();
    if (!name) return bad("Give the card a name, like HDFC Millennia.", "name");
    if (names.some((n) => n.trim().toLowerCase() === name.toLowerCase()))
      return bad("You already have a card with that name.", "name");
    if (!d.stmt) return bad("Pick the day your statement closes.", "stmt");
    if (!d.due) return bad("Pick the day the bill is due.", "due");
    setBusy(true);
    const r = await saveCard(createClient(), {
      name,
      statementDay: +d.stmt,
      dueDay: +d.due,
      opening: paise(d.open),
      reminders: d.remind,
    });
    setBusy(false);
    if (r.error || !r.id)
      return bad(r.error?.message ?? "Couldn’t add the card. Check your connection and try again.", "");
    setD(empty);
    await onAdded(r.id);
  };
  const border = (f: string) => ({ borderColor: err?.field === f ? "var(--danger)" : undefined });
  const eyebrow =
    where === "entry"
      ? "Credit card · for this entry"
      : where === "recurring"
        ? "Credit card · for this recurring item"
        : "Credit card · for this expense";

  return (
    <Dialog
      open={open}
      onClose={close}
      eyebrow={eyebrow}
      title="Add a card"
      size="sm"
      onSubmit={() => void save()}
      submitLabel="Add card"
      busy={busy}
      hint=""
      error={err && !err.field ? err.text : undefined}
    >
      <p className="m-0 text-sm text-pretty text-ink-2">
        It’s saved to Settings › Cards too. Your {where === "recurring" ? "recurring item" : where} stays as you left
        it.
      </p>
      <div className="flex flex-col gap-2">
        <label htmlFor="ac-name" className="eyebrow">
          Card name
        </label>
        <input
          id="ac-name"
          type="text"
          maxLength={40}
          autoComplete="off"
          value={d.name}
          onChange={(e) => put({ name: e.target.value })}
          placeholder="HDFC Millennia"
          aria-invalid={err?.field === "name" || undefined}
          aria-describedby="ac-err"
          className={FIELD}
          style={border("name")}
        />
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,160px),1fr))] gap-3.5">
        {(
          [
            ["stmt", "Statement closes", "The day your statement is made"],
            ["due", "Bill due", "Day of the month"],
          ] as const
        ).map(([k, label, help]) => (
          <div key={k} className="flex flex-col gap-2">
            <label htmlFor={`ac-${k}`} className="eyebrow">
              {label}
            </label>
            <select
              id={`ac-${k}`}
              value={d[k]}
              onChange={(e) => put({ [k]: e.target.value })}
              aria-invalid={err?.field === k || undefined}
              aria-describedby={`ac-${k}-h ac-err`}
              className={SELECT}
              style={border(k)}
            >
              <option value="">Day…</option>
              {DAYS.map((x) => (
                <option key={x.v} value={x.v}>
                  {x.l}
                </option>
              ))}
            </select>
            <span id={`ac-${k}-h`} className="text-xs text-muted">
              {help}
            </span>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="ac-open" className="eyebrow">
          Opening balance <span className="font-normal tracking-normal normal-case">· optional</span>
        </label>
        <span className="flex h-12 items-center gap-1.5 rounded-xl border border-line-2 bg-tile-2 px-3.5">
          <span className="text-muted">{currencySymbol()}</span>
          <input
            id="ac-open"
            inputMode="decimal"
            value={d.open}
            onChange={(e) => put({ open: cleanAmount(e.target.value) })}
            placeholder="0"
            aria-describedby="ac-open-h"
            className="tabular min-w-0 flex-1 border-0 bg-transparent text-[15px] text-ink outline-none"
          />
        </span>
        <span id="ac-open-h" className="text-xs text-muted">
          Owed before you started logging
        </span>
      </div>
      <div className="flex items-center gap-4 rounded-[14px] border border-line px-3.5 py-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-semibold">Bill reminders</span>
          <span className="text-[13px] text-muted">3 days before and on the due date</span>
        </div>
        <Switch on={d.remind} onToggle={() => put({ remind: !d.remind })} label="Bill reminders for this card" />
      </div>
      {err?.field && (
        <span id="ac-err" role="alert" className="text-[13px] font-semibold text-danger">
          {err.text}
        </span>
      )}
    </Dialog>
  );
}
