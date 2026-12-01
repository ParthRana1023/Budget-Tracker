"use client";

// "% of salary / Fixed amount" (handoff v5: Settings.dc.html › Plan and Onboarding.dc.html ›
// Savings): how save first is set.

export type SaveMode = "pct" | "amt";

const OPTIONS: [SaveMode, string][] = [
  ["pct", "% of salary"],
  ["amt", "Fixed amount"],
];

export default function SaveModeSwitch({
  mode,
  onChange,
  large = false,
  className = "",
}: {
  mode: SaveMode;
  onChange: (mode: SaveMode) => void;
  /** Onboarding's taller pills. */
  large?: boolean;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Set savings as"
      className={`flex gap-1 self-start rounded-full border border-line-2 p-[3px] ${className}`}
    >
      {OPTIONS.map(([k, label]) => {
        const on = mode === k;
        return (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => on || onChange(k)}
            className={`cursor-pointer rounded-full border-0 font-semibold transition-colors duration-200 ${large ? "h-10 px-[18px] text-sm" : "h-[38px] px-4 text-[13px]"}`}
            style={{ background: on ? "var(--ink)" : "transparent", color: on ? "var(--bg)" : "var(--ink-2)" }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
