"use client";

// The shared date picker (handoff v5 §1, Date Picker.dc.html): a field that shows a friendly date
// and takes a typed one, with a calendar in a popover (≥640px) or a bottom sheet. Values are
// 'YYYY-MM-DD' strings; maths in lib/datePicker.mjs.

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useScrimClose } from "./useModalBehavior";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, History, X } from "lucide-react";
import {
  MON,
  MONTHS,
  WEEKDAYS,
  addDays,
  addMonths,
  daysIn,
  friendly,
  isISO,
  longDay,
  mk,
  monthGrid,
  numeric,
  parseTyped,
  parts,
  placeholder,
  rangeError,
  shortDay,
  weekStartFor,
  weekday,
} from "@/lib/datePicker.mjs";

export type DatePickerProps = {
  id?: string;
  label?: string;
  /** 'YYYY-MM-DD', or "" for none. */
  value: string;
  onChange: (e: { target: { value: string } }) => void;
  min?: string;
  max?: string;
  today: string;
  /** Which quick chips: past (Today, Yesterday), future (In 1 month…), any (Today). */
  kind?: "past" | "future" | "any";
  /** Show this cycle / last cycle bands, paydays and the legend. */
  marks?: boolean;
  /** Show "Goes in last cycle…" under the field when the date is in last cycle. */
  cycleHint?: boolean;
  optional?: boolean;
  disabled?: boolean;
  error?: string;
  presentation?: "auto" | "popover" | "sheet";
  locale?: string;
  weekStart?: 0 | 1 | 6;
  cycleStart?: string;
  cycleEnd?: string;
  prevStart?: string;
  minMsg?: string;
  maxMsg?: string;
  /** Called when the typed text is checked, with its error ("" when fine). */
  onValidity?: (error: string) => void;
};

type View = "days" | "months" | "years";
const HINT = "Goes in last cycle. It comes off this cycle’s safe to spend.";
const SR_ONLY = "absolute h-px w-px overflow-hidden whitespace-nowrap [clip:rect(0_0_0_0)]";

