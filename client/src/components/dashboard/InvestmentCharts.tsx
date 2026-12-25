"use client";

// Investments page charts (handoff v8 §3.2–3.4, Investments.dc.html): Value over time with the
// projection (D6: only fixed-rate grows), Split by type, Interest by month and Maturities.
// The numbers come from lib/invChart.mjs; this file only draws them.

import { useExampleMoney } from "@/components/site/ExampleMoney";
import { useEffect, useState } from "react";
import { inr, inrShort } from "@/lib/money.mjs";
import { shortDate } from "@/lib/cycle.mjs";
import { isMarket } from "@/lib/investments.mjs";
import {
  GROUPS,
  groupOf,
  interestIn,
  mAdd,
  mlab,
  monthsFrom,
  MS,
  projected,
  putAt,
  valueAt,
  valueSeries,
  yGrid,
  type ChartItem,
} from "@/lib/invChart.mjs";

type Range = "1Y" | "All" | "+1Y" | "+5Y";
const W = 1000,
  H = 280;
const tone = (n: number) => (n >= 0 ? "var(--lime-text)" : "var(--danger)");
const groupName = (g: string) => GROUPS.find((x) => x[0] === g)?.[1] ?? "";
const groupColour = (g: string) => `var(--investment-${g}, var(--investment-chart))`;

/** A pill of radio buttons, as in the prototype. */
function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  future,
}: {
  label: string;
  options: [T, string][];
  value: T;
  onChange: (v: T) => void;
  future?: (v: T) => boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex flex-none gap-0.5 rounded-full border border-line p-[3px]"
    >
      {options.map(([k, l]) => {
        const on = value === k;
        return (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(k)}
            className="min-h-8 min-w-12 flex-none cursor-pointer rounded-full border-0 px-2.5 text-[13px] font-semibold whitespace-nowrap"
            style={{
              background: on ? "var(--ink)" : "transparent",
              color: on ? "var(--bg)" : future?.(k) ? "var(--lime-text)" : "var(--ink-2)",
            }}
          >
            {l}
          </button>
        );
      })}
    </div>
  );
}

/** Below 640px the chart shows fewer month labels. */
function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const q = window.matchMedia("(max-width: 639px)");
    const on = () => setNarrow(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return narrow;
}

