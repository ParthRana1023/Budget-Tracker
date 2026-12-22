"use client";

// Card bills tile (handoff v4 §1, Dashboard.dc.html): what's owed on the user's credit cards,
// most urgent first. The balance spans budget cycles and can include an opening balance.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { inr } from "@/lib/money.mjs";
import { shortDate } from "@/lib/cycle.mjs";
import { cardsSummary, type cardStatus } from "@/lib/cards.mjs";
import type { CreditCard, Tx } from "./types";
import CountUp from "@/components/ui/CountUp";

export type CardState = ReturnType<typeof cardStatus>;

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
/** "Due 18 Dec", or "Was due 5 Dec" once it's overdue. */
export const dueLabel = (c: CardState) => `${c.status === "overdue" ? "Was due" : "Due"} ${shortDate(c.dueDate)}`;
/** The status chip: "Overdue · 4 days", "Due in 2 days", "Due today", "Due 18 Dec", "Nothing due yet", "In credit", "Paid". */
export function cardChip(c: CardState) {
  if (c.status === "overdue") return `Overdue · ${days(-c.daysToDue)}`;
  if (c.status === "soon") return c.daysToDue === 0 ? "Due today" : `Due in ${days(c.daysToDue)}`;
  if (c.status === "due") return dueLabel(c);
  if (c.status === "next") return "Nothing due yet";
  return c.status === "credit" ? "In credit" : "Paid";
}
/** "₹500 due 5 Dec" for the last statement, or "Nothing due yet" (handoff v4.1 A). */
export const billDue = (c: CardState) =>
  c.statement > 0 ? `${inr(c.statement)} due ${shortDate(c.dueDate)}` : "Nothing due yet";
export const cardTone = (c: CardState) =>
  c.status === "overdue"
    ? "var(--danger)"
    : c.status === "soon"
      ? "var(--warn)"
      : c.status === "credit"
        ? "var(--lime-text)"
        : "var(--muted)";
/** "₹1,200" owed, or "₹35 credit". */
export const owedText = (c: CardState) => (c.owed < 0 ? `${inr(-c.owed)} credit` : inr(c.owed));