export default function DatePicker(p: DatePickerProps) {
  const auto = useId().replace(/:/g, "");
  const id = p.id ?? `dp${auto}`;
  const locale = p.locale ?? "en-IN";
  const t = p.today;
  const v = p.value || "";
  const min = isISO(p.min) ? p.min! : "";
  const max = isISO(p.max) ? p.max! : "";
  const inRange = (s: string) => (!min || s >= min) && (!max || s <= max);
  const clamp = (s: string) => (min && s < min ? min : max && s > max ? max : s);
  const monthOk = (y: number, m: number) => (!min || mk(y, m, daysIn(y, m)) >= min) && (!max || mk(y, m, 1) <= max);
  const yearOk = (y: number) => (!min || `${y}-12-31` >= min) && (!max || `${y}-01-01` <= max);
  const ws = p.weekStart ?? weekStartFor(locale);
  const cs = p.cycleStart ?? "",
    ce = p.cycleEnd ?? "",
    ps = p.prevStart ?? "";
  const pe = cs ? addDays(cs, -1) : "";
  const paydays = [ps, cs, ce ? addDays(ce, 1) : ""].filter(Boolean);

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"popover" | "sheet">("popover");
  const [entered, setEntered] = useState(false);
  const [view, setView] = useState<View>("days");
  const [vy, setVy] = useState(2026);
  const [vm, setVm] = useState(0);
  const [foc, setFoc] = useState("");
  const [needFocus, setNeedFocus] = useState(false);
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState("");
  const [bad, setBad] = useState(false);
  const [err, setErr] = useState("");
  const [live, setLive] = useState("");
  const [above, setAbove] = useState(false);
  const [alignR, setAlignR] = useState(false);
  const fieldRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const emit = (s: string) => p.onChange({ target: { value: s } });
  const shownErr = err || p.error || "";

  const place = () => {
    const f = fieldRef.current;
    if (!f || mode !== "popover") return;
    const fr = f.getBoundingClientRect();
    let top = 0,
      bottom = window.innerHeight,
      left = 0,
      right = window.innerWidth,
      el = f.parentElement;
    // Stay inside the nearest scrolling box (a dialog body), as the prototype does.
    while (el && el !== document.body) {
      const st = getComputedStyle(el);
      if (/(auto|scroll|hidden|clip)/.test(st.overflowY + st.overflowX)) {
        const r = el.getBoundingClientRect();
        top = Math.max(top, r.top);
        bottom = Math.min(bottom, r.bottom);
        left = Math.max(left, r.left);
        right = Math.min(right, r.right);
        break;
      }
      el = el.parentElement;
    }
    // Layout size: the enter animation scales the popover down a little.
    const pop = popRef.current;
    const H = pop?.offsetHeight ?? 420,
      W = pop?.offsetWidth ?? 340;
    const below = bottom - fr.bottom,
      roomAbove = fr.top - top;
    const fitsBelow = below >= H + 14,
      fitsAbove = roomAbove >= H + 14;
    setAbove(!fitsBelow && fitsAbove);
    // Fits neither way (a field mid-dialog): open below and scroll the box so it shows whole,
    // keeping the field itself in view.
    if (!fitsBelow && !fitsAbove && pop && el && el !== document.body)
      el.scrollBy({ top: Math.min(H + 14 - below, fr.top - top) });
    setAlignR(fr.left + W > right - 8 && fr.right - W >= left);
  };

  const openCal = (focus = true) => {
    if (p.disabled) return;
    const base = v && inRange(v) ? v : clamp(t);
    const { y, m } = parts(base);
    const pres = p.presentation;
    setMode(pres === "sheet" || pres === "popover" ? pres : window.innerWidth < 640 ? "sheet" : "popover");
    setView("days");
    setVy(y);
    setVm(m);
    setFoc(base);
    setNeedFocus(focus);
    setEntered(false);
    if (!bad) setErr("");
    setOpen(true);
  };
  const close = (ret = true) => {
    setOpen(false);
    setView("days");
    if (ret) btnRef.current?.focus({ preventScroll: true });
  };
  const scrim = useScrimClose(() => close(true));
  const select = (s: string) => {
    emit(s);
    setErr("");
    setBad(false);
    setTyped("");
    p.onValidity?.("");
    setLive(s ? `Selected ${longDay(s)}` : "Date cleared");
    close(true);
  };

  // Placement, outside clicks and the enter transition while open.
  useEffect(() => {
    if (!open) return;
    place();
    const raf = requestAnimationFrame(() => {
      place();
      setEntered(true);
    });
    const onDoc = (e: PointerEvent) => {
      if (mode === "popover" && fieldRef.current && !fieldRef.current.contains(e.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", onDoc, true);
    window.addEventListener("resize", place);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("pointerdown", onDoc, true);
      window.removeEventListener("resize", place);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode]);

  // Move focus to the focused day (or the selected month / year) after a render.
  useEffect(() => {
    if (!needFocus || !open) return;
    setNeedFocus(false);
    const root = popRef.current;
    const el =
      root?.querySelector<HTMLElement>(`[data-iso="${foc}"]`) ??
      root?.querySelector<HTMLElement>('button[aria-pressed="true"]') ??
      root?.querySelector<HTMLElement>("button:not([disabled])");
    el?.focus({ preventScroll: true });
  });

  const moveFocus = (s: string) => {
    const n = clamp(s);
    const { y, m } = parts(n);
    setFoc(n);
    setVy(y);
    setVm(m);
    setNeedFocus(true);
  };
  const stepMonth = (n: number) => {
    const d = new Date(Date.UTC(vy, vm + n, 1));
    const Y = d.getUTCFullYear(),
      M = d.getUTCMonth();
    if (!monthOk(Y, M)) return;
    const day = parts(foc || t).d;
    setVy(Y);
    setVm(M);
    setFoc(clamp(mk(Y, M, Math.min(day, daysIn(Y, M)))));
    setLive(`${MONTHS[M]} ${Y}`);
  };

  const onGridKey = (e: KeyboardEvent) => {
    const f = foc;
    if (!f) return;
    const k = e.key;
    let to: string | null = null;
    if (k === "ArrowLeft") to = addDays(f, -1);
    else if (k === "ArrowRight") to = addDays(f, 1);
    else if (k === "ArrowUp") to = addDays(f, -7);
    else if (k === "ArrowDown") to = addDays(f, 7);
    else if (k === "PageUp") to = addMonths(f, e.shiftKey ? -12 : -1);
    else if (k === "PageDown") to = addMonths(f, e.shiftKey ? 12 : 1);
    else if (k === "Home") to = addDays(f, -((weekday(f) - ws + 7) % 7));
    else if (k === "End") to = addDays(f, 6 - ((weekday(f) - ws + 7) % 7));
    else if (k === "Enter" || k === " ") {
      e.preventDefault();
      if (inRange(f)) select(f);
      return;
    }
    if (to) {
      e.preventDefault();
      e.stopPropagation();
      moveFocus(to);
    }
  };
  // Escape and Tab stay with the calendar; stopping them here keeps an open dialog behind it put.
  const onDlgKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key !== "Tab") return;
    e.stopPropagation();
    const els = Array.from(popRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? []).filter(
      (b) => b.tabIndex >= 0,
    );
    if (!els.length) return;
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && i <= 0) {
      e.preventDefault();
      els[els.length - 1].focus();
    } else if (!e.shiftKey && i === els.length - 1) {
      e.preventDefault();
      els[0].focus();
    }
  };

  const commit = (silent = false) => {
    setTyping(false);
    if (!typed.trim()) {
      if (v && !p.optional) {
        setBad(false);
        setErr("Pick a date.");
        p.onValidity?.("Pick a date.");
        return;
      }
      if (v) emit("");
      setBad(false);
      setErr("");
      p.onValidity?.("");
      return;
    }
    const r = parseTyped(typed, t, locale) as { s?: string; e?: string };
    const msg = r.e ?? rangeError(r.s!, { min, max, today: t, minMsg: p.minMsg, maxMsg: p.maxMsg });
    if (msg) {
      setBad(true);
      setErr(msg);
      p.onValidity?.(msg);
      return;
    }
    emit(r.s!);
    setBad(false);
    setErr("");
    setTyped("");
    p.onValidity?.("");
    setLive(silent ? "" : `Set to ${longDay(r.s!)}`);
  };

  // ------------------------------------------------------------------ the calendar's parts
  const marks = !!p.marks && !!cs;
  const bandOf = (s: string) => (!marks ? "" : s >= cs && s <= ce ? "this" : ps && s >= ps && s <= pe ? "last" : "");
  const wds = Array.from({ length: 7 }, (_, i) => WEEKDAYS[(ws + i) % 7]);
  const grid = monthGrid(vy, vm, ws);
  const sel = v ? parts(v) : null;
  const sheet = mode === "sheet";
  const kind = p.kind ?? "past";
  const chipDefs: Array<[string, string]> =
    kind === "future"
      ? [
          ["In 1 month", addMonths(t, 1)],
          ["In 6 months", addMonths(t, 6)],
          ["In 1 year", addMonths(t, 12)],
        ]
      : kind === "any"
        ? [["Today", t]]
        : [
            ["Today", t],
            ["Yesterday", addDays(t, -1)],
          ];
  const chips = chipDefs.filter(([, s]) => inRange(s));

  let head: string, headAria: string, prevAria: string, nextAria: string;
  let prevDis: boolean, nextDis: boolean, prev: () => void, next: () => void;
  const y0 = vy - (vy % 12);
  if (view === "days") {
    const pm = new Date(Date.UTC(vy, vm - 1, 1)),
      nm = new Date(Date.UTC(vy, vm + 1, 1));
    prevDis = !monthOk(pm.getUTCFullYear(), pm.getUTCMonth());
    nextDis = !monthOk(nm.getUTCFullYear(), nm.getUTCMonth());
    head = `${MONTHS[vm]} ${vy}`;
    headAria = `${MONTHS[vm]} ${vy}. Choose month and year`;
    prevAria = "Previous month";
    nextAria = "Next month";
    prev = () => stepMonth(-1);
    next = () => stepMonth(1);
  } else if (view === "months") {
    prevDis = !yearOk(vy - 1);
    nextDis = !yearOk(vy + 1);
    head = String(vy);
    headAria = `${vy}. Choose year`;
    prevAria = "Previous year";
    nextAria = "Next year";
    prev = () => setVy(vy - 1);
    next = () => setVy(vy + 1);
  } else {
    prevDis = !yearOk(y0 - 1);
    nextDis = !yearOk(y0 + 12);
    head = `${y0} – ${y0 + 11}`;
    headAria = "Back to days";
    prevAria = "Earlier years";
    nextAria = "Later years";
    prev = () => setVy(vy - 12);
    next = () => setVy(vy + 12);
  }
  const onHead = () => {
    setView(view === "days" ? "months" : view === "months" ? "years" : "days");
    if (view === "years") setNeedFocus(true);
  };

  const showHint = !shownErr && !!v && (!!p.cycleHint || marks) && !!ps && v >= ps && v <= pe;
  const descIds = [`${id}-full`, shownErr ? `${id}-err` : "", showHint ? `${id}-hint` : ""].filter(Boolean).join(" ");
  const shown = typing || bad ? typed : v ? friendly(v, t) : "";
  const label = p.label ?? "Date";
  const headId = `${id}-head`;
  const pillOn = (on: boolean) =>
    on
      ? { borderColor: "var(--lime)", background: "var(--lime)", color: "var(--lime-ink)" }
      : { borderColor: "var(--line)", background: "transparent", color: "var(--ink)" };

  const calendar = (
    <>
      {chips.length > 0 && view === "days" && (
        <div
          role="group"
          aria-label="Quick dates"
          className={
            sheet ? "-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]" : "flex flex-wrap gap-1.5"
          }
        >
          {chips.map(([l, s]) => {
            const on = v === s;
            return (
              <button
                key={l}
                type="button"
                onClick={() => select(s)}
                aria-pressed={on}
                className={`flex-none cursor-pointer rounded-full border font-semibold whitespace-nowrap hover:border-ink-2 ${sheet ? "h-11 px-4 text-sm" : "h-9 px-3 text-[13px]"}`}
                style={{
                  borderColor: on ? "var(--ink)" : "var(--line-2)",
                  background: on ? "var(--ink)" : "transparent",
                  color: on ? "var(--bg)" : "var(--ink-2)",
                }}
              >
                {l}
              </button>
            );
          })}
        </div>
      )}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onHead}
          aria-label={headAria}
          className="-ml-2 flex h-11 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-[10px] border-0 bg-transparent px-2 text-left hover:bg-tile-2"
        >
          <span
            id={headId}
            aria-live="polite"
            className={`font-serif leading-none whitespace-nowrap ${sheet ? "text-[26px]" : "text-2xl"}`}
          >
            {head}
          </span>
          <ChevronDown
            size={16}
            aria-hidden
            className="flex-none text-muted transition-transform duration-200"
            style={{ transform: `rotate(${view === "days" ? 0 : 180}deg)` }}
          />
        </button>
        {(
          [
            [prev, prevDis, prevAria, ChevronLeft, ""],
            [next, nextDis, nextAria, ChevronRight, "-mr-1.5"],
          ] as const
        ).map(([fn, dis, aria, Icon, extra]) => (
          <button
            key={aria}
            type="button"
            onClick={fn}
            disabled={dis}
            aria-label={aria}
            className={`flex h-11 w-11 flex-none cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-ink hover:bg-tile-2 disabled:cursor-default ${extra}`}
            style={{ opacity: dis ? 0.3 : 1 }}
          >
            <Icon size={18} aria-hidden />
          </button>
        ))}
      </div>
      {view === "days" && (
        <div role="grid" aria-labelledby={headId} onKeyDown={onGridKey} className="flex flex-col gap-0.5">
          <div role="row" className="grid grid-cols-7">
            {wds.map((w) => (
              <span
                key={w}
                role="columnheader"
                aria-label={w}
                className="flex h-7 items-center justify-center text-xs font-semibold text-muted"
              >
                {w.slice(0, 2)}
              </span>
            ))}
          </div>
          {grid.map((row, r) => (
            <div key={r} role="row" className="grid grid-cols-7">
              {row.map((s, c) => {
                if (!s) return <div key={c} role="gridcell" className={sheet ? "h-12" : "h-11"} />;
                const ok = inRange(s),
                  on = s === v,
                  tod = s === t,
                  pay = marks && paydays.includes(s);
                const b = bandOf(s);
                const day = parts(s).d;
                const bPrev = c > 0 && day > 1 && bandOf(addDays(s, -1)) === b,
                  bNext = c < 6 && day < daysIn(vy, vm) && bandOf(addDays(s, 1)) === b;
                const tags = [
                  tod && "today",
                  pay && "payday",
                  b === "this" && "this cycle",
                  b === "last" && "last cycle",
                  on && "selected",
                  !ok && "not available",
                ].filter(Boolean);
                const aria = `${longDay(s)}${tags.length ? `, ${tags.join(", ")}` : ""}`;
                const size = sheet ? "h-11 w-11 text-[15px]" : "h-10 w-10 text-sm";
                return (
                  <div
                    key={s}
                    role="gridcell"
                    aria-selected={on}
                    className={`relative flex items-center justify-center ${sheet ? "h-12" : "h-11"}`}
                  >
                    <span
                      aria-hidden
                      className="absolute inset-x-0 top-0.5 bottom-0.5"
                      style={{
                        background:
                          b === "this"
                            ? "var(--lime-soft)"
                            : b === "last"
                              ? "repeating-linear-gradient(135deg,var(--line-2) 0 1px,transparent 1px 5px),var(--tile-2)"
                              : "transparent",
                        borderRadius: `${bPrev ? 0 : 999}px ${bNext ? 0 : 999}px ${bNext ? 0 : 999}px ${bPrev ? 0 : 999}px`,
                      }}
                    />
                    {ok ? (
                      <button
                        type="button"
                        data-iso={s}
                        tabIndex={s === foc ? 0 : -1}
                        aria-label={aria}
                        aria-current={tod ? "date" : undefined}
                        onClick={() => select(s)}
                        className={`tabular relative flex cursor-pointer items-center justify-center rounded-full border-0 hover:shadow-[inset_0_0_0_1px_var(--ink-2)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ink ${size}`}
                        style={{
                          background: on ? "var(--lime)" : "transparent",
                          color: on ? "var(--lime-ink)" : "var(--ink)",
                          fontWeight: on || tod ? 700 : 500,
                          boxShadow: tod
                            ? on
                              ? "0 0 0 2px var(--tile), 0 0 0 3.5px var(--ink)"
                              : "inset 0 0 0 1.5px var(--ink)"
                            : undefined,
                        }}
                      >
                        {day}
                        <span
                          aria-hidden
                          className={`absolute left-1/2 -ml-0.5 h-1 w-1 rounded-full ${sheet ? "bottom-1.5" : "bottom-[5px]"}`}
                          style={{ background: on ? "var(--lime-ink)" : "var(--ink)", opacity: pay ? 1 : 0 }}
                        />
                      </button>
                    ) : (
                      <span
                        aria-disabled
                        aria-label={aria}
                        className={`tabular relative flex cursor-not-allowed items-center justify-center text-muted line-through opacity-45 ${size}`}
                      >
                        {day}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
      {view === "months" && (
        <div
          role="group"
          aria-label={`Choose month in ${vy}`}
          className={`grid grid-cols-3 py-1 ${sheet ? "gap-2" : "gap-1.5"}`}
        >
          {MON.map((label, i) => {
            const ok = monthOk(vy, i),
              on = !!sel && sel.y === vy && sel.m === i;
            return (
              <button
                key={label}
                type="button"
                disabled={!ok}
                aria-pressed={on}
                aria-label={`${MONTHS[i]} ${vy}${ok ? "" : ", not available"}`}
                onClick={() => {
                  const d = parts(foc || t).d;
                  setView("days");
                  setVm(i);
                  setFoc(clamp(mk(vy, i, Math.min(d, daysIn(vy, i)))));
                  setNeedFocus(true);
                  setLive(`${MONTHS[i]} ${vy}`);
                }}
                className={`cursor-pointer rounded-xl border font-semibold hover:border-ink-2 disabled:cursor-default ${sheet ? "h-[52px] text-[15px]" : "h-12 text-sm"}`}
                style={{ ...pillOn(on), opacity: ok ? 1 : 0.4 }}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}
      {view === "years" && (
        <div role="group" aria-label="Choose year" className={`grid grid-cols-3 py-1 ${sheet ? "gap-2" : "gap-1.5"}`}>
          {Array.from({ length: 12 }, (_, i) => y0 + i).map((y) => {
            const ok = yearOk(y),
              on = !!sel && sel.y === y;
            return (
              <button
                key={y}
                type="button"
                disabled={!ok}
                aria-pressed={on}
                onClick={() => {
                  setView("months");
                  setVy(y);
                  setLive(String(y));
                }}
                className={`tabular cursor-pointer rounded-xl border font-semibold hover:border-ink-2 disabled:cursor-default ${sheet ? "h-[52px] text-[15px]" : "h-12 text-sm"}`}
                style={{ ...pillOn(on), opacity: ok ? 1 : 0.4 }}
              >
                {y}
              </button>
            );
          })}
        </div>
      )}
      {marks && view === "days" && (
        <div
          aria-hidden
          className={`flex flex-wrap gap-x-3.5 gap-y-1.5 border-t border-line text-ink-2 ${sheet ? "pt-2.5 text-[13px]" : "pt-2 text-xs"}`}
        >
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-3.5 rounded-[3px] bg-lime-soft shadow-[inset_0_0_0_1px_var(--line-2)]" />
            This cycle
          </span>
          <span className="flex items-center gap-1.5">
            <span
              className="h-2.5 w-3.5 rounded-[3px] shadow-[inset_0_0_0_1px_var(--line-2)]"
              style={{
                background: "repeating-linear-gradient(135deg,var(--line-2) 0 1px,transparent 1px 4px),var(--tile-2)",
              }}
            />
            Last cycle
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-ink" />
            Payday
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full shadow-[inset_0_0_0_1.5px_var(--ink)]" />
            Today
          </span>
        </div>
      )}
      {!!p.optional &&
        !!v &&
        (sheet ? (
          <button
            type="button"
            onClick={() => select("")}
            className="h-11 cursor-pointer rounded-full border border-line-2 bg-transparent text-sm font-semibold"
          >
            Clear date
          </button>
        ) : (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => select("")}
              className="h-9 cursor-pointer rounded-full border-0 bg-transparent px-3 text-[13px] font-semibold text-ink-2 hover:text-ink"
            >
              Clear date
            </button>
          </div>
        ))}
    </>
  );

  const dlgLabel = `${label}: choose a date`;
  return (
    <div className="flex w-full min-w-0 flex-col gap-2 text-[15px] leading-normal text-ink">
      {label && (
        <label htmlFor={id} className="eyebrow">
          {label}
          {p.optional && <span className="font-normal tracking-normal normal-case"> · optional</span>}
        </label>
      )}
      <div
        ref={fieldRef}
        className="relative flex h-12 items-center rounded-xl border bg-tile-2 transition-[border-color,box-shadow] duration-200"
        style={{
          borderColor: shownErr ? "var(--danger)" : open || typing ? "var(--lime)" : "var(--line-2)",
          boxShadow: shownErr ? "0 0 0 3px var(--danger-soft)" : open || typing ? "0 0 0 3px var(--lime-soft)" : "none",
          opacity: p.disabled ? 0.5 : 1,
        }}
      >
        <input
          id={id}
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={shown}
          placeholder={placeholder(locale)}
          disabled={p.disabled}
          aria-invalid={shownErr ? true : undefined}
          aria-describedby={descIds}
          onFocus={() => {
            setTyping(true);
            if (!bad) setTyped(v ? numeric(v, locale) : "");
          }}
          onChange={(e) => {
            setTyped(e.target.value);
            setTyping(true);
          }}
          onBlur={() => commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "ArrowDown" && e.altKey) {
              e.preventDefault();
              commit(true);
              openCal(true);
            }
          }}
          className="tabular h-full min-w-0 flex-1 rounded-xl border-0 bg-transparent py-0 pr-1 pl-3.5 text-[15px] font-medium text-ink outline-none"
        />
        <span id={`${id}-full`} className={SR_ONLY}>
          {v ? longDay(v) : "No date chosen"}
        </span>
        <button
          ref={btnRef}
          type="button"
          onClick={() => (open ? close(true) : openCal(true))}
          disabled={p.disabled}
          aria-label={v ? `Choose date, ${longDay(v)}` : "Choose date"}
          aria-haspopup="dialog"
          aria-expanded={open}
          className="mr-px flex h-11 w-11 flex-none cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent transition-colors duration-200 hover:text-ink disabled:cursor-not-allowed"
          style={{ color: open ? "var(--ink)" : "var(--muted)" }}
        >
          <Calendar size={18} aria-hidden />
        </button>
        {open && !sheet && (
          <div
            ref={popRef}
            role="dialog"
            aria-modal="true"
            aria-label={dlgLabel}
            onKeyDown={onDlgKey}
            className="absolute z-[80] flex w-[340px] max-w-[calc(100vw-24px)] flex-col gap-2.5 rounded-2xl border border-line-2 bg-tile px-4 pt-3.5 pb-3 shadow-[0_24px_60px_-18px_rgba(0,0,0,.55)] transition-[opacity,transform] duration-[160ms] ease-out motion-reduce:transition-none"
            style={{
              top: above ? "auto" : "calc(100% + 6px)",
              bottom: above ? "calc(100% + 6px)" : "auto",
              left: alignR ? "auto" : -1,
              right: alignR ? -1 : "auto",
              opacity: entered ? 1 : 0,
              transform: entered ? "none" : `translateY(${above ? 4 : -4}px) scale(.98)`,
              transformOrigin: above ? "bottom left" : "top left",
            }}
          >
            {calendar}
          </div>
        )}
      </div>
      {shownErr && (
        <span
          id={`${id}-err`}
          role="alert"
          className="flex items-start gap-1.5 text-[13px] font-semibold text-pretty text-danger"
        >
          <CircleAlert size={14} aria-hidden className="mt-[3px] flex-none" />
          {shownErr}
        </span>
      )}
      {showHint && (
        <span id={`${id}-hint`} className="flex items-start gap-1.5 text-[13px] text-pretty text-ink-2">
          <History size={14} aria-hidden className="mt-[3px] flex-none text-warn" />
          {HINT}
        </span>
      )}
      <span role="status" aria-live="polite" className={SR_ONLY}>
        {live}
      </span>
      {open && sheet && (
        <div
          {...scrim}
          className="fixed inset-0 z-[120] flex items-end justify-center bg-scrim transition-opacity duration-200 motion-reduce:transition-none"
          style={{ opacity: entered ? 1 : 0 }}
        >
          <div
            ref={popRef}
            role="dialog"
            aria-modal="true"
            aria-label={dlgLabel}
            onKeyDown={onDlgKey}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92%] w-full max-w-[480px] flex-col gap-3 overflow-auto rounded-t-[20px] border border-b-0 border-line-2 bg-tile px-4 pb-[calc(16px+env(safe-area-inset-bottom,0px))] shadow-[0_-20px_60px_-20px_rgba(0,0,0,.5)] transition-transform duration-[280ms] ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none"
            style={{ transform: entered ? "none" : "translateY(100%)" }}
          >
            <div aria-hidden className="flex h-[22px] items-center justify-center">
              <span className="h-[5px] w-10 rounded-full bg-line-2" />
            </div>
            <div className="-mt-1.5 flex items-center gap-3">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="eyebrow">{label}</span>
                <span className="text-[17px] font-semibold">
                  {v ? friendly(v, t) + (friendly(v, t).length < 10 ? ` · ${shortDay(v, t)}` : "") : "Pick a date"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => close(true)}
                aria-label="Close"
                className="-mr-1.5 flex h-11 w-11 flex-none cursor-pointer items-center justify-center rounded-full border-0 bg-tile-2 text-ink"
              >
                <X size={18} aria-hidden />
              </button>
            </div>
            {calendar}
          </div>
        </div>
      )}
    </div>
  );
}