/** Value over time (§3.2) and the 12-month interest line. */
export function ValueChart({
  items,
  cur,
  type,
  setType,
}: {
  /** Open investments. */
  items: ChartItem[];
  /** This month, 'YYYY-MM'. */
  cur: string;
  type: string | null;
  setType: (g: string | null) => void;
}) {
  const { inr, inrShort } = useExampleMoney();
  const signed = (n: number) => `${n >= 0 ? "+" : "−"}${inr(Math.abs(n))}`;
  const [mode, setMode] = useState<"value" | "growth">("value");
  const [range, setRange] = useState<Range>("1Y");
  const [hi, setHi] = useState<number | null>(null);
  const narrow = useNarrow();
  const present = GROUPS.filter(([g]) => items.some((v) => groupOf(v.kind) === g));
  const list = type ? items.filter((v) => groupOf(v.kind) === type) : items;
  const s = valueSeries(list, cur, range);
  const grow = s.ms.map((_, i) => s.tot[i] - s.put[i] + s.paid[i]);
  const growth = mode === "growth";
  const main = growth ? grow : s.tot;
  const base = growth ? s.ms.map(() => 0) : s.put;
  let lo = Math.min(...main, ...base),
    top = Math.max(...main, ...base);
  const pad = (top - lo) * 0.12 || Math.max(1, Math.abs(top)) * 0.1;
  lo = growth ? Math.min(0, lo - pad * 0.5) : Math.max(0, lo - pad);
  top += pad;
  const X = (i: number) => (s.ms.length < 2 ? W / 2 : (i / (s.ms.length - 1)) * W);
  const Y = (v: number) => H - ((v - lo) / (top - lo)) * H;
  const pts = (a: number[]) => a.map((v, i) => `${X(i).toFixed(1)} ${Y(v).toFixed(1)}`);
  const band = (upper: number[], lower: number[]) => `M${pts(upper).join(" L")} L${pts(lower).reverse().join(" L")} Z`;
  const grid = yGrid(lo, top, 100).filter((v) => v > lo && v < top);
  const fut = s.ms.length - 1 - s.now;
  const long = s.ms.length > 18;
  const yr = cur.slice(0, 4);
  const every = Math.ceil(s.ms.length / (narrow ? 4 : 7));
  const xl = s.ms
    .map((m, i) => ({ m, i }))
    .filter((x) => x.i % every === 0 || x.i === s.ms.length - 1)
    .filter((x, j, arr) => !(x.i === s.ms.length - 1 && j > 0 && x.i - arr[j - 1].i < every / 2));
  const at = hi != null && hi < s.ms.length ? hi : null;
  const pct = (x: number) => `${((x / W) * 100).toFixed(2)}%`;
  const loss = main.some((v, i) => v < base[i] - 0.5);
  const foot =
    (type ? `Showing ${groupName(type)} only. ` : "") +
    (growth ? "New money doesn’t count as growth." : "New money lifts both lines; only the gap is growth.") +
    (fut
      ? " Projection: fixed-rate grows from its rate, future RD, SIP and PPF payments are added, funds and stocks stay at today’s value."
      : "");
  const legend: [string, string, string][] = [
    ...(growth
      ? [["sq", "var(--investment-chart)", "Grown, including interest paid out"] as [string, string, string]]
      : [
          ["dash", "", "What you put in"] as [string, string, string],
          ["sq", "var(--investment-chart)", "Grown"] as [string, string, string],
        ]),
    ...(fut ? [["dot", "", "Projected"] as [string, string, string]] : []),
    ...(loss ? [["sq", "var(--danger)", growth ? "Loss" : "Below what you put in"] as [string, string, string]] : []),
  ];
  const aria = growth
    ? `Grown ${signed(grow[0])} in ${mlab(s.ms[0], yr)}, ${signed(grow[s.now])} now`
    : `Worth ${inr(s.tot[0])} in ${mlab(s.ms[0], yr)}, ${inr(s.tot[s.now])} now; ${inr(s.put[s.now])} put in`;
  const end = mAdd(cur, 12);
  const proj = items
    .map((v) => ({ v, a: projected(v, cur, 12) }))
    .filter((x) => x.a > 0)
    .sort((a, b) => b.a - a.a);
  // One hover column per month, as wide as the gap between points so there are no dead strips.
  const cw = s.ms.length < 2 ? W : W / (s.ms.length - 1);

  return (
    <section
      aria-labelledby="vot-h"
      className="flex min-w-0 flex-col gap-3 rounded-[18px] border border-line bg-tile p-5"
      data-testid="value-chart"
      data-chart
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <h2 id="vot-h" className="m-0 text-base font-bold">
          {growth ? "Growth over time" : "Value over time"}
        </h2>
        <Segmented
          label="Show"
          value={mode}
          onChange={(v) => {
            setMode(v);
            setHi(null);
          }}
          options={[
            ["value", "Value"],
            ["growth", "Growth"],
          ]}
        />
        {present.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {present.map(([g, l]) => {
              const on = type === g;
              return (
                <button
                  key={g}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setType(on ? null : g);
                    setHi(null);
                  }}
                  className="flex h-8 flex-none cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold whitespace-nowrap text-ink"
                  style={{
                    borderColor: on ? "var(--ink-2)" : "var(--line)",
                    background: on ? "var(--tile-2)" : "transparent",
                    opacity: !type || on ? 1 : 0.5,
                  }}
                >
                  <span aria-hidden className="h-2 w-2 rounded-[2px]" style={{ background: groupColour(g) }} />
                  {l}
                </button>
              );
            })}
          </div>
        )}
        <div className="ml-auto">
          <Segmented
            label="Range"
            value={range}
            onChange={(v) => {
              setRange(v);
              setHi(null);
            }}
            future={(v) => v.startsWith("+")}
            options={[
              ["1Y", "1Y"],
              ["All", "All"],
              ["+1Y", "+1Y"],
              ["+5Y", "+5Y"],
            ]}
          />
        </div>
      </div>
      <div className="grid grid-cols-[48px_minmax(0,1fr)] gap-2">
        <div aria-hidden className="relative h-[clamp(200px,30vw,280px)]">
          {grid.map((v) => (
            <span
              key={v}
              className="tabular absolute right-0 -translate-y-1/2 text-[11px] text-muted"
              style={{ top: `${((Y(v) / H) * 100).toFixed(2)}%` }}
            >
              {inrShort(v)}
            </span>
          ))}
        </div>
        <div
          role="img"
          aria-label={aria}
          className="relative h-[clamp(200px,30vw,280px)]"
          onMouseLeave={() => setHi(null)}
        >
          <svg
            aria-hidden
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full overflow-visible"
          >
            {grid.map((v) => (
              <line
                key={v}
                x1="0"
                x2={W}
                y1={Y(v)}
                y2={Y(v)}
                stroke="var(--line)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {fut > 0 && (
              <>
                <rect x={X(s.now)} y="0" width={Math.max(0, W - X(s.now))} height={H} fill="var(--tile-2)" />
                <line
                  x1={X(s.now)}
                  x2={X(s.now)}
                  y1="0"
                  y2={H}
                  stroke="var(--line-2)"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                />
              </>
            )}
            <path
              d={band(
                main.map((v, i) => Math.max(v, base[i])),
                base,
              )}
              fill="var(--investment-chart)"
              fillOpacity="0.24"
            />
            <path
              d={band(
                base,
                main.map((v, i) => Math.min(v, base[i])),
              )}
              fill="var(--danger)"
              fillOpacity="0.28"
            />
            {growth && (
              <line
                x1="0"
                x2={W}
                y1={Y(0)}
                y2={Y(0)}
                stroke="var(--ink-2)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {!growth && (
              <path
                d={`M${pts(s.put).join(" L")}`}
                fill="none"
                stroke="var(--ink-2)"
                strokeWidth="1.5"
                strokeDasharray="5 4"
                vectorEffect="non-scaling-stroke"
              />
            )}
            <path
              d={`M${pts(main)
                .slice(0, s.now + 1)
                .join(" L")}`}
              fill="none"
              stroke="var(--ink)"
              strokeWidth="2.5"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {fut > 0 && (
              <path
                d={`M${pts(main).slice(s.now).join(" L")}`}
                fill="none"
                stroke="var(--ink)"
                strokeWidth="2.5"
                strokeDasharray="1 6"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {at != null && (
              <line
                x1={X(at)}
                x2={X(at)}
                y1="0"
                y2={H}
                stroke="var(--ink)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {s.ms.map((m, i) => (
              <rect
                key={m}
                x={Math.max(0, X(i) - cw / 2)}
                y="0"
                width={cw}
                height={H}
                fill="transparent"
                onMouseEnter={() => setHi(i)}
                onClick={() => setHi(i)}
              />
            ))}
          </svg>
          {fut > 0 && (
            <span
              aria-hidden
              className="pointer-events-none absolute -top-[18px] -translate-x-1/2 text-[11px] font-semibold text-ink-2"
              style={{ left: pct(X(s.now)) }}
            >
              Today
            </span>
          )}
          {at != null && (
            <div
              data-testid="chart-tip"
              className="tabular pointer-events-none absolute top-2 z-[2] flex min-w-[200px] flex-col gap-1 rounded-xl border border-line-2 bg-tile-2 px-3 py-2.5"
              style={{
                left: pct(X(at)),
                transform: `translateX(${X(at) > W * 0.62 ? "calc(-100% - 12px)" : "12px"})`,
              }}
            >
              <span className="text-xs font-semibold text-muted">
                {at > s.now ? "Projected · end of " : "End of "}
                {MS[+s.ms[at].slice(5) - 1]} {s.ms[at].slice(0, 4)}
              </span>
              {(growth
                ? [["Grown", signed(grow[at]), tone(grow[at])]]
                : [
                    ["Worth", inr(s.tot[at]), "var(--ink)"],
                    ["Put in", inr(s.put[at]), "var(--ink)"],
                    ["Grown", signed(grow[at]), tone(grow[at])],
                  ]
              ).map(([l, v, c]) => (
                <div key={l} className="flex items-center gap-2 text-[13px]">
                  <span className="flex-1 text-ink-2">{l}</span>
                  <span className="font-bold" style={{ color: c }}>
                    {v}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
        <span />
        <div aria-hidden className="relative h-[18px]">
          {xl.map((x) => (
            <span
              key={x.m}
              className="absolute -translate-x-1/2 text-[11px] whitespace-nowrap text-muted"
              style={{ left: pct(X(x.i)) }}
            >
              {mlab(x.m, yr, long)}
            </span>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-[18px] gap-y-1.5 text-[13px] text-muted">
        {legend.map(([t, c, l]) => (
          <span key={l} className="flex items-center gap-1.5 whitespace-nowrap">
            <span
              aria-hidden
              className="rounded-[2px]"
              style={
                t === "sq"
                  ? { width: 10, height: 10, background: c }
                  : {
                      width: 18,
                      height: 0,
                      borderTop: t === "dot" ? "2.5px dotted var(--ink)" : "1.5px dashed var(--ink-2)",
                    }
              }
            />
            {l}
          </span>
        ))}
        <span className="text-pretty" data-testid="chart-foot">
          {foot}
        </span>
      </div>
      {proj.length > 0 && (
        <div
          className="tabular flex flex-wrap items-baseline gap-x-2.5 gap-y-1 border-t border-line pt-3 text-sm"
          data-testid="interest-ahead"
        >
          <span className="font-bold text-lime-text">+{inr(proj.reduce((a, x) => a + x.a, 0))}</span>
          <span className="text-ink-2">
            more interest by {MS[+end.slice(5) - 1]} {end.slice(0, 4)} from fixed-rate investments
          </span>
          <span className="basis-full text-[13px] text-pretty text-muted">
            {proj.map((x) => `${x.v.name} +${inr(x.a)}`).join(" · ")}
          </span>
        </div>
      )}
    </section>
  );
}

/** Split by type (§3.4): tapping a row filters the chart and the list. */
export function TypeSplit({
  items,
  cur,
  type,
  setType,
}: {
  items: ChartItem[];
  cur: string;
  type: string | null;
  setType: (g: string | null) => void;
}) {
  const { inr } = useExampleMoney();
  const rows = GROUPS.filter(([g]) => items.some((v) => groupOf(v.kind) === g)).map(([g, l]) => ({
    g,
    l,
    c: groupColour(g),
    val: items.filter((v) => groupOf(v.kind) === g).reduce((a, v) => a + valueAt(v, cur), 0),
  }));
  const all = Math.max(
    1,
    rows.reduce((a, r) => a + r.val, 0),
  );
  return (
    <section
      data-chart
      aria-labelledby="mix-h"
      className="flex min-w-0 flex-col gap-3.5 rounded-[18px] border border-line bg-tile p-5"
    >
      <div className="flex items-baseline gap-2.5">
        <h2 id="mix-h" className="m-0 text-base font-bold">
          Split by type
        </h2>
        <span className="ml-auto text-[13px] text-muted">Tap to filter</span>
      </div>
      <div aria-hidden className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">
        {rows.map((r) => (
          <span
            key={r.g}
            data-grow
            style={{
              width: `${((r.val / all) * 100).toFixed(1)}%`,
              background: r.c,
              opacity: !type || type === r.g ? 1 : 0.3,
            }}
          />
        ))}
      </div>
      <div className="flex flex-col">
        {rows.map((r) => {
          const on = type === r.g;
          return (
            <button
              key={r.g}
              type="button"
              aria-pressed={on}
              onClick={() => setType(on ? null : r.g)}
              className="tabular -mx-2 flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] border-0 px-2 text-left text-ink hover:bg-tile-2"
              style={{ background: on ? "var(--tile-2)" : "transparent" }}
            >
              <span aria-hidden className="h-2.5 w-2.5 rounded-[3px]" style={{ background: r.c }} />
              <span className="flex-1 font-semibold">{r.l}</span>
              <span className="text-muted">{Math.round((r.val / all) * 100)}%</span>
              <span className="min-w-[90px] text-right font-bold">{inr(r.val)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Interest by month (§3.4): the last 12 months, fixed-rate only. */
export function InterestByMonth({ items, cur }: { items: ChartItem[]; cur: string }) {
  const ms = monthsFrom(mAdd(cur, -11), cur);
  const iv = ms.map((m) => interestIn(items, m));
  const max = Math.max(1, ...iv.map((x) => x.total));
  const yr = cur.slice(0, 4);
  return (
    <section
      data-chart
      aria-labelledby="ibm-h"
      className="flex min-w-0 flex-col gap-3 rounded-[18px] border border-line bg-tile p-5"
    >
      <div className="flex items-baseline gap-2.5">
        <h2 id="ibm-h" className="m-0 text-base font-bold">
          Interest by month
        </h2>
        <span className="tabular ml-auto text-[13px] text-muted">
          {inr(iv.reduce((a, x) => a + x.total, 0))} in 12 months
        </span>
      </div>
      <div
        role="img"
        aria-label={`Interest by month: ${ms.map((m, i) => `${MS[+m.slice(5) - 1]} ${inr(iv[i].total)}`).join(", ")}`}
        className="flex h-[150px] items-end gap-1.5"
      >
        {ms.map((m, i) => (
          <div key={m} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
            <span className="tabular text-[10px] whitespace-nowrap text-ink-2">
              {iv[i].total ? inrShort(iv[i].total) : ""}
            </span>
            <span
              title={`${mlab(m, yr)}: ${inr(iv[i].total)}`}
              data-grow="up"
              className="w-full rounded-t"
              style={{
                height: `${Math.max(2, (iv[i].total / max) * 100).toFixed(0)}%`,
                background: iv[i].lime ? "var(--lime)" : "var(--line-2)",
              }}
            />
          </div>
        ))}
      </div>
      <div aria-hidden className="flex gap-1.5">
        {ms.map((m) => (
          <span key={m} className="min-w-0 flex-1 text-center text-[11px] text-muted">
            {MS[+m.slice(5) - 1]}
          </span>
        ))}
      </div>
      <span className="text-[13px] text-pretty text-muted">
        Fixed-rate only. Grey builds up inside deposits paid at maturity. Lime months had interest paid into your
        account.
      </span>
    </section>
  );
}

/** Maturities (§3.4): the next 6 months on a line, later ones pinned right. */
export function Maturities({
  items,
  today,
  onOpen,
}: {
  items: ChartItem[];
  today: string;
  onOpen: (id: string) => void;
}) {
  const due = items
    .filter((v) => v.maturity && v.maturity >= today)
    .sort((a, b) => (a.maturity! < b.maturity! ? -1 : 1));
  if (!due.length) return null;
  const cur = today.slice(0, 7);
  const t0 = Date.parse(today),
    end = Date.parse(`${mAdd(cur, 6)}-16`);
  const frac = (iso: string) => Math.max(0, Math.min(1, (Date.parse(iso) - t0) / (end - t0))).toFixed(3);
  return (
    <section
      aria-labelledby="mat-h"
      className="flex min-w-0 flex-col gap-3.5 rounded-[18px] border border-line bg-tile p-5"
    >
      <div className="flex items-baseline gap-2.5">
        <h2 id="mat-h" className="m-0 text-base font-bold">
          Maturities
        </h2>
        <span className="ml-auto text-[13px] text-muted">Next 6 months, then later</span>
      </div>
      <div className="relative mx-2 h-[100px]">
        <span aria-hidden className="absolute top-[50px] right-24 left-0 h-0.5 bg-line-2" />
        <span
          aria-hidden
          className="absolute top-[42px] right-0 h-[18px] w-[84px] border-l border-dashed border-line-2"
        />
        <span aria-hidden className="absolute top-16 right-0 text-[11px] text-muted">
          Later
        </span>
        {[1, 2, 3, 4, 5, 6].map((n) => {
          const m = mAdd(cur, n);
          return (
            <span
              key={m}
              aria-hidden
              className="absolute top-16 text-[11px] text-muted"
              style={{ left: `calc((100% - 96px) * ${frac(`${m}-01`)})` }}
            >
              {MS[+m.slice(5) - 1]}
            </span>
          );
        })}
        {due.map((v) => {
          const later = Date.parse(v.maturity!) > end;
          const at = v.payout === "maturity" && !isMarket(v.kind) ? valueAt(v, v.maturity!.slice(0, 7)) : putAt(v, cur);
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => onOpen(v.id)}
              aria-label={`${v.name} matures ${shortDate(v.maturity!)}, open it in the list`}
              className="absolute top-0 flex min-w-11 cursor-pointer flex-col gap-0.5 border-0 bg-transparent p-0 text-ink"
              style={
                later
                  ? { right: 0, alignItems: "flex-end" }
                  : {
                      left: `calc((100% - 96px) * ${frac(v.maturity!)})`,
                      transform: "translateX(-50%)",
                      alignItems: "center",
                    }
              }
            >
              <span className="tabular text-xs font-bold whitespace-nowrap">{inr(at)}</span>
              <span className="text-[11px] whitespace-nowrap text-muted">
                {v.name.split(" ").slice(0, 2).join(" ")} · {shortDate(v.maturity!)}
              </span>
              <span
                aria-hidden
                className="mt-1 h-4 w-4 rounded-full border-[3px] border-tile"
                style={{ background: groupColour(groupOf(v.kind)) }}
              />
            </button>
          );
        })}
      </div>
    </section>
  );
}
