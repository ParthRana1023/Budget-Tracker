"use client";

import { useEffect, useRef, useState } from "react";
import { inr } from "@/lib/money.mjs";
import type { quickLogChips } from "@/lib/weekSpend.mjs";
import { useDragScroll } from "../ui/useDragScroll";

type Chip = ReturnType<typeof quickLogChips>[number];

/** Safe to spend: one-tap "Log again" chips for recent expenses (handoff v9 §3.2). */
export default function LogAgain({ chips, onLog }: { chips: Chip[]; onLog: (chip: Chip) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const drag = useDragScroll<HTMLDivElement>();
  const [fade, setFade] = useState({ left: false, right: false });

  // Fades show only while chips are hidden on that side; re-checked on scroll and resize.
  const check = () => {
    const el = row.current;
    if (!el) return;
    const left = el.scrollLeft > 4,
      right = el.scrollWidth - el.clientWidth - el.scrollLeft > 4;
    setFade((f) => (f.left === left && f.right === right ? f : { left, right }));
  };
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [chips.length]);

  if (!chips.length) return null;
  const scrolls = fade.left || fade.right;
  return (
    <div className="relative min-w-0">
      <div
        ref={row}
        {...drag}
        onScroll={check}
        className={`flex items-center gap-2 overflow-x-auto pb-0.5 select-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${scrolls ? "cursor-grab" : ""}`}
      >
        <span className="flex-none text-[13px] text-muted">Log again</span>
        {chips.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => onLog(c)}
            aria-label={`Log ${c.name}, ${inr(c.amount)}, dated today`}
            className="flex h-10 flex-none cursor-pointer items-center gap-1.5 rounded-full border border-line-2 bg-transparent px-3.5 text-[13px] font-semibold whitespace-nowrap text-ink hover:bg-tile-2"
          >
            <span aria-hidden className="text-lime-text">
              +
            </span>
            {c.name}
            <span className="tabular font-medium text-muted">{inr(c.amount)}</span>
          </button>
        ))}
      </div>
      <span
        aria-hidden
        className="pointer-events-none absolute top-0 bottom-0.5 left-0 w-9 bg-linear-to-l from-transparent to-tile transition-opacity duration-200"
        style={{ opacity: fade.left ? 1 : 0 }}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute top-0 right-0 bottom-0.5 w-12 bg-linear-to-r from-transparent to-tile transition-opacity duration-200"
        style={{ opacity: fade.right ? 1 : 0 }}
      />
    </div>
  );
}
