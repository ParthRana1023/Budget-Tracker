"use client";

// Settings › Accessibility (handoff v4 §10): applied on this device straight away (lib/a11y.ts).

import { useEffect, useState, type KeyboardEvent } from "react";
import { A11Y_DEFAULT, deviceReducesMotion, readA11y, saveA11y, type A11y } from "@/lib/a11y";
import { Switch } from "../dashboard/popups/parts";
import { BTN_LINE, Card, Row, SectionHead } from "./parts";

/** A segmented radio group; ← → move between options. */
function Segments<T extends string | number>({
  id,
  options,
  value,
  onPick,
}: {
  id: string;
  options: Array<[T, string]>;
  value: T;
  onPick: (v: T) => void;
}) {
  const i = options.findIndex(([v]) => v === value);
  const onKey = (e: KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = options[(i + d + options.length) % options.length];
    onPick(next[0]);
    document.getElementById(`${id}-${next[0]}`)?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-labelledby={`${id}-l`}
      onKeyDown={onKey}
      className="flex h-11 min-w-0 flex-[1_1_260px] gap-0.5 rounded-xl border border-line-2 p-[3px]"
    >
      {options.map(([v, label]) => (
        <button
          key={String(v)}
          id={`${id}-${v}`}
          type="button"
          role="radio"
          aria-checked={v === value}
          tabIndex={v === value ? 0 : -1}
          onClick={() => onPick(v)}
          className="min-w-0 flex-1 cursor-pointer rounded-[9px] border-0 text-[13px] font-semibold whitespace-nowrap"
          style={{
            background: v === value ? "var(--ink)" : "transparent",
            color: v === value ? "var(--bg)" : "var(--ink-2)",
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export default function A11ySection() {
  const [a, setA] = useState<A11y>(A11Y_DEFAULT);
  const [deviceReduces, setDeviceReduces] = useState(false);
  useEffect(() => {
    setA(readA11y());
    setDeviceReduces(deviceReducesMotion());
  }, []);
  const put = (patch: Partial<A11y>) => {
    const next = { ...a, ...patch };
    setA(next);
    saveA11y(next);
  };
  const isDefault = JSON.stringify(a) === JSON.stringify(A11Y_DEFAULT);
  const motionHelp =
    a.motion === "system"
      ? `Your device is set to ${deviceReduces ? "reduce" : "allow"} motion, so animations are ${deviceReduces ? "off" : "on"}.`
      : a.motion === "reduce"
        ? "Charts, counters and sheets appear without moving."
        : "All animations play, even if your device asks for less.";

  return (
    <>
      <SectionHead
        title="Accessibility"
        lede="Make SaveFirst easier to read and use. These apply to this device straight away."
      />
      <Card>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 px-6 py-5">
          <div className="flex min-w-0 flex-[1_1_200px] flex-col">
            <span id="a-mo-l" className="text-sm font-semibold">
              Motion
            </span>
            <span className="text-[13px] text-pretty text-muted">{motionHelp}</span>
          </div>
          <Segments
            id="a-mo"
            options={[
              ["system", "Match device"],
              ["reduce", "Reduce"],
              ["full", "Full"],
            ]}
            value={a.motion}
            onPick={(motion) => put({ motion })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 px-6 py-5">
          <div className="flex min-w-0 flex-[1_1_200px] flex-col">
            <span id="a-tx-l" className="text-sm font-semibold">
              Text size
            </span>
            <span className="text-[13px] text-pretty text-muted">
              {a.text === 100 ? "Standard size." : `Everything is ${a.text - 100}% bigger on this device.`}
            </span>
          </div>
          <Segments
            id="a-tx"
            options={[
              [100, "Default"],
              [112, "Large"],
              [125, "Larger"],
            ]}
            value={a.text}
            onPick={(text) => put({ text })}
          />
        </div>
        <Row label="Higher contrast" help="Darker secondary text and stronger borders, in both themes.">
          <Switch on={a.contrast} onToggle={() => put({ contrast: !a.contrast })} label="Higher contrast" />
        </Row>
        <Row label="Underline links" help="So links don’t rely on colour alone.">
          <Switch on={a.links} onToggle={() => put({ links: !a.links })} label="Underline links" />
        </Row>
        <Row label="Stronger focus ring" help="A thicker outline on whatever the keyboard is on.">
          <Switch on={a.focus} onToggle={() => put({ focus: !a.focus })} label="Stronger focus ring" />
        </Row>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-6 py-4">
          <span className="min-w-0 flex-[1_1_260px] text-[13px] text-pretty text-muted">
            Keyboard: Tab moves between controls, Esc closes sheets, and ← → move between options in a group.
          </span>
          <button
            type="button"
            onClick={() => put(A11Y_DEFAULT)}
            disabled={isDefault}
            className={`${BTN_LINE} disabled:cursor-default disabled:opacity-50`}
          >
            Reset to defaults
          </button>
        </div>
      </Card>
    </>
  );
}
