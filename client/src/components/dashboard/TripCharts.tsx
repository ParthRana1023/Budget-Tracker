"use client";

// Trip analysis (handoff v7 §4) and All trips (§6). Figures come from lib/trips.mjs tripStats /
// allTripsStats / vsOthers (decision E); every amount is your share. The three line charts share
// LineChart, built like the Dashboard's Until payday chart (monotone curve, 4–96% of the height).

import { useState, type PointerEvent, type ReactNode } from "react";
import { addDaysStr, shortDate } from "@/lib/cycle.mjs";
import { inr } from "@/lib/money.mjs";
import { monotonePath } from "@/lib/untilPayday.mjs";
import type { allTripsStats, tripStats } from "@/lib/trips.mjs";
import { vsOthers } from "@/lib/trips.mjs";
import type { Trip } from "./types";
import CountUp from "@/components/ui/CountUp";

type Stats = ReturnType<typeof tripStats>;
type All = ReturnType<typeof allTripsStats>;

const CARD = "flex flex-col gap-3.5 rounded-[18px] border border-line bg-tile p-[22px] max-[480px]:p-4";
const H2 = "m-0 font-serif text-[28px] leading-none font-normal";
const BAR = "transition-[width,height] duration-[600ms] ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none";
const Y = (v: number, top: number) => 4 + (1 - v / (top || 1)) * 92;
const range = (t: { start_date: string; end_date: string }) => `${shortDate(t.start_date)} – ${shortDate(t.end_date)}`;

/** Stat tiles (§4, §6). */
function Tiles({ items }: { items: Array<{ k: string; v: string; sub: string; c?: string } | null> }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] gap-3.5">
      {items
        .filter((x) => x !== null)
        .map((x) => (
          <div key={x.k} className="flex flex-col gap-1.5 rounded-[18px] border border-line bg-tile px-5 py-[18px]">
            <span className="eyebrow">{x.k}</span>
            <span className="tabular font-serif text-[36px] leading-none" style={{ color: x.c ?? "var(--ink)" }}>
              {x.v}
            </span>
            <span className="tabular text-[13px] text-pretty text-ink-2">{x.sub}</span>
          </div>
        ))}
    </div>
  );
}

function Key({ items }: { items: Array<[string, string, "line" | "dash" | "dot" | "tick"]> }) {
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-2">
      {items.map(([label, c, kind]) => (
        <span key={label} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={kind === "dot" ? "h-2 w-2 rounded-[2px]" : kind === "tick" ? "h-3 w-0.5" : "w-3.5"}
            style={
              kind === "line"
                ? { height: 2.5, borderRadius: 2, background: c }
                : kind === "dash"
                  ? { borderTop: `2px dashed ${c}` }
                  : { background: c }
            }
          />
          {label}
        </span>
      ))}
    </span>
  );
}

/** Category rows with a lime bar against the biggest (§4 By category, §6 Where trip money goes). */
function CatRows({ rows }: { rows: Array<{ name: string; amount: number; pct: number }> }) {
  const top = rows[0]?.amount || 1;
  return rows.map((c) => (
    <div key={c.name} className="flex flex-col gap-1.5 border-t border-line py-[9px]">
      <span className="flex justify-between gap-3 text-sm">
        <span className="font-semibold">{c.name}</span>
        <span className="tabular whitespace-nowrap text-ink-2">
          {inr(c.amount)} · {c.pct}%
        </span>
      </span>
      <span className="h-1.5 overflow-hidden rounded-full bg-track">
        <span
          data-grow
          className={`block h-full rounded-full bg-lime ${BAR}`}
          style={{ width: `${(c.amount / top) * 100}%` }}
        />
      </span>
    </div>
  ));
}

type Series = { pts: Array<[number, number]>; color: string; dash?: boolean; area?: boolean };

/**
 * One line chart (§4 "Line chart spec"): x in 0–100, values mapped to y 4–96% of `top`. Hover and
 * touch snap to the nearest of `snap` and show a guide, a dot and the tip, flipped near the edges.
 */
