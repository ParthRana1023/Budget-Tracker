"use client";

import { useId, type ReactNode } from "react";
import { Plus } from "lucide-react";

/** One accordion row for FAQ and Help (design handoff v11): 17px title, rotating "+", .35s grid open. */
export default function AccordionRow({
  title,
  sub,
  open,
  onToggle,
  children,
}: {
  title: string;
  /** Muted line under the title (Help search results show the topic). */
  sub?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="border-b border-line">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className="flex w-full cursor-pointer items-center gap-4 border-0 bg-transparent py-[18px] text-left text-ink"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[17px] leading-[1.35] font-semibold">{title}</span>
          {sub && <span className="text-[13px] text-muted">{sub}</span>}
        </span>
        <span
          aria-hidden
          className="flex size-8 flex-none items-center justify-center rounded-full border border-line-2 transition-transform duration-[350ms] ease-soft"
          style={{ transform: `rotate(${open ? 45 : 0}deg)` }}
        >
          <Plus size={14} />
        </span>
      </button>
      <div
        id={id}
        className="grid transition-[grid-template-rows] duration-[350ms] ease-soft"
        style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
        inert={!open}
      >
        <div className="overflow-hidden">{children}</div>
      </div>
    </div>
  );
}
