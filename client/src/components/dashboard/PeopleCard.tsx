"use client";

// The Dashboard's People tile (handoff v8 §1.3): one net figure across trips, everyday splits and
// recurring bills, what's owed each way, and the oldest late recurring share.

import { useExampleMoney } from "@/components/site/ExampleMoney";
import { useMemo } from "react";
import { ArrowRight, Bell } from "lucide-react";
import { monthLabel } from "@/lib/cycle.mjs";
import { label, peopleBal, peopleItems, peopleLate } from "@/lib/people.mjs";
import type { Tx } from "./types";

export default function PeopleCard({ entries, today, onOpen }: { entries: Tx[]; today: string; onOpen?: () => void }) {
  const { inr } = useExampleMoney();
  const items = useMemo(() => peopleItems(entries), [entries]);
  const bal = [...peopleBal(items)].map(([name, b]) => ({ name, ...b }));
  const owed = bal.reduce((s, p) => s + p.owed, 0);
  const owe = bal.reduce((s, p) => s + p.owe, 0);
  const net = owed - owe;
  const has = owed + owe > 0;
  const top = (k: "owed" | "owe") => bal.filter((p) => p[k] > 0).sort((a, b) => b[k] - a[k])[0];
  const late = peopleLate(items, today);
  const l0 = late[0];
  const when = l0 ? monthLabel(l0.date).split(" ")[0] : "";

  return (
    <section
      aria-labelledby="people-h"
      className="flex min-w-0 flex-[1_1_300px] flex-col gap-2.5 rounded-[18px] border border-line bg-tile p-[22px]"
      style={{ animationDelay: ".52s" }}
    >
      <span id="people-h" className="eyebrow">
        People
      </span>
      {has ? (
        <>
          <span className="tabular flex flex-wrap items-baseline gap-x-2">
            <span
              className="font-serif text-[44px] leading-none"
              style={{ color: net > 0 ? "var(--lime-text)" : net < 0 ? "var(--danger)" : "var(--ink)" }}
            >
              {inr(Math.abs(net))}
            </span>
            <span className="text-sm text-ink-2">
              {net > 0 ? "owed to you, net" : net < 0 ? "you owe, net" : "evens out"}
            </span>
          </span>
          <div className="grid grid-cols-2 gap-3 border-t border-line pt-2.5">
            {(
              [
                ["Owed to you", owed, top("owed"), "owed", "var(--lime-text)"],
                ["You owe", owe, top("owe"), "owe", "var(--danger)"],
              ] as const
            ).map(([l, v, p, k, c]) => (
              <div
                key={l}
                className="flex min-w-0 flex-col"
                title={p ? `Most: ${p.name} ${inr(p[k])}` : "Nothing open"}
              >
                <span className="text-xs text-muted">{l}</span>
                <span className="tabular text-[15px] font-bold" style={{ color: v ? c : "var(--muted)" }}>
                  {inr(v)}
                </span>
              </div>
            ))}
          </div>
          {l0 && (
            <span
              className="flex items-center gap-1.5 text-[13px] font-semibold text-pretty"
              style={{ color: l0.kind === "owed" ? "var(--warn)" : "var(--danger)" }}
            >
              <Bell size={14} aria-hidden className="flex-none" />
              {l0.kind === "owed"
                ? `${l0.name} hasn’t paid for ${label(l0)} · ${when}`
                : `You haven’t paid ${l0.name} for ${label(l0)} · ${when}`}
              {late.length > 1 ? ` · ${late.length - 1} more late` : ""}
            </span>
          )}
        </>
      ) : (
        <p className="m-0 text-sm text-pretty text-ink-2">
          Split an expense or a trip and who owes what shows up here, one balance per person.
        </p>
      )}
      {onOpen && (
        <button
          type="button"
          onClick={onOpen}
          className="mt-auto -mb-2.5 -ml-0.5 flex min-h-11 cursor-pointer items-center gap-1.5 self-start border-0 bg-transparent px-0.5 text-[13px] font-semibold text-lime-text hover:text-ink"
        >
          {has ? "Open People" : "Add someone"}
          <ArrowRight size={14} aria-hidden />
        </button>
      )}
    </section>
  );
}