function LineChart({
  top,
  series,
  snap,
  label,
  className,
  children,
}: {
  top: number;
  series: Series[];
  snap: Array<{ x: number; v: number; tip: string }>;
  label: string;
  className: string;
  /** Bands, guide lines and dots, drawn under the hover layer. */
  children?: ReactNode;
}) {
  const [hov, setHov] = useState<number | null>(null);
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = ((e.clientX - r.left) / r.width) * 100;
    let best = -1;
    snap.forEach((p, i) => {
      if (best < 0 || Math.abs(p.x - f) < Math.abs(snap[best].x - f)) best = i;
    });
    setHov(best < 0 ? null : best);
  };
  const h = hov !== null ? snap[hov] : null;
  const path = (s: Series) => monotonePath(s.pts.map(([x, v]) => [x, Y(v, top)]));
  return (
    <div
      role="img"
      aria-label={label}
      onPointerMove={move}
      onPointerDown={move}
      onPointerLeave={() => setHov(null)}
      className={`relative cursor-crosshair touch-pan-y ${className}`}
    >
      <span className="absolute inset-x-0 top-[96%] border-t border-line-2" />
      {children}
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden
        className="absolute inset-0 h-full w-full overflow-visible"
      >
        {series
          .filter((s) => s.area && s.pts.length > 1)
          .map((s, i) => (
            <path
              key={`a${i}`}
              d={`${path(s)} L${s.pts.at(-1)![0]} 96 L${s.pts[0][0]} 96 Z`}
              style={{ fill: "var(--lime-soft)", stroke: "none" }}
            />
          ))}
        {series.map((s, i) => (
          <path
            key={i}
            d={path(s)}
            vectorEffect="non-scaling-stroke"
            style={{
              fill: "none",
              stroke: s.color,
              strokeWidth: 2.25,
              strokeDasharray: s.dash ? "6 5" : undefined,
              strokeLinejoin: "round",
              strokeLinecap: "round",
            }}
          />
        ))}
      </svg>
      {h && (
        <>
          <span
            className="pointer-events-none absolute inset-y-0 border-l border-dashed border-line-2"
            style={{ left: `${h.x}%` }}
          />
          <span
            className="pointer-events-none absolute z-[2] -mt-[5.5px] -ml-[5.5px] h-[11px] w-[11px] rounded-full border-2 border-tile bg-ink"
            style={{ left: `${h.x}%`, top: `${Y(h.v, top)}%` }}
          />
          <span
            className="tabular pointer-events-none absolute z-[3] rounded-lg border border-line-2 bg-tile-2 px-[9px] py-1 text-xs whitespace-nowrap"
            style={{
              left: `${h.x}%`,
              top: `${Y(h.v, top)}%`,
              transform: `translate(${h.x < 18 ? "-8px" : h.x > 82 ? "calc(-100% + 8px)" : "-50%"}, -150%)`,
            }}
          >
            {h.tip}
          </span>
        </>
      )}
    </div>
  );
}

/** A ring dot on a chart (end point, per-day points). */
const Ring = ({ x, y, size, color }: { x: number; y: number; size: number; color: string }) => (
  <span
    aria-hidden
    className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-tile"
    style={{ left: `${x}%`, top: `${y}%`, width: size, height: size, borderColor: color }}
  />
);

