"use client";

// Notices card (design handoff): recurring items Due and budget warnings. Offline has its own
// banner (design handoff v3, PWA).

import { useEffect, useRef, useState } from "react";
import { inr } from "@/lib/money.mjs";
import { shortDate } from "@/lib/cycle.mjs";
import { PILL_LIME, PILL_LINE, type RecurringItem } from "./types";
import { setPref } from "@/lib/consent.mjs";
import type { useFamilyInvitations } from "../family/useFamilyInvitations";

const HIDDEN_KEY = "sf-notices-hidden";
const ROW = "flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line py-3";
const TAG = "flex-[0_0_108px] text-xs font-bold tracking-[.09em] uppercase";

export type DueRow = { item: RecurringItem; dueDate: string };
export type Warning = { key: string; name: string; level: "80" | "over"; pct: number; spent: number; limit: number };
/** A tagged message with optional actions. */
export type Note = {
  key: string;
  pushRef?: string;
  label: string;
  tone: string;
  text: string;
  /** Keep this notice visible until its action is resolved. */
  persistent?: boolean;
  dismissible?: boolean;
  /** A lime button before Dismiss, e.g. "Review cycle". */
  action?: { label: string; onClick: () => void };
  /** An outline button after it, e.g. "Undo setup". */
  action2?: { label: string; onClick: () => void };
};

export default function Notices({
  due,
  warnings,
  daysLeft,
  today,
  onRecord,
  onSkip,
  onDismiss,
  familyInvitations,
  notes = [],
}: {
  due: DueRow[];
  warnings: Warning[];
  daysLeft: number;
  today: string;
  onRecord: (item: RecurringItem) => void;
  onSkip: (item: RecurringItem) => void;
  onDismiss: (key: string) => void;
  familyInvitations: ReturnType<typeof useFamilyInvitations>;
  notes?: Note[];
}) {
  const [open, setOpen] = useState(true);
  const openedFromPush = useRef(false);
  useEffect(() => {
    try {
      setOpen(localStorage.getItem(HIDDEN_KEY) !== "1");
    } catch {}
  }, []);
  const toggle = () => {
    setOpen(!open);
    try {
      setPref(HIDDEN_KEY, open ? "1" : "0");
    } catch {}
  };

  const { invitations, busy, respond } = familyInvitations;
  const count = invitations.length + notes.length + due.length + warnings.length;
  useEffect(() => {
    if (!count || openedFromPush.current) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("scroll") !== "notices") return;
    openedFromPush.current = true;
    setOpen(true);
    document.getElementById("notices")?.scrollIntoView();
  }, [count]);
  if (!count) return null;
  const collapsibleNotes = notes.filter((n) => !n.persistent);
  const hasCollapsible = invitations.length + collapsibleNotes.length + due.length + warnings.length > 0;
  const summary = [
    invitations.length && `${invitations.length} family invitation${invitations.length === 1 ? "" : "s"}`,
    collapsibleNotes.map((n) => n.label).join(", "),
    due.length && `${due.length} due`,
    warnings.map((w) => (w.level === "over" ? "over limit" : "note")).join(", "),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section
      id="notices"
      aria-label="Notices"
      className="flex flex-col rounded-[14px] border border-line bg-tile px-5 py-1.5"
      style={{ animationDelay: ".1s" }}
    >
      <div className="flex items-center gap-2.5 py-2">
        <span className="eyebrow flex-none whitespace-nowrap">Notices · {count}</span>
        <span className="min-w-0 flex-1 truncate text-[13px] text-ink-2">{open ? "" : summary}</span>
        {hasCollapsible && (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            className="cursor-pointer border-0 bg-transparent py-1 text-[13px] font-semibold text-lime-text hover:text-ink"
          >
            {open ? "Hide" : "Show"}
          </button>
        )}
      </div>
      {open &&
        invitations.map((invite) => (
          <div key={invite.id} className={ROW}>
            <span className={`${TAG} text-lime-text`}>Family invite</span>
            <span className="flex min-w-0 flex-[1_1_240px] flex-col">
              <span className="font-serif text-xl leading-[1.2] break-words">{invite.familyName}</span>
              <span className="text-[13px] text-muted">
                Joining shares your display name. Your budget stays private.
              </span>
            </span>
            <span className="flex gap-1.5">
              <button
                type="button"
                className={PILL_LIME}
                aria-label={`Accept invitation to ${invite.familyName}`}
                disabled={busy}
                onClick={() => void respond(invite, true)}
              >
                Accept
              </button>
              <button
                type="button"
                className={PILL_LINE}
                aria-label={`Decline invitation to ${invite.familyName}`}
                disabled={busy}
                onClick={() => void respond(invite, false)}
              >
                Decline
              </button>
            </span>
          </div>
        ))}
      {notes
        .filter((n) => open || n.persistent)
        .map((n) => (
          <div key={n.key} role="status" className={ROW}>
            <span className={TAG} style={{ color: n.tone }}>
              {n.label}
            </span>
            <span className="min-w-0 flex-[1_1_240px] font-serif text-xl text-pretty">{n.text}</span>
            <span className="flex flex-wrap gap-1.5">
              {n.action && (
                <button type="button" onClick={n.action.onClick} className={PILL_LIME}>
                  {n.action.label}
                </button>
              )}
              {n.action2 && (
                <button type="button" onClick={n.action2.onClick} className={PILL_LINE}>
                  {n.action2.label}
                </button>
              )}
              {!n.persistent && n.dismissible !== false && (
                <button type="button" onClick={() => onDismiss(n.key)} className={PILL_LINE}>
                  Dismiss
                </button>
              )}
            </span>
          </div>
        ))}
      {open &&
        due.map(({ item, dueDate }) => (
          <div key={item.id} role="status" className={ROW}>
            <span className={`${TAG} text-warn`}>Due</span>
            <span className="flex min-w-0 flex-[1_1_240px] flex-col">
              <span className="font-serif text-xl leading-[1.2]">{item.name}</span>
              <span className="tabular text-[13px] text-muted">
                {item.type === "income" ? "+ " : "− "}
                {inr(item.amount)} · {dueDate === today ? "due today" : `due ${shortDate(dueDate)}`} · not added until
                you record it
              </span>
            </span>
            <span className="flex gap-1.5">
              <button
                type="button"
                onClick={() => onRecord(item)}
                aria-label={`Record ${item.name}`}
                className={PILL_LIME}
              >
                Record
              </button>
              <button
                type="button"
                onClick={() => onSkip(item)}
                aria-label={`Skip ${item.name} this month`}
                className={PILL_LINE}
              >
                Skip this month
              </button>
            </span>
          </div>
        ))}
      {open &&
        warnings.map((w) => (
          <div key={w.key} className={ROW}>
            <span className={TAG} style={{ color: w.level === "over" ? "var(--danger)" : "var(--warn)" }}>
              {w.level === "over" ? (w.spent > w.limit ? "Over limit" : "At limit") : "Note"}
            </span>
            <span className="min-w-0 flex-[1_1_240px] font-serif text-xl text-pretty">
              {w.level === "over"
                ? w.spent > w.limit
                  ? `${w.name} is ${inr(w.spent - w.limit)} over its limit, with ${daysLeft} days to go.`
                  : `${w.name} has reached its limit, with ${daysLeft} days to go.`
                : `${w.name} has reached ${w.pct}% of its limit, with ${inr(w.limit - w.spent)} left for ${daysLeft} days.`}
            </span>
            <button type="button" onClick={() => onDismiss(w.key)} className={PILL_LINE}>
              Dismiss
            </button>
          </div>
        ))}
    </section>
  );
}
