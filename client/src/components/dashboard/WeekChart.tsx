"use client";

import { useExampleMoney } from "@/components/site/ExampleMoney";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { shortDate } from "@/lib/cycle.mjs";
import { spring, useFromServer, useReducedMotion } from "@/lib/motion";
import type { weekVsUsual } from "@/lib/weekSpend.mjs";

type Week = ReturnType<typeof weekVsUsual>;
const LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const COMPARISON = {
  below: { label: "Below usual", color: "var(--savings)" },
  near: { label: "Near usual", color: "var(--warn)" },
  above: { label: "Above usual", color: "var(--spent)" },
};

/** Safe to spend: flexible spending this week against the usual for each weekday (handoff v9 §3.1). */
export default function WeekChart({ week }: { week: Week }) {
  const { inr } = useExampleMoney();
  const R = (v: number) => inr(Math.round(v));
  const { days, todayIndex: now, thisWeek, usualToDate, diff } = week;
  const [hover, setHover] = useState<number | null>(null);
  // Which bar the tooltip explains: the grey usual (top spends behind the 8-week average) or this week's.
  const [bar, setBar] = useState<"usual" | "week">("week");
  const bars = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  // Server-rendered bars are already on screen: no grow-in for them.
  const fromServer = useRef(useFromServer()).current;
  const max = Math.max(1, ...days.map((d) => Math.max(d.usual, d.spent ?? 0))) * 1.08;
  const h = (v: number) => `${((v / max) * 100).toFixed(1)}%`;

  // Bars grow up from the baseline the first time a third of the chart is on screen (§2 draw-in).
  useEffect(() => {
    const root = bars.current;
    if (!root || reduced || fromServer) return;
    const anims = [...root.querySelectorAll<HTMLElement>("[data-bar]")].map((el, i) =>
      el.animate([{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }], {
        duration: 640,
        delay: i * 22,
        easing: spring,
        fill: "backwards",
      }),
    );
    anims.forEach((a) => a.pause());
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        anims.forEach((a) => a.play());
        io.disconnect();
      },
      { threshold: 0.35 },
    );
    io.observe(root);
    return () => {
      io.disconnect();
      anims.forEach((a) => a.cancel());
    };
  }, [reduced, fromServer]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      setHover(null);
      return;
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      setBar((b) => (b === "week" ? "usual" : "week"));
      return;
    }
    const cur = hover ?? now;
    const next = { ArrowRight: Math.min(6, cur + 1), ArrowLeft: Math.max(0, cur - 1), Home: 0, End: 6 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setHover(next);
  };

  const d = hover === null ? null : days[hover];
  // Days still to come only have a usual.
  const show = d?.spent === null ? "usual" : bar;
  const under = diff >= 0;
  return (
    <div
      role="group"
      aria-label={`Flexible spending this week: ${R(thisWeek)} so far, against a usual ${R(usualToDate)} by ${LONG[now]}.`}
      className="flex min-h-[110px] flex-[1_1_auto] flex-col gap-2"
      data-testid="week-chart"
      data-chart
    >
      <div className="tabular flex flex-wrap justify-between gap-x-4 gap-y-1 text-[13px]">
        <span className="text-muted">
          This week {R(thisWeek)} · usual by {LONG[now]} {R(usualToDate)}
        </span>
        <span className={`font-semibold ${under ? "text-lime-text" : "text-danger"}`}>
          {R(Math.abs(diff))} {under ? "under" : "over"}
        </span>
      </div>
      <div
        ref={bars}
        tabIndex={0}
        aria-label="Days this week. Left and right arrows move between days; up and down switch between usual and this week."
        onFocus={() => setHover(now)}
        onBlur={() => setHover(null)}
        onPointerLeave={() => setHover(null)}
        onKeyDown={onKey}
        className="relative flex h-[70px] min-h-[70px] flex-[1_1_auto] gap-2.5 rounded-md outline-none focus-visible:shadow-[0_0_0_2px_var(--lime)]"
      >
        {days.map((day, i) => (
          <div
            key={day.date}
            onPointerEnter={() => {
              setHover(i);
              setBar("week");
            }}
            onPointerDown={() => setHover(i)}
            className="flex min-w-0 flex-1 flex-col items-center gap-1.5 transition-opacity duration-150"
            style={{ opacity: hover !== null && hover !== i ? 0.45 : 1 }}
          >
            {/* Heights morph on data changes (§2 chart data change) through the height transition. */}
            <div className="flex w-full min-h-0 flex-1 items-end gap-[3px]">
              <span
                data-bar
                onPointerEnter={() => setBar("usual")}
                onPointerDown={() => setBar("usual")}
                className="flex-1 origin-bottom rounded-t-[3px] bg-line-2 transition-[height,opacity] duration-[560ms]"
                style={{
                  height: h(day.usual),
                  transitionTimingFunction: spring,
                  opacity: hover === i && show === "week" ? 0.55 : 1,
                }}
              />
              <span
                data-bar
                onPointerEnter={() => setBar("week")}
                onPointerDown={() => setBar("week")}
                className="flex-1 origin-bottom rounded-t-[3px] transition-[height,opacity] duration-[560ms]"
                style={{
                  opacity: hover === i && show === "usual" ? 0.55 : 1,
                  // Mark zero-spend days when there is a usual amount to compare against.
                  height: day.spent ? `max(1.5%, ${h(day.spent)})` : day.spent === 0 && day.usual > 0 ? "3px" : "0%",
                  background: day.comparison ? COMPARISON[day.comparison].color : undefined,
                  transitionTimingFunction: spring,
                }}
              />
            </div>
            <span className={`text-xs ${i === now ? "text-ink" : "text-muted"}`}>{day.label}</span>
          </div>
        ))}
        {d && hover !== null && (
          <div
            role="status"
            aria-live="polite"
            data-testid="week-tip"
            className="pointer-events-none absolute bottom-[calc(100%+8px)] z-[2] flex min-w-[190px] flex-col gap-1 rounded-xl border border-line-2 bg-bg px-3 py-2.5 shadow-[0_8px_24px_rgba(0,0,0,.25)]"
            style={{
              left: `${(((hover + 0.5) / 7) * 100).toFixed(2)}%`,
              transform: `translateX(${hover === 0 ? "-20%" : hover === 6 ? "-80%" : "-50%"})`,
            }}
          >
            <span className="text-xs font-semibold text-muted">
              {LONG[hover]} {shortDate(d.date)}
              {hover === now && " · today"}
            </span>
            {show === "week" && d.spent !== null ? (
              <span
                className={`tabular font-serif text-2xl leading-none ${d.comparison === "above" ? "text-danger" : "text-ink"}`}
              >
                {R(d.spent)} spent
              </span>
            ) : (
              <span className="tabular font-serif text-2xl leading-none text-ink-2">{R(d.usual)} usual</span>
            )}
            <Row a={`Usual ${d.label}`} b={R(d.usual)} c="text-ink-2" />
            {d.spent === null ? (
              <Row a={`This ${d.label}`} b="Not here yet" c="text-muted" />
            ) : (
              <>
                <Row a={`This ${d.label}`} b={R(d.spent)} c="text-ink" />
                <Divider />
                {d.comparison && (
                  <Row
                    a={COMPARISON[d.comparison].label}
                    b={R(Math.abs(d.usual - d.spent))}
                    c="font-semibold text-ink"
                  />
                )}
              </>
            )}
            <Divider />
            <span className="text-[11px] font-semibold text-muted">
              {show === "week" ? `Top this ${d.label}` : `Top on ${d.label}s, last 8 weeks`}
            </span>
            {(show === "week" ? d.top : d.usualTop).map((x, k) => (
              <Row key={k} a={x.label} b={R(x.amount)} c="text-ink-2" />
            ))}
            {(show === "week" ? d.more : d.usualMore) > 0 && (
              <Row a={`+${show === "week" ? d.more : d.usualMore} more`} b="" c="text-muted" />
            )}
            {!(show === "week" ? d.top : d.usualTop).length && <Row a="Nothing spent" b="" c="text-muted" />}
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-2 rounded-[2px] bg-line-2" />
          Usual day
        </span>
        {Object.values(COMPARISON).map(({ label, color }) => (
          <span key={label} className="flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-[2px]" style={{ background: color }} />
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

const Divider = () => <span aria-hidden className="my-1 h-px bg-line-2" />;

function Row({ a, b, c }: { a: string; b: string; c: string }) {
  return (
    <span className={`flex justify-between gap-3 text-xs ${c}`}>
      <span className="truncate">{a}</span>
      <span className="tabular flex-none">{b}</span>
    </span>
  );
}