/** §4 Spending over time: running total from the first booking, with the trip band and budget. */
function SpendingOverTime({ st, today, budgetLabel }: { st: Stats; today: string; budgetLabel: string }) {
  const { from, startIndex: sI, days: N, points, projected: proj } = st.running;
  const kL = points.length;
  const c = points.at(-1)?.total ?? 0;
  const top = Math.max(st.budget, c, proj, 1) * 1.1;
  const X = (k: number) => (k / N) * 100;
  const val = (k: number) => (k <= 0 ? 0 : points[Math.min(k, kL) - 1].total);
  const pre = Array.from({ length: Math.min(sI, kL) + 1 }, (_, k) => [X(k), val(k)] as [number, number]);
  const dur =
    kL > sI ? Array.from({ length: kL - sI + 1 }, (_, i) => [X(sI + i), val(sI + i)] as [number, number]) : [];
  const ended = !!st.trip.ended_at || st.status === "finished";
  const snap = Array.from({ length: N + 1 }, (_, k) => k)
    .filter((k) => k <= kL || proj)
    .map((k) => {
      const fut = k > kL;
      const v = fut ? c + st.perDay * (k - kL) : val(k);
      const date = addDaysStr(from, Math.max(0, k - 1));
      const add = k && !fut ? (points[k - 1]?.total ?? 0) - (k > 1 ? points[k - 2].total : 0) : 0;
      return {
        x: X(k),
        v,
        tip: `${fut ? "About " : ""}${inr(v)} by ${shortDate(date)}${add ? ` · +${inr(add)} that day` : ""}`,
      };
    });
  const bandL = X(sI);
  return (
    <section data-chart aria-labelledby="burn-h" className={CARD}>
      <span className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2.5">
        <span className="flex flex-col gap-1">
          <h2 id="burn-h" className={H2}>
            Spending over time
          </h2>
          <span className="text-[13px] text-muted">
            {ended
              ? "Running total, from the first booking to the last day"
              : "Running total so far, from the first booking to today"}
          </span>
        </span>
        <Key
          items={[
            ["Booked before", "var(--ink-2)", "line"],
            ["On the trip", "var(--lime-text)", "line"],
            ...(proj ? [["At this pace", "var(--lime-text)", "dash"] as [string, string, "dash"]] : []),
            ...(st.budget > 0 ? [["Budget", "var(--muted)", "dash"] as [string, string, "dash"]] : []),
          ]}
        />
      </span>
      <LineChart
        top={top}
        className="mt-2 h-[220px]"
        label={`${inr(c)} spent by ${shortDate(ended || kL === N ? st.trip.end_date : today)}${st.budget ? ` against ${inr(st.budget)}` : ""}${proj ? `, heading for about ${inr(proj)}` : ""}`}
        snap={snap}
        series={[
          { pts: pre, color: "var(--ink-2)" },
          ...(proj
            ? [
                {
                  pts: [[X(kL), c] as [number, number], [100, proj] as [number, number]],
                  color: "var(--lime-text)",
                  dash: true,
                },
              ]
            : []),
          { pts: dur, color: "var(--lime-text)", area: true },
        ]}
      >
        <span className="absolute -top-2 right-0 bottom-0 rounded-lg bg-tile-2" style={{ left: `${bandL}%` }} />
        <span className="absolute -top-0.5 right-2 text-[11px] font-semibold tracking-[.08em] text-muted uppercase">
          Trip
        </span>
        {st.budget > 0 && (
          <>
            <span
              className="absolute inset-x-0 border-t-[1.5px] border-dashed border-muted"
              style={{ top: `${Y(st.budget, top)}%` }}
            />
            <span className="tabular absolute left-0 -mt-5 text-xs text-ink-2" style={{ top: `${Y(st.budget, top)}%` }}>
              {budgetLabel}
            </span>
          </>
        )}
        {!st.trip.ended_at && kL < N && (
          <span
            className="absolute -top-2 bottom-0 border-l border-dashed border-line-2"
            style={{ left: `${X(kL)}%` }}
          />
        )}
        {kL > 0 && <Ring x={X(kL)} y={Y(c, top)} size={11} color={kL > sI ? "var(--lime-text)" : "var(--ink-2)"} />}
      </LineChart>
      <span className="tabular relative h-[18px] text-xs whitespace-nowrap text-muted">
        <span className="absolute left-0">{shortDate(from)}</span>
        {sI > 0 && sI / N < 0.9 && (
          <span
            className="absolute"
            style={{
              left: `${bandL}%`,
              transform: `translateX(${sI / N > 0.72 ? "-100%" : sI / N < 0.12 ? "0%" : "-50%"})`,
            }}
          >
            {shortDate(st.trip.start_date)}
          </span>
        )}
        <span className="absolute right-0">{shortDate(st.trip.end_date)}</span>
      </span>
    </section>
  );
}

