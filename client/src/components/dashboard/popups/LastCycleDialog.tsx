"use client";

// "Changes to last cycle" (handoff v5 §3, screenshot 04): each add, edit or delete in last cycle
// after its payday, and what it took from (or gave back to) this cycle's safe to spend.
// The list comes from rollover.mjs lastCycleChanges, so it always adds up to the hero figure.

import { shortDate } from "@/lib/cycle.mjs";
import { inr } from "@/lib/money.mjs";
import Dialog from "../../ui/Dialog";
import type { Category, Tx } from "../types";

export type LastCycleChange = {
  id: string;
  what: "Added" | "Edited" | "Deleted";
  before: Tx | null;
  after: Tx | null;
  delta: number;
};

/** "−₹2,000" / "+₹500". */
export const signed = (v: number) => `${v < 0 ? "−" : "+"}${inr(Math.abs(v))}`;

const day = (ts: string | null | undefined) => (ts ? shortDate(ts.slice(0, 10)) : "");

export default function LastCycleDialog({
  open,
  onClose,
  cycleName,
  changes,
  byId,
}: {
  open: boolean;
  onClose: () => void;
  /** "October", last cycle's month. */
  cycleName: string;
  changes: LastCycleChange[];
  byId: Map<string, Category>;
}) {
  const total = changes.reduce((s, c) => s + c.delta, 0);
  const cat = (t: Tx) =>
    (t.category_id ? (byId.get(t.category_id)?.name ?? t.category?.name) : undefined) ?? "Uncategorised";
  const row = (c: LastCycleChange) => {
    const t = (c.after ?? c.before)!;
    const label = t.note || cat(t);
    if (c.what === "Added") return { label, sub: `${cat(t)} · ${shortDate(t.date)} · added ${day(t.created_at)}` };
    if (c.what === "Deleted") return { label, sub: `${cat(t)} · ${shortDate(t.date)}` };
    const b = c.before!,
      a = c.after!;
    const what =
      Number(b.amount) !== Number(a.amount)
        ? `${inr(b.amount)} → ${inr(a.amount)}`
        : b.date !== a.date
          ? `${shortDate(b.date)} → ${shortDate(a.date)}`
          : `${cat(b)} → ${cat(a)}`;
    return { label, sub: `${what} · ${shortDate(a.date)} · edited ${day(a.updated_at)}` };
  };
  // Newest first, like the prototype.
  const list = [...changes].reverse();

  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow={`${cycleName} cycle · ${changes.length} ${changes.length === 1 ? "change" : "changes"} after payday`}
      title="Changes to last cycle"
      onSubmit={onClose}
      submitLabel="Done"
      submitTone="ink"
      showCancel={false}
      hint=""
    >
      <p className="m-0 text-sm text-pretty text-ink-2">
        Last cycle’s payday split is already done, so it isn’t redone. These changes come off (or go back into) this
        cycle’s safe to spend instead.
      </p>
      <div className="flex flex-col">
        {list.map((c) => {
          const r = row(c);
          return (
            <div key={`${c.what}-${c.id}`} className="flex items-center gap-3 border-t border-line py-3">
              <span className="flex-none rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-bold tracking-[.06em] text-warn uppercase">
                {c.what}
              </span>
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-semibold">{r.label}</span>
                <span className="tabular text-[13px] text-muted">{r.sub}</span>
              </div>
              <span
                className="tabular flex-none font-bold"
                style={{ color: c.delta < 0 ? "var(--ink)" : "var(--lime-text)" }}
              >
                {signed(c.delta)}
              </span>
            </div>
          );
        })}
        <div className="tabular flex justify-between gap-3 border-t border-line-2 py-3.5 font-bold">
          <span>Taken from this cycle’s safe to spend</span>
          <span>{signed(total)}</span>
        </div>
      </div>
    </Dialog>
  );
}
