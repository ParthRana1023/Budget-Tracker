"use client";

// "Until payday" card (design handoff, Dashboard → Until payday chart).

import { useExampleMoney } from "@/components/site/ExampleMoney";
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { ChartSpline, Hourglass, ShoppingBag, Target, TriangleAlert } from "lucide-react";
import { addDaysStr, shortDate } from "@/lib/cycle.mjs";
import { monotonePath, projectUntilPayday } from "@/lib/untilPayday.mjs";
import { learnForecast } from "@/lib/forecast.mjs";
import type { buildCycleModel } from "@/lib/cycleModel.mjs";
import type { Category, RecurringItem, Tx } from "./types";
import Reveal from "../ui/Reveal";
import Slider from "../ui/Slider";

type Model = ReturnType<typeof buildCycleModel>;
type Period = { startStr: string; totalDays: number; daysElapsed: number };

export default function UntilPayday({
  model,
  period,
  today,
  transactions,
  recurringItems,
  settings,
  categories,
  example = false,
}: {
  model: Model;
  period: Period;
  today: string;
  transactions: Tx[];
  recurringItems: RecurringItem[];
  settings: unknown;
  categories: Category[];
  example?: boolean;
}) {
  const { inr, baseCurrency, toMinor } = useExampleMoney();
  const currency = baseCurrency();
  const [dailySpend, setDailySpend] = useState<number | null>(null);
  const [weekPattern, setWeekPattern] = useState(true);
  const [hover, setHover] = useState<number | null>(null);
  const plotRef = useRef<HTMLDivElement>(null);

  // What the user's finished cycles teach the forecast (v13); the slider and "My week" don't change it.
  const learned = useMemo(
    () => learnForecast({ entries: transactions, settings, categories, today }),
    [transactions, settings, categories, today],
  );
  const p = useMemo(
    () =>
      projectUntilPayday({
        model,
        period,
        today,
        transactions,
        recurringItems,
        dailySpend,
        weekPattern,
        learned,
        currency,
      }),
    [model, period, today, transactions, recurringItems, dailySpend, weekPattern, learned, currency],
  );
  const DAY = period.daysElapsed,
    N = period.totalDays;

  // Chart space: x 0-100 across the cycle, y 4-96 from the highest value to the lowest (or ₹0).
  const bandPts = p.bestPoints && p.worstPoints ? [...p.bestPoints, ...p.worstPoints] : [];
  const all = [...p.pastPoints, ...p.futurePoints, ...bandPts].map(([, v]) => v);
  const lo = Math.min(0, ...all),
    hi = Math.max(p.openValue, p.todayValue, 1, ...bandPts.map(([, v]) => v)),
    span = hi - lo || 1;
  const X = (k: number) => (k / N) * 100;
  const Y = (v: number) => 4 + (1 - (v - lo) / span) * 92;
  const toChart = (pts: Array<[number, number]>) => pts.map(([k, v]) => [X(k), Y(v)] as [number, number]);
  const pastPath = monotonePath(toChart(p.pastPoints)),
    futurePath = monotonePath(toChart(p.futurePoints));
  const base = Y(lo).toFixed(2),
    todayX = X(DAY).toFixed(2);
  const hasForecast = p.hasEstimate || dailySpend !== null;
  const short = hasForecast && p.shortDay !== null;
  const tight = p.state === "tight";
  const stroke = short ? "var(--danger)" : "var(--payday-projection)";
  // Likely range (v13): 8 in 10 from the user's own cycles; lime, warn when tight, danger when short.
  const lin = (pts: Array<[number, number]>) =>
    pts.map(([k, v], i) => `${i ? "L" : "M"}${X(k).toFixed(2)} ${Y(v).toFixed(2)}`).join(" ");
  const tone = tight && !short ? "var(--warn)" : stroke;
  const bandFill = `color-mix(in oklab, ${tone} ${short ? 18 : 20}%, transparent)`;
  const band =
    p.bestPoints && p.worstPoints
      ? `${lin(p.bestPoints)} ${[...p.worstPoints]
          .reverse()
          .map(([k, v]) => `L${X(k).toFixed(2)} ${Y(v).toFixed(2)}`)
          .join(" ")} Z`
      : null;
  const markDay = short ? p.shortDay : tight ? p.tightDay : null;
  const learning = !learned.band;
  const dateOf = (k: number) => shortDate(addDaysStr(period.startStr, k - 1));
  const weekdayOf = (k: number) => {
    const [y, m, d] = addDaysStr(period.startStr, k - 1)
      .split("-")
      .map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("en-GB", { weekday: "short" });
  };
  const paceOk = model.paceDiff >= 0;
  const changed = dailySpend !== null && Math.round(dailySpend) !== Math.round(p.ownBurn);

  // Hover / keyboard guide.
  const dayAt = (e: PointerEvent<HTMLDivElement>) => {
    const r = plotRef.current!.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * N);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const k = hover ?? DAY;
    const next = { ArrowRight: Math.min(N, k + 1), ArrowLeft: Math.max(0, k - 1), Home: 0, End: N }[e.key];
    if (e.key === "Escape") setHover(null);
    else if (next !== undefined) {
      e.preventDefault();
      setHover(next);
    }
  };
  const hv = hover === null ? 0 : hover === 0 ? p.openValue : (p.eod.get(hover) ?? 0);
  const lines: Array<[string, string]> = [];
  if (hover === 0) lines.push(["Salary in, savings set aside", ""]);
  else if (hover !== null && hover <= DAY) {
    const day = p.past.get(hover);
    if (day?.flex) lines.push(["Everyday spending", `−${inr(day.flex)}`]);
    day?.items.forEach((it) => lines.push([it.label, `${it.amount > 0 ? "+" : "−"}${inr(Math.abs(it.amount))}`]));
    if (!day) lines.push(["Nothing spent", ""]);
  } else if (hover !== null) {
    lines.push(["Everyday spending (est.)", `−${inr(p.spendOn(hover))}`]);
    (p.bills.get(hover) ?? []).forEach((b) =>
      lines.push([`${b.name}${b.overdue ? " (overdue)" : b.recurring ? " (recurring)" : ""}`, `−${inr(b.amount)}`]),
    );
    if (hover === N) lines.push(["Salary arrives next morning", ""]);
  }
  const hDate =
    hover === null
      ? ""
      : hover === 0
        ? `Start of cycle, ${dateOf(1)}`
        : `${hover === DAY ? "Today, " : `End of ${weekdayOf(hover)}, `}${dateOf(hover)}${hover > DAY ? " · estimate" : ""}`;
  const hx = hover === null ? 0 : X(hover);

  // The summary under the chart says in words what the band and marker show.
  const fin = inr(p.finalValue);
  const lowEnd = p.worstFinal ?? 0,
    highEnd = p.bestFinal ?? 0;
  const neg = (v: number) => (v < 0 ? `−${inr(-v)}` : inr(v));
  const rangeTitle = !hasForecast
    ? "Still learning your spending pace"
    : band
      ? highEnd < 0
        ? `Likely short by ${inr(-highEnd)} to ${inr(-lowEnd)}`
        : `Likely to end between ${neg(lowEnd)} and ${inr(highEnd)}`
      : learning
        ? "No range yet"
        : `Most likely ${fin} on payday at this pace`;
  const rangeSub = !hasForecast
    ? "Use the slider to try a daily amount while more spending history builds up."
    : band
      ? short
        ? `Most likely ${neg(p.finalValue)} on payday. ${p.gapPerDay ? `About ${inr(p.gapPerDay)} a day less closes the gap.` : "The forecast stays short even with no everyday spending."}`
        : tight
          ? `Most likely ${fin}. On a heavy week it could run out around ${dateOf(p.tightDay!)}.`
          : `Most likely ${fin}. The range is based on errors when replaying past cycles.`
      : learning
        ? "The range starts after three completed cycles with regular entries."
        : "The likely range shows at your own pace. Use my pace to see it again.";
  const big = p.bigExample;
  const bigLine =
    learning || p.bigBuysPerCycle === null
      ? "One-off purchases aren’t in the line. After a few cycles you’ll see what they usually add up to."
      : p.bigBuysPerCycle > 0 && big
        ? `About ${inr(p.bigBuysPerCycle)} a cycle usually; the biggest was ${inr(big.amount)} on ${big.name} in ${new Date(`${big.date}T00:00`).toLocaleDateString("en-GB", { month: "long" })}. They aren’t in the line or the range.`
        : "No big one-off buys in your recent cycles. If one comes, it isn’t in the line or the range.";

  const label = (text: string, v: string, extra = "") => (
    <>
      <span className="text-muted">{text}</span> <strong className={`tabular ${extra}`}>{v}</strong>
    </>
  );

  return (
    <Reveal
      byPage={!example}
      landing={example}
      id="run"
      aria-labelledby="run-h"
      className="flex min-w-0 flex-[3_1_520px] scroll-mt-24 flex-col gap-4 rounded-[18px] border border-line bg-tile p-[clamp(18px,5vw,24px)]"
      style={{ transitionDelay: ".5s" }}
    >
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2.5 border-b border-line-2 pb-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <span id="run-h" className="eyebrow">
              Until payday · {N + 1 - DAY} days
            </span>
            <span
              className="rounded-full px-2.5 py-[3px] text-xs font-semibold"
              style={{
                background: paceOk && !short ? "var(--lime-soft)" : "var(--warn-soft)",
                color: paceOk && !short ? "var(--lime-text)" : "var(--warn)",
              }}
              title={
                short
                  ? "The current forecast falls below zero before payday."
                  : paceOk
                    ? `${inr(model.paceDiff)} under where you’d expect to be by today.`
                    : `${inr(-model.paceDiff)} over where you’d expect to be by today.`
              }
            >
              {short ? "Forecast short" : paceOk ? "Within budget pace" : "Ahead of budget pace"}
            </span>
            {!learning && p.accuracyPct !== null && (
              <span
                className="inline-flex items-center gap-[5px] rounded-full border border-line-2 px-2.5 py-[3px] text-xs font-semibold text-ink-2"
                title={`Checked on your last ${learned.cycles.length} cycles: forecasts made on days 7, 14 and 21 were off by ${p.accuracyPct}% of that cycle’s everyday spending or less, half the time.`}
              >
                <Target size={12} aria-hidden />
                Typical past error ±{p.accuracyPct}%
              </span>
            )}
            {learning && (
              <span className="rounded-full bg-tile-2 px-2.5 py-[3px] text-xs font-semibold text-muted">
                Learning your pattern · cycle {p.cycleNumber ?? 1}
              </span>
            )}
          </span>
          <span
            className="font-serif text-[clamp(30px,4vw,40px)] leading-none text-pretty"
            style={{ color: short ? "var(--danger)" : "var(--ink)" }}
          >
            {!hasForecast
              ? "Payday estimate pending"
              : short
                ? `${dailySpend === null ? "Likely short" : "Would run short"} around ${dateOf(p.shortDay!)}`
                : `About ${inr(p.finalValue)} left on payday`}
          </span>
          <span className="text-[13px] text-pretty text-ink-2">
            {!hasForecast
              ? "The line is a scenario based on the daily amount shown."
              : short
                ? `At ${inr(p.burn)} a day you’d need ${inr(-p.finalValue)} more to reach payday.${p.gapPerDay ? " Try a lower daily amount." : ""}`
                : tight
                  ? `At ${inr(p.burn)} a day you should make it, with less room than usual.`
                  : `At ${inr(p.burn)} a day on average, after the bills and recurring payments marked on the line.`}
          </span>
        </div>
        <div className="flex min-w-[220px] flex-[0_1_280px] flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="run-burn" className="text-[13px] text-ink-2">
              If I spend <strong className="tabular text-ink">{inr(p.burn)}</strong> a day on average
            </label>
            {changed && (
              <button
                type="button"
                onClick={() => setDailySpend(null)}
                className="cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-lime-text"
              >
                Use my pace
              </button>
            )}
          </div>
          <Slider
            id="run-burn"
            min={0}
            max={p.sliderMax}
            step={example ? toMinor(50) : 5000}
            value={Math.round(p.burn)}
            onChange={setDailySpend}
            valueText={`${inr(p.burn)} a day`}
            mark={p.pace}
            danger={short}
          />
          <span className="text-xs text-muted">Your pace so far: {inr(p.pace)} a day</span>
          <div
            role="radiogroup"
            aria-label="Spread spending"
            className="flex gap-0.5 self-start rounded-full border border-line p-[3px]"
          >
            {(
              [
                [true, "My week", "Heavier on the weekdays you usually spend more"],
                [false, "Even", "Same amount every day"],
              ] as const
            ).map(([on, text, title]) => (
              <button
                key={text}
                type="button"
                role="radio"
                aria-checked={weekPattern === on}
                title={title}
                onClick={() => setWeekPattern(on)}
                className="h-7 cursor-pointer rounded-full border-0 px-3 text-xs font-semibold"
                style={{
                  background: weekPattern === on ? "var(--tile-2)" : "transparent",
                  color: weekPattern === on ? "var(--ink)" : "var(--muted)",
                }}
              >
                {text}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-x-[18px] gap-y-1.5 text-[13px] text-ink-2">
        <span>
          Today you have <strong className="tabular text-ink">{inr(p.todayValue)}</strong>
        </span>
        <span className="text-muted">=</span>
        <span>
          <strong className="tabular text-ink">{inr(model.safe)}</strong> safe to spend
        </span>
        <span className="text-muted">+</span>
        <span>
          <strong className="tabular text-ink">{inr(model.unpaidBills)}</strong> kept for bills still to pay
        </span>
        {p.dots.some((d) => d.bill.recurring) && (
          <span className="text-muted">· recurring payments due later come out of safe to spend</span>
        )}
      </div>

      <div
        ref={plotRef}
        tabIndex={0}
        role="img"
        aria-label={`Money left this cycle: ${inr(p.openValue)} at the start, ${inr(p.todayValue)} today, about ${inr(p.finalValue)} by payday at ${inr(p.burn)} a day${p.dots.length ? `, with ${p.dots.length} payment${p.dots.length > 1 ? "s" : ""} still to come` : ""}. Use arrow keys to step through days.`}
        onPointerMove={(e) => setHover(dayAt(e))}
        onPointerDown={(e) => setHover(dayAt(e))}
        onPointerLeave={() => setHover(null)}
        onFocus={() => setHover(DAY)}
        onBlur={() => setHover(null)}
        onKeyDown={onKey}
        className="relative mx-2 mt-7 h-[210px] cursor-crosshair touch-pan-y rounded-lg outline-none focus-visible:shadow-[0_0_0_2px_var(--lime)] focus-visible:outline-none"
      >
        {lo < 0 && (
          <>
            <span className="absolute inset-x-0 border-t border-dashed border-line-2" style={{ top: `${Y(0)}%` }} />
            <span className="absolute left-0 -translate-y-[130%] text-[11px] text-muted" style={{ top: `${Y(0)}%` }}>
              {inr(0)}
            </span>
          </>
        )}
        <span className="absolute inset-y-0 border-l border-dashed border-line-2" style={{ left: `${todayX}%` }} />
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden
          className="absolute inset-0 h-full w-full overflow-visible"
        >
          <path
            d={`${pastPath} L${todayX} ${base} L0 ${base} Z`}
            style={{ fill: "var(--lime-soft)", stroke: "none" }}
          />
          {band && (
            <>
              <path d={band} data-testid="run-band" style={{ fill: bandFill, stroke: "none" }} />
              {[p.bestPoints!, p.worstPoints!].map((pts, i) => (
                <path
                  key={i}
                  d={lin(pts)}
                  style={{ fill: "none", stroke: tone, strokeWidth: 1, strokeDasharray: "2 4", opacity: 0.4 }}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </>
          )}
          <path
            d={`${futurePath} L100 ${base} L${todayX} ${base} Z`}
            style={{ fill: "var(--lime-soft)", stroke: "none", opacity: short || band ? 0 : 0.5 }}
          />
          <path
            d={pastPath}
            style={{ fill: "none", stroke: "var(--ink-2)", strokeWidth: 2.25, strokeLinejoin: "round" }}
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={futurePath}
            style={{ fill: "none", stroke, strokeWidth: 2.25, strokeDasharray: "6 5", strokeLinejoin: "round" }}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {p.dots.map((d, i) => {
          const x = X(d.day);
          // A label that would sit on the Payday label is dropped; the dot and the tooltip keep it.
          const clash = x > 75 && Math.abs(Y(d.value) - Y(p.finalValue)) < 14;
          return (
            <span key={`${d.day}-${d.bill.name}`}>
              <span
                className="absolute -mt-[5.5px] -ml-[5.5px] h-[11px] w-[11px] rounded-full border-2 bg-tile"
                style={{
                  left: `${x}%`,
                  top: `${Y(d.value)}%`,
                  borderColor: d.bill.overdue ? "var(--warn)" : "var(--ink-2)",
                }}
              />
              <span
                hidden={clash}
                className="pointer-events-none absolute rounded-md bg-tile px-[7px] py-0.5 text-[11px] leading-[1.3] whitespace-nowrap text-ink-2"
                style={{
                  left: `${x}%`,
                  top: `${Y(d.value)}%`,
                  transform: `translate(${x > 80 ? "calc(-100% - 6px)" : "-50%"}, ${i % 2 ? "10px" : "calc(-100% - 10px)"})`,
                }}
              >
                <strong className="text-ink">{d.bill.name}</strong> −{inr(d.bill.amount)}
              </span>
            </span>
          );
        })}
        <span
          className="absolute left-0 -mt-1 -ml-1 h-2 w-2 rounded-full bg-ink-2"
          style={{ top: `${Y(p.openValue)}%` }}
        />
        <span
          className="pointer-events-none absolute left-0 translate-x-1.5 -translate-y-[150%] text-xs whitespace-nowrap"
          style={{ top: `${Y(p.openValue)}%` }}
        >
          {label(dateOf(1), inr(p.openValue))}
        </span>
        <span
          className="absolute -mt-[5.5px] -ml-[5.5px] h-[11px] w-[11px] rounded-full border-2 border-tile bg-ink"
          style={{ left: `${todayX}%`, top: `${Y(p.todayValue)}%` }}
        />
        {/* Past the middle the label sits left of the dot, so it never runs off the card. */}
        <span
          className="pointer-events-none absolute text-xs whitespace-nowrap"
          style={{
            left: `${todayX}%`,
            top: `${Y(p.todayValue)}%`,
            transform: `translate(${+todayX > 60 ? "calc(-100% - 8px)" : "8px"}, -150%)`,
          }}
        >
          {label("Today", inr(p.todayValue))}
        </span>
        <span
          className="absolute left-full -mt-[5px] -ml-[5px] h-2.5 w-2.5 rounded-full"
          style={{ top: `${Y(p.finalValue)}%`, background: stroke }}
        />
        <span
          className="pointer-events-none absolute right-0 text-xs whitespace-nowrap"
          style={{ top: `${Y(p.finalValue)}%`, transform: `translate(0, ${Y(p.finalValue) > 80 ? "-160%" : "60%"})` }}
        >
          <span className="text-muted">Payday</span>{" "}
          <strong className="tabular" style={{ color: short ? "var(--danger)" : "var(--ink)" }}>
            {inr(p.finalValue)}
          </strong>
        </span>
        {markDay !== null && (
          <span aria-hidden data-testid="run-mark">
            <span
              className="pointer-events-none absolute inset-y-0 border-l-2 border-dotted"
              style={{ left: `${X(markDay)}%`, borderColor: tone }}
            />
            <span
              className="pointer-events-none absolute bottom-[calc(100%+4px)] inline-flex items-center gap-[5px] rounded-full px-[9px] py-[3px] text-[11px] font-bold whitespace-nowrap"
              style={{
                left: `${X(markDay)}%`,
                transform: `translateX(${X(markDay) > 80 ? "-100%" : X(markDay) < 20 ? "0" : "-50%"})`,
                background: short ? "var(--danger-soft, var(--tile-2))" : "var(--warn-soft)",
                color: tone,
              }}
            >
              {short ? <TriangleAlert size={11} /> : <Hourglass size={11} />}
              {short ? `Likely short from ${dateOf(markDay)}` : `Could get tight from ${dateOf(markDay)}`}
            </span>
          </span>
        )}
        {hover !== null && (
          <>
            <span
              className="pointer-events-none absolute inset-y-0 w-0 border-l border-ink-2 opacity-50"
              style={{ left: `${hx}%` }}
            />
            <span
              className="pointer-events-none absolute -mt-1.5 -ml-1.5 h-3 w-3 rounded-full border-2 border-tile bg-ink"
              style={{ left: `${hx}%`, top: `${Y(hv)}%` }}
            />
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-none absolute -top-[22px] z-[2] flex min-w-[170px] flex-col gap-1 rounded-xl border border-line-2 bg-bg px-3 py-2.5 shadow-[0_8px_24px_rgba(0,0,0,.25)]"
              style={{ left: `${hx}%`, transform: `translateX(${hx < 18 ? "0%" : hx > 82 ? "-100%" : "-50%"})` }}
            >
              <span className="text-xs font-semibold text-muted">{hDate}</span>
              <span
                className="tabular font-serif text-2xl leading-none"
                style={{ color: hv < 0 ? "var(--danger)" : "var(--ink)" }}
              >
                {inr(hv)} left
              </span>
              {lines.map(([a, b], i) => (
                <span key={i} className="flex justify-between gap-3 text-xs text-ink-2">
                  <span>{a}</span>
                  <span className="tabular shrink-0 whitespace-nowrap">{b}</span>
                </span>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="relative mx-2 h-[18px] text-xs text-muted">
        {/* Near either end, Today takes that end's place instead of overlapping its date. */}
        {+todayX > 22 && <span className="absolute left-0">{dateOf(1)}</span>}
        <span
          className="absolute font-semibold whitespace-nowrap text-ink-2"
          style={{
            left: `${todayX}%`,
            transform: `translateX(${+todayX <= 22 ? "0%" : +todayX > 85 ? "-100%" : "-50%"})`,
          }}
        >
          Today · {dateOf(DAY)}
        </span>
        {+todayX <= 72 && <span className="absolute right-0">Payday · {dateOf(N + 1)}</span>}
      </div>
      <div className="flex flex-wrap gap-x-[18px] gap-y-1 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <span className="w-[18px] border-t-2 border-ink-2" />
          What happened
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-[18px] border-t-2 border-dashed" style={{ borderColor: stroke }} />
          {weekPattern ? "Projection, following your usual week" : "Projection, same amount each day"}
        </span>
        {band && (
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-[18px] rounded-[3px]" style={{ background: bandFill }} />
            Likely range
          </span>
        )}
        <span>Hover, tap or use arrow keys to see any day</span>
      </div>
      <div className="flex flex-wrap gap-x-7 gap-y-3 border-t border-line pt-3.5">
        <Note
          live
          icon={band ? <ChartSpline size={16} /> : <Hourglass size={16} />}
          tint={band ? (short ? "danger" : tight ? "warn" : "lime") : "muted"}
          title={rangeTitle}
          sub={rangeSub}
          testId="run-range"
        />
        <Note icon={<ShoppingBag size={16} />} tint="plain" title="Big buys aren’t predicted" sub={bigLine} />
      </div>
    </Reveal>
  );
}

const TINTS = {
  lime: ["var(--lime-soft)", "var(--lime-text)", "var(--ink)"],
  warn: ["var(--warn-soft)", "var(--warn)", "var(--warn)"],
  danger: ["var(--danger-soft, var(--tile-2))", "var(--danger)", "var(--danger)"],
  muted: ["var(--tile-2)", "var(--muted)", "var(--ink)"],
  plain: ["var(--tile-2)", "var(--ink-2)", "var(--ink)"],
} as const;

/** A note under the chart: 34 px icon well, bold line, one sentence. */
function Note({
  icon,
  tint,
  title,
  sub,
  live = false,
  testId,
}: {
  icon: ReactNode;
  tint: keyof typeof TINTS;
  title: string;
  sub: string;
  live?: boolean;
  testId?: string;
}) {
  const [bg, fg, ink] = TINTS[tint];
  return (
    <div
      aria-live={live ? "polite" : undefined}
      data-testid={testId}
      className="flex min-w-0 flex-[1_1_260px] items-start gap-3"
    >
      <span
        aria-hidden
        className="flex h-[34px] w-[34px] flex-none items-center justify-center rounded-[10px]"
        style={{ background: bg, color: fg }}
      >
        {icon}
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="tabular text-[15px] font-bold text-pretty" style={{ color: ink }}>
          {title}
        </span>
        <span className="tabular text-[13px] text-pretty text-ink-2">{sub}</span>
      </div>
    </div>
  );
}