/** §4 Per day: one point per trip day reached, the average, and the pace to the end. */
function PerDay({ st, today }: { st: Stats; today: string }) {
  const len = st.daily.length;
  const dX = (i: number) => ((i + 0.5) / len) * 100;
  const known = st.daily.flatMap((d, i) => (d.amount === null ? [] : [i]));
  const amt = (i: number) => st.daily[i].amount ?? 0;
  const top = Math.max(1, ...known.map(amt), st.perDay) * 1.15;
  const lastK = known.at(-1) ?? 0;
  const live = !st.trip.ended_at;
  return (
    <section data-chart aria-labelledby="day-h" className={CARD}>
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1.5">
        <h2 id="day-h" className={H2}>
          Per day
        </h2>
        <span className="tabular text-[13px] text-muted">{inr(st.perDay)} a day on average</span>
      </span>
      <LineChart
        top={top}
        className="mt-[18px] min-h-[180px] flex-1"
        label={known.map((i) => `${shortDate(st.daily[i].date)} ${inr(amt(i))}`).join(", ")}
        snap={st.daily.map((d, i) => ({
          x: dX(i),
          v: d.amount ?? st.perDay,
          tip: `${shortDate(d.date)} · ${d.amount === null ? (st.perDay ? `about ${inr(st.perDay)} at your pace` : "upcoming") : inr(d.amount)}`,
        }))}
        series={[
          ...(known.length < len && known.length && st.perDay
            ? [
                {
                  pts: [[dX(lastK), amt(lastK)] as [number, number], [dX(len - 1), st.perDay] as [number, number]],
                  color: "var(--lime-text)",
                  dash: true,
                },
              ]
            : []),
          { pts: known.map((i) => [dX(i), amt(i)] as [number, number]), color: "var(--lime-text)", area: true },
        ]}
      >
        {st.perDay > 0 && (
          <span
            className="absolute inset-x-0 border-t-[1.5px] border-dashed border-muted"
            style={{ top: `${Y(st.perDay, top)}%` }}
          />
        )}
        {known.map((i) => {
          const now = live && st.daily[i].date === today;
          return (
            <Ring
              key={i}
              x={dX(i)}
              y={Y(amt(i), top)}
              size={now ? 11 : 8}
              color={now ? "var(--lime-text)" : "var(--ink-2)"}
            />
          );
        })}
      </LineChart>
      <span className="flex">
        {st.daily.map((d) => {
          const now = live && d.date === today;
          return (
            <span
              key={d.date}
              className="min-w-0 flex-1 text-center text-xs"
              style={{ fontWeight: now ? 700 : 500, color: now ? "var(--ink)" : "var(--muted)" }}
            >
              {Number(d.date.slice(8))}
            </span>
          );
        })}
      </span>
    </section>
  );
}

/** §4: a trip's analysis, for every trip (past ones too). */
export function TripAnalysis({
  st,
  all,
  today,
  catName,
  budgetLabel,
}: {
  st: Stats;
  /** Every trip's stats, for "Against your other trips". */
  all: Stats[];
  today: string;
  catName: (id: string | null) => string;
  budgetLabel: string;
}) {
  if (st.spent <= 0)
    return (
      <p className="m-0 rounded-[18px] border border-dashed border-line-2 px-[22px] py-[18px] text-sm text-pretty text-ink-2">
        Nothing booked for {st.trip.name} yet. Its charts fill in as you add bookings and expenses.
      </p>
    );
  const vs = vsOthers(st, all);
  return (
    <>
      <span className="eyebrow mt-3">{st.trip.name} · analysis</span>
      <Tiles
        items={[
          st.dayN
            ? {
                k: "Per day on the trip",
                v: inr(st.perDay),
                sub: st.dayN === st.len ? `over ${st.len} days` : `Day ${st.dayN} of ${st.len}`,
              }
            : { k: "Per day on the trip", v: "—", sub: `Starts ${shortDate(st.trip.start_date)}` },
          st.biggest ? { k: "Biggest day", v: inr(st.biggest.amount), sub: shortDate(st.biggest.date) } : null,
          { k: "Booked before", v: `${st.bookedPct}%`, sub: `${inr(st.pre)} in bookings` },
          vs
            ? {
                k: "Against your other trips",
                v: vs.pct === 0 ? "Same" : `${vs.pct > 0 ? "+" : "−"}${Math.abs(vs.pct)}%`,
                sub: `a day, vs ${inr(vs.avg)} on your other trips`,
                c: vs.pct > 0 ? "var(--warn)" : "var(--lime-text)",
              }
            : null,
        ]}
      />
      <SpendingOverTime st={st} today={today} budgetLabel={budgetLabel} />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,320px),1fr))] gap-3.5">
        <section data-chart aria-labelledby="cat-h" className={`${CARD} gap-1`}>
          <h2 id="cat-h" className={`${H2} mb-2`}>
            By category
          </h2>
          <CatRows rows={st.byCat.map((c) => ({ name: catName(c.category_id), amount: c.amount, pct: c.pct }))} />
        </section>
        {st.dayN > 0 && <PerDay st={st} today={today} />}
      </div>
    </>
  );
}