export default function CardBills({
  cards,
  entries,
  today,
  onPay,
}: {
  cards: CreditCard[];
  /** Entries in today's base. */
  entries: Tx[];
  today: string;
  /** Opens "Card bill paid" for that card, or the most urgent one. */
  onPay: (cardId?: string) => void;
}) {
  const { cards: list, total, urgent } = cardsSummary(cards, entries, today);
  // The card list (or one card's breakdown) opens as an overlay: the tile's height never changes (v8 §1.4).
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", out);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", out);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const top = urgent && urgent.owed > 0 ? urgent : null;
  const multi = list.length > 1;
  const credit = list.reduce((s, c) => s + Math.max(0, -c.owed), 0);
  const tone = top?.status ?? "due";
  const accent = tone === "overdue" ? "var(--danger)" : tone === "soon" ? "var(--warn)" : null;

  const shell = "flex min-w-0 flex-[1_1_300px] flex-col gap-2.5 rounded-[18px] border bg-tile p-[22px]";
  if (!list.length)
    return (
      <section
        aria-labelledby="card-h"
        className={`${shell} border-dashed border-line-2`}
        style={{ animationDelay: ".58s" }}
      >
        <span id="card-h" className="eyebrow">
          Card bill
        </span>
        <span className="font-serif text-[28px] leading-[1.1]">Track your card bill</span>
        <p className="m-0 text-sm text-pretty text-ink-2">See what you owe on each credit card and when it’s due.</p>
        <Link
          href="/settings?s=card"
          className="mt-auto self-start text-[13px] font-semibold text-lime-text hover:text-ink"
        >
          Set up card tracking
        </Link>
      </section>
    );

  const chip = top
    ? multi && top.status !== "next"
      ? top.status === "overdue"
        ? `${top.name} overdue`
        : `Next ${cardChip(top).toLowerCase()}`
      : cardChip(top)
    : credit > 0
      ? "In credit"
      : "All paid";
  const chipColor = top
    ? tone === "due" || tone === "next"
      ? "var(--ink-2)"
      : cardTone(top)
    : credit > 0
      ? "var(--lime-text)"
      : "var(--muted)";
  const one = list[0];
  const dueSoon = list.filter((c) => c.status === "overdue" || c.status === "soon").length;
  const toggleLabel = multi
    ? `${open ? "Hide" : "Show"} ${list.length} cards${dueSoon ? ` · ${dueSoon} due soon` : ""}`
    : open
      ? "Hide breakdown"
      : "How it adds up";

  return (
    <section
      aria-labelledby="card-h"
      className={shell}
      style={{ animationDelay: ".58s", borderColor: (top && accent) || "var(--line)" }}
    >
      <div className="flex items-center justify-between gap-2.5">
        <span
          id="card-h"
          className="eyebrow min-w-0 flex-[1_1_auto] truncate"
          style={{ color: (top && accent) || "var(--muted)" }}
        >
          {multi ? `Card bills · ${list.length} cards` : `Card bill · ${one.name}`}
        </span>
        <span
          className="flex-none rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap"
          style={{ borderColor: chipColor, color: chipColor }}
        >
          {chip}
        </span>
      </div>

      {top ? (
        <>
          <span className="tabular font-serif text-[44px] leading-none text-debt">
            <CountUp text={inr(total)} />
          </span>
          <p className="m-0 text-sm text-pretty text-ink-2">
            Safe to spend sets aside card debt carried into this cycle. New purchases count on their transaction dates.
          </p>
          {!multi &&
            (top.statement > 0 ? (
              <div className="tabular flex flex-col gap-0.5">
                <span className="text-[15px] font-bold" style={{ color: accent ?? "var(--ink)" }}>
                  This bill {inr(top.statement)} · due {shortDate(top.dueDate)}
                </span>
                {top.sinceStatement > 0 && (
                  <span className="text-[13px] text-muted">
                    Since the statement {inr(top.sinceStatement)} · due next time
                  </span>
                )}
              </div>
            ) : (
              <span className="text-[15px] font-bold text-ink-2">
                Nothing due yet · next statement {shortDate(top.nextStatement)}
              </span>
            ))}
          <div ref={box} className="relative flex flex-col">
            <button
              type="button"
              aria-expanded={open}
              aria-controls="card-list"
              onClick={() => setOpen(!open)}
              className="flex min-h-10 cursor-pointer items-center gap-1.5 border-0 border-t border-line bg-transparent p-0 text-left text-[13px] font-semibold text-ink-2 hover:text-ink"
            >
              {toggleLabel}
              <ChevronDown
                size={14}
                aria-hidden
                className="flex-none transition-transform duration-200"
                style={{ transform: `rotate(${open ? 180 : 0}deg)` }}
              />
            </button>
            {open && (
              <div
                id="card-list"
                className="absolute top-11 -right-3 -left-3 z-10 flex max-h-[280px] flex-col overflow-auto rounded-[14px] border border-line-2 bg-tile-2 px-3 py-1 text-sm shadow-[0_16px_40px_rgba(0,0,0,.45)]"
              >
                {multi
                  ? list.map((c) => (
                      <div key={c.id} className="flex items-center gap-2.5 border-t border-line py-[9px]">
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate font-semibold">{c.name}</span>
                          <span
                            className="tabular text-xs font-semibold whitespace-nowrap"
                            style={{
                              color: c.status === "overdue" || c.status === "soon" ? cardTone(c) : "var(--ink-2)",
                            }}
                          >
                            {c.owed > 0 ? billDue(c) : cardChip(c)}
                          </span>
                        </div>
                        <span className="tabular text-[13px] whitespace-nowrap text-muted">
                          {c.owed < 0 ? (
                            owedText(c)
                          ) : (
                            <>
                              <span className={c.owed > 0 ? "text-debt" : undefined}>{inr(c.owed)}</span> owed
                            </>
                          )}
                        </span>
                        {c.owed > 0 && (
                          <button
                            type="button"
                            onClick={() => onPay(c.id)}
                            aria-label={`Mark ${c.name} bill paid`}
                            className="h-8 cursor-pointer rounded-full border border-line-2 bg-transparent px-3 text-xs font-semibold whitespace-nowrap hover:border-ink-2"
                          >
                            Mark paid
                          </button>
                        )}
                      </div>
                    ))
                  : (
                      [
                        ["Opening balance", inr(one.opening)],
                        [
                          `Card spend (${one.spendCount} ${one.spendCount === 1 ? "entry" : "entries"})`,
                          inr(one.spend),
                        ],
                        ["Paid", inr(one.paid)],
                      ] as const
                    ).map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-3 border-t border-line py-[7px] text-[13px]">
                        <span className="text-muted">{k}</span>
                        <span className="tabular text-ink-2">{v}</span>
                      </div>
                    ))}
              </div>
            )}
          </div>
          {tone === "overdue" && (
            <p
              role="status"
              className="m-0 rounded-[10px] bg-danger-soft px-3 py-2.5 text-[13px] font-semibold text-pretty text-danger"
            >
              {top.name} bill of {inr(top.statement)} was due {shortDate(top.dueDate)}. Late fees and interest may
              apply.
            </p>
          )}
          <button
            type="button"
            onClick={() => onPay()}
            className="mt-auto h-[38px] cursor-pointer self-start rounded-full border px-4 text-[13px] font-bold whitespace-nowrap transition-transform active:scale-[.97]"
            style={{
              borderColor: tone === "due" || tone === "next" ? "var(--line-2)" : "transparent",
              background: tone === "overdue" ? "var(--danger)" : tone === "soon" ? "var(--lime)" : "transparent",
              color: tone === "overdue" ? "var(--danger-ink)" : tone === "soon" ? "var(--lime-ink)" : "var(--ink)",
            }}
          >
            Mark bill paid
          </button>
        </>
      ) : (
        <>
          <span className="tabular font-serif text-[32px] leading-[1.1]">
            {credit > 0 ? `${inr(credit)} credit` : "Nothing owed"}
          </span>
          <p className="m-0 text-sm text-pretty text-muted">
            {credit > 0
              ? "You overpaid. It comes off your next card spend."
              : "Card spend you log shows up here, ready for the next statement."}
          </p>
        </>
      )}
    </section>
  );
}