// §6 What each trip went on: categories grouped by name.
const GROUPS = [
  ["Travel", "var(--ink-2)"],
  ["Stay", "var(--invested)"],
  ["Dining out", "var(--lime)"],
  ["Activities", "var(--warn)"],
  ["Other", "var(--muted)"],
] as const;
const groupOf = (name: string) =>
  GROUPS.find(([g]) => g !== "Other" && g.toLowerCase() === name.trim().toLowerCase())?.[0] ?? "Other";

const STATUS = {
  active: ["Active now", "var(--lime)"],
  upcoming: ["Planned", "var(--line-2)"],
  finished: ["Ended · not closed", "var(--warn)"],
  past: ["Past", "var(--muted)"],
} as const;

/** §6: every trip compared. */
export function AllTrips({
  a,
  catName,
  onOpen,
}: {
  a: All;
  catName: (id: string | null) => string;
  onOpen: (trip: { id: string; ended_at?: string | null }) => void;
}) {
  const rows = a.trips as Stats[];
  const oldest = rows.at(-1);
  const maxV = Math.max(1, ...rows.map((x) => Math.max(x.spent, x.budget)));
  const pc = (v: number) => `${(v / maxV) * 100}%`;
  const taken = rows.filter((x) => x.dayN > 0).reverse();
  const maxPD = Math.max(1, ...taken.map((x) => x.perDay), a.avgDay) / 0.82;
  const shares: Record<string, number[]> = {};
  const mix = rows
    .filter((x) => x.spent > 0)
    .map((x) => {
      const g: Record<string, number> = {};
      const others = new Set<string>();
      for (const c of x.byCat) {
        const name = catName(c.category_id);
        const k = groupOf(name);
        if (k === "Other") others.add(name);
        g[k] = (g[k] ?? 0) + c.amount;
      }
      const tot = Math.max(1, x.spent);
      for (const [k] of GROUPS) (shares[k] ??= []).push((g[k] ?? 0) / tot);
      const topG = Object.entries(g).sort((p, q) => q[1] - p[1])[0] ?? ["", 0];
      const topName = topG[0] === "Other" ? [...others].join(", ") || "other" : topG[0];
      return {
        x,
        g,
        tot,
        others: [...others],
        top: `Mostly ${topName.toLowerCase()} · ${Math.round((topG[1] / tot) * 100)}%${g.Stay ? ` · stay ${inr(g.Stay / x.nights)} a night` : ""}`,
      };
    });
  const lead = GROUPS.map(([k]) => {
    const s = shares[k] ?? [];
    return [k, s.length ? s.reduce((p, q) => p + q, 0) / s.length : 0] as const;
  }).sort((p, q) => q[1] - p[1])[0];
  const total = a.categories.reduce((s, c) => s + c.amount, 0);
  const rowBtn =
    "-mx-2.5 flex w-[calc(100%+20px)] cursor-pointer border-0 border-t border-line bg-transparent px-2.5 text-left text-ink hover:bg-tile-2";
  return (
    <>
      <section className="flex flex-col gap-3 px-1 pt-2 pb-1" data-testid="all-trips">
        <span className="eyebrow">
          {rows.length} {rows.length === 1 ? "trip" : "trips"}
          {oldest ? ` · ${shortDate(oldest.trip.start_date)} – ${shortDate(rows[0].trip.end_date)}` : ""}
        </span>
        <h1 className="m-0 font-serif text-[clamp(56px,12vw,96px)] leading-none font-normal tracking-[-0.02em]">
          All trips
        </h1>
        <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="tabular font-serif text-[44px] leading-none">
            <CountUp text={inr(a.total)} />
          </span>
          <span className="tabular text-ink-2">your share across every trip, including bookings for planned ones</span>
        </span>
        <p className="m-0 max-w-[640px] text-sm text-pretty text-ink-2">
          Trip spending stays out of your average per day and category limits. It still counts in each cycle’s totals.
        </p>
      </section>
      <Tiles
        items={[
          a.finished
            ? {
                k: "Average trip",
                v: inr(a.avgTrip),
                sub: `across ${a.finished} finished ${a.finished === 1 ? "trip" : "trips"}`,
              }
            : null,
          a.days ? { k: "Per day away", v: inr(a.avgDay), sub: `${a.days} days on trips` } : null,
          { k: "Booked before", v: `${a.bookedPct}%`, sub: "of trip money goes on bookings" },
          a.judged
            ? {
                k: "Within budget",
                v: `${a.within} of ${a.judged}`,
                sub: "finished trips stayed inside their goal or limit",
                c: a.within === a.judged ? "var(--lime-text)" : "var(--ink)",
              }
            : null,
        ]}
      />
      <section
        aria-labelledby="cost-h"
        className="flex flex-col rounded-[18px] border border-line bg-tile px-6 pt-2 pb-2.5 max-[480px]:px-4"
      >
        <span className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 pt-3.5 pb-3">
          <span className="flex flex-col gap-1">
            <h2 id="cost-h" className={H2}>
              Cost per trip
            </h2>
            <span className="text-[13px] text-muted">Your share, newest first. Open a trip to see its own charts.</span>
          </span>
          <Key
            items={[
              ["Booked before", "var(--ink-2)", "dot"],
              ["On the trip", "var(--lime)", "dot"],
              ["Budget", "var(--ink)", "tick"],
            ]}
          />
        </span>
        {rows.map((x) => {
          const t = x.trip;
          const diff = x.budget - x.spent;
          const [label, dot] = STATUS[x.status];
          const vs =
            x.status === "upcoming"
              ? x.spent
                ? `booked so far${x.budget ? ` · ${inr(x.budget)} budget` : ""}`
                : "Nothing booked yet"
              : x.status === "active"
                ? !x.budget
                  ? "so far"
                  : diff >= 0
                    ? `${inr(diff)} left of ${inr(x.budget)}`
                    : `${inr(-diff)} over ${inr(x.budget)}`
                : !x.budget
                  ? ""
                  : diff >= 0
                    ? `${inr(diff)} under`
                    : `${inr(-diff)} over`;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onOpen(t)}
              aria-label={`Open ${t.name}, ${inr(x.spent)}`}
              className={`${rowBtn} flex-col gap-2.5 py-3.5`}
            >
              <span className="flex w-full flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <span className="flex flex-col">
                  <span className="flex items-center gap-2 font-semibold">
                    <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: dot }} />
                    {t.name}
                  </span>
                  <span className="text-[13px] text-muted">
                    {range(t)} · {label}
                  </span>
                </span>
                <span className="tabular flex flex-col items-end">
                  <span className="font-semibold">{inr(x.spent)}</span>
                  <span
                    className="text-xs"
                    style={{
                      color:
                        x.status !== "upcoming" && x.budget && diff < 0
                          ? "var(--warn)"
                          : x.status === "past" || x.status === "finished"
                            ? "var(--lime-text)"
                            : "var(--muted)",
                    }}
                  >
                    {vs}
                  </span>
                </span>
              </span>
              <span aria-hidden className="relative flex h-2.5 w-full gap-0.5 rounded-full bg-track">
                <span data-grow className={`rounded-full bg-ink-2 ${BAR}`} style={{ width: pc(x.pre) }} />
                <span data-grow className={`rounded-full bg-lime ${BAR}`} style={{ width: pc(x.during) }} />
                {x.budget > 0 && (
                  <span
                    className="absolute -top-1 -bottom-1 -ml-px w-0.5 rounded-[1px] bg-ink"
                    style={{ left: pc(x.budget) }}
                  />
                )}
              </span>
            </button>
          );
        })}
      </section>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,320px),1fr))] gap-3.5">
        {taken.length > 0 && (
          <section data-chart aria-labelledby="apd-h" className={CARD}>
            <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1.5">
              <h2 id="apd-h" className={H2}>
                Per day on the trip
              </h2>
              <span className="tabular text-[13px] text-muted">{inr(a.avgDay)} a day on average</span>
            </span>
            <div className="relative flex min-h-[200px] flex-1 items-stretch gap-2.5">
              <span
                className="pointer-events-none absolute inset-x-0 z-0 border-t-[1.5px] border-dashed border-muted"
                style={{ bottom: `${(a.avgDay / maxPD) * 100}%` }}
              />
              {taken.map((x) => (
                <div
                  key={x.trip.id}
                  title={`${x.trip.name} · ${inr(x.perDay)} a day over ${x.dayN} days`}
                  className="relative z-[1] flex min-w-0 flex-1 flex-col items-center justify-end gap-1.5"
                >
                  <span className="tabular rounded bg-tile px-1 text-[11px] whitespace-nowrap text-ink-2">
                    {inr(x.perDay)}
                  </span>
                  <span
                    data-grow="up"
                    className={`block w-full max-w-14 rounded-md ${BAR}`}
                    style={{
                      height: `${(x.perDay / maxPD) * 100}%`,
                      minHeight: 4,
                      background: x.status === "active" ? "var(--lime)" : "var(--ink-2)",
                    }}
                  />
                </div>
              ))}
            </div>
            <span className="-mt-1.5 flex gap-2.5">
              {taken.map((x) => (
                <span key={x.trip.id} className="min-w-0 flex-1 truncate text-center text-xs text-muted">
                  {x.trip.name}
                </span>
              ))}
            </span>
          </section>
        )}
        <section data-chart aria-labelledby="acat-h" className={`${CARD} gap-1`}>
          <h2 id="acat-h" className={`${H2} mb-2`}>
            Where trip money goes
          </h2>
          <CatRows
            rows={a.categories.map((c) => ({
              name: catName(c.category_id),
              amount: c.amount,
              pct: Math.round((c.amount / Math.max(1, total)) * 100),
            }))}
          />
        </section>
      </div>
      {mix.length > 0 && (
        <section data-chart aria-labelledby="mix-h" className={CARD}>
          <span className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2.5">
            <span className="flex flex-col gap-1">
              <h2 id="mix-h" className={H2}>
                What each trip went on
              </h2>
              {lead && lead[1] > 0 && (
                <span className="text-[13px] text-pretty text-muted">
                  {lead[0]} takes the biggest share on average, {Math.round(lead[1] * 100)}% of a trip. Hover a bar for
                  the amount.
                </span>
              )}
            </span>
            <Key items={GROUPS.map(([k, c]) => [k, c, "dot"])} />
          </span>
          <span className="flex flex-col">
            {mix.map(({ x, g, tot, others, top }) => (
              <button
                key={x.trip.id}
                type="button"
                onClick={() => onOpen(x.trip)}
                aria-label={`Open ${x.trip.name}`}
                className={`${rowBtn} grid grid-cols-[minmax(0,140px)_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5 py-3`}
              >
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-semibold">{x.trip.name}</span>
                  <span className="tabular text-xs text-muted">
                    {x.dayN
                      ? `${inr(x.spent)} · ${inr(x.spent / Math.max(1, x.status === "upcoming" ? x.len : x.dayN))}/day`
                      : `${inr(x.spent)} booked`}
                  </span>
                </span>
                <span className="flex min-w-0 flex-col gap-1.5">
                  <span className="flex h-3.5 gap-0.5 overflow-hidden rounded-md">
                    {GROUPS.filter(([k]) => (g[k] ?? 0) > 0).map(([k, c]) => (
                      <span
                        key={k}
                        title={`${k === "Other" && others.length ? others.join(", ") : k} · ${inr(g[k])} · ${Math.round((g[k] / tot) * 100)}%`}
                        data-grow
                        className={BAR}
                        style={{ width: `${(g[k] / tot) * 100}%`, background: c }}
                      />
                    ))}
                  </span>
                  <span className="tabular text-xs text-pretty text-ink-2">{top}</span>
                </span>
              </button>
            ))}
          </span>
        </section>
      )}
    </>
  );
}
