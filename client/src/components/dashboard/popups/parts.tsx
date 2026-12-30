"use client";

// Building blocks shared by the dashboard popups (design handoff, Popups).

import { useExampleMoney } from "@/components/site/ExampleMoney";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  Banknote,
  CircleEllipsis,
  CreditCard,
  Repeat,
  Smartphone,
  Trash2,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import {
  baseCurrency,
  cleanTyped,
  CURRENCIES,
  currencySymbol,
  inr,
  minorDigits,
  showTyped,
  toMajor,
  toMinor,
} from "@/lib/money.mjs";

/** Cash is notes and coins: with an INR base, cash amounts are whole rupees (no paise). */
export const CASH_WHOLE = "Cash comes in whole amounts. Leave out the decimals.";
export const cashWhole = () => baseCurrency() === "INR";
export const notWhole = (minor: number) => cashWhole() && minor % 10 ** minorDigits(baseCurrency()) !== 0;
import { convert, fetchRate } from "@/lib/fx.mjs";
import { shortDate } from "@/lib/cycle.mjs";
import { errorFields, reportClientError } from "@/lib/log.mjs";
import DatePicker from "../../ui/DatePicker";
import type { PopupContext } from "./context";
import { methodShort, PAYMENT_METHODS, type PaymentMethod } from "@/lib/paymentMethods.mjs";
import { paymentChartColor } from "@/lib/chartColors.mjs";

export const FIELD =
  "h-12 w-full min-w-0 rounded-xl border border-line-2 bg-tile-2 px-3.5 text-[15px] text-ink outline-none transition-[border-color,box-shadow] duration-200 focus:border-lime focus:shadow-[0_0_0_3px_var(--lime-soft)] focus-visible:outline-none";
export const SAVE_FAILED = "Couldn’t save. Check your connection and try again. Nothing was changed.";
export const OFFLINE = "You’re offline, so this wasn’t saved. Reconnect and try again.";

export function categoryButtonStyle(color: string, selected: boolean): CSSProperties & { "--focus-color": string } {
  return {
    "--focus-color": color,
    borderColor: selected ? color : "var(--line)",
    background: selected ? `color-mix(in srgb, ${color} 16%, var(--tile))` : "transparent",
    boxShadow: selected ? `inset 0 0 0 1px ${color}` : "none",
  };
}

/** An amount typed into a field -> minor units of the base currency (0 when blank or invalid). */
export const paise = (v: string) => toMinor(parseFloat(v.replace(/[^\d.]/g, "")) || 0);
/** What was typed (in the user's number format) -> "1234.5". Show it back with showTyped. */
export const cleanAmount = (v: string) => cleanTyped(v);
/** Day-of-month field: digits only, up to 2. */
export const cleanDay = (v: string) => v.replace(/\D/g, "").slice(0, 2);
/** Minor units -> the plain string a field shows ("1200", "99.5"). */
export const toField = (p: number) => String(toMajor(Math.round(p)));

/** Form state for a popup: values, dirty flag, inline error and the busy save. */
/** Database messages a popup shows as they are (set_entry_card, guard_locked_entries). */
const USER_RULES = [
  "Choose which card this was on",
  "Choose which card this bill was for",
  "Entries before last cycle can't be changed",
];

export function usePopupForm<T extends object>(initial: T) {
  const [form, setForm] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<T>) => {
    setForm((f) => ({ ...f, ...patch }));
    setDirty(true);
    setError(null);
  };
  /** Runs a write; on failure shows the handoff's inline error and keeps the popup open. */
  const save = async (
    write: () => PromiseLike<{ error: unknown; data?: unknown }>,
    done: (data: unknown) => void | Promise<void>,
  ) => {
    if (!navigator.onLine) return setError(OFFLINE);
    setBusy(true);
    const { error, data } = await write();
    setBusy(false);
    if (error) {
      const message = (error as { message?: string }).message ?? "";
      // Rules the user can act on (v5 Phase 0): say them as they are; they aren't failures to report.
      if (USER_RULES.includes(message)) return setError(`${message}.`);
      reportClientError("popup_save_failed", { source: "usePopupForm", ...errorFields(error) });
      return setError(SAVE_FAILED);
    }
    await done(data);
  };
  return { form, set, dirty, error, setError, busy, save };
}

/**
 * A popup's date field (handoff v5 §1): the shared DatePicker with this and last cycle marked, from
 * last cycle's first day (or `min`) to today (or `max`).
 */
export function DateField({
  ctx,
  id,
  label,
  value,
  onChange,
  min,
  max,
  kind = "past",
  marks = true,
  hint = true,
}: {
  ctx: Pick<PopupContext, "today" | "period" | "earliest">;
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  min?: string;
  max?: string;
  kind?: "past" | "future" | "any";
  marks?: boolean;
  hint?: boolean;
}) {
  return (
    <DatePicker
      id={id}
      label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      today={ctx.today}
      min={min ?? ctx.earliest}
      max={max ?? ctx.today}
      kind={kind}
      marks={marks}
      cycleHint={hint}
      cycleStart={ctx.period.startStr}
      cycleEnd={ctx.period.endStr}
      prevStart={ctx.earliest}
    />
  );
}

export function Labeled({
  id,
  label,
  optional,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label htmlFor={id} className="eyebrow">
        {label}
        {optional && <span className="font-normal tracking-normal normal-case"> · optional</span>}
      </label>
      {children}
    </div>
  );
}

/** The big amount input at the top of a popup. */
export function AmountField({
  id,
  value,
  onChange,
  currency,
  chip,
  whole,
  label = "Amount",
  children,
}: {
  id: string;
  /** The label above it ("Amount received"). */
  label?: string;
  value: string;
  onChange: (v: string) => void;
  /** No decimal point can be typed (cash withdrawals). */
  whole?: boolean;
  /** Typed in this currency (symbol and decimals); defaults to the base currency. */
  currency?: string;
  /** The currency chip, at the end of the amount row (the number never moves). */
  chip?: ReactNode;
  children?: ReactNode;
}) {
  const { baseCurrency, showTyped } = useExampleMoney();
  currency ??= baseCurrency();
  return (
    <div className="flex flex-col gap-3">
      <label htmlFor={id} className="eyebrow">
        {label}
      </label>
      <div className="flex items-baseline gap-1.5 border-b-[1.5px] border-line-2 pb-1.5 transition-colors duration-200 focus-within:border-lime">
        <span className="font-serif text-[44px] leading-none text-muted">{currencySymbol(currency)}</span>
        <input
          id={id}
          type="text"
          inputMode={whole ? "numeric" : "decimal"}
          autoComplete="off"
          data-autofocus
          placeholder="0"
          value={showTyped(value)}
          onChange={(e) => {
            const v = cleanTyped(e.target.value, undefined, currency);
            onChange(whole ? v.split(".")[0] : v);
          }}
          className="tabular w-full min-w-0 flex-1 border-0 bg-transparent p-0 font-serif text-[clamp(48px,13vw,64px)] leading-[1.05] tracking-[-0.02em] text-ink outline-none focus-visible:outline-none"
        />
        {chip && <span className="flex-none self-center">{chip}</span>}
      </div>
      {children}
    </div>
  );
}

/** On/off switch row ("Repeat every month"). */
type Original = {
  original_amount: number | null;
  original_currency: string | null;
  fx_rate: number | null;
  fx_date: string | null;
};
const PLAIN: Original = { original_amount: null, original_currency: null, fx_rate: null, fx_date: null };

/** Where a foreign amount's rate stands (design handoff v3, Currency: rate line states). */
export type RateStatus = "base" | "loading" | "ready" | "stale" | "error" | "manual";

/**
 * The currency an amount is typed in and, when it isn't the base currency, the rate for the
 * cycle starting `cycleStart` (fetched once; Try again after an error; your own rate on request).
 * `initial` is a saved foreign row: its rate is kept, not fetched again.
 */
export function useForeign(
  cycleStart: string,
  initial?: { currency: string; rate: number; date?: string | null } | null,
  initialCurrency?: string,
) {
  const { baseCurrency } = useExampleMoney();
  const [currency, setCurrencyState] = useState(initial?.currency ?? initialCurrency ?? baseCurrency());
  const [rate, setRateState] = useState(initial ? String(initial.rate) : "");
  const [cycleRate, setCycleRate] = useState<number | null>(initial ? Number(initial.rate) : null);
  const [rateDate, setRateDate] = useState<string | null>(initial?.date ?? null);
  const [status, setStatus] = useState<RateStatus>(initial ? "ready" : "base");
  const [tries, setTries] = useState(0);
  const [listOpen, setListOpen] = useState(false);
  // A saved row's rate is kept while its own currency stays picked.
  const kept = useRef(initial ?? null);
  const foreign = currency !== baseCurrency();
  useEffect(() => {
    if (!foreign) return setStatus("base");
    if (currency === kept.current?.currency) return;
    let live = true;
    setRateState("");
    setCycleRate(null);
    setStatus("loading");
    fetchRate(currency, cycleStart).then(
      (r) => {
        if (!live) return;
        setRateState(String(r.rate));
        setCycleRate(r.rate);
        setRateDate(r.date);
        setStatus(r.stale ? "stale" : "ready");
      },
      () => live && setStatus("error"),
    );
    return () => {
      live = false;
    };
  }, [currency, cycleStart, tries]);

  const r = parseFloat(rate);
  /** What was typed -> the base amount to save, plus the original fields (all null when in base). */
  const toBase = (typed: string): { amount: number; original: Original } => {
    const minor = toMinor(parseFloat(typed) || 0, currency);
    if (!foreign) return { amount: minor, original: PLAIN };
    return {
      amount: r > 0 ? convert(minor, currency, r) : 0,
      original: { original_amount: minor, original_currency: currency, fx_rate: r, fx_date: cycleStart },
    };
  };
  const setCurrency = (code: string) => {
    setCurrencyState(code);
    setListOpen(false);
  };
  /** Your own rate (or, after an error, the only rate); off goes back to the cycle's. */
  const setManual = (on: boolean) => {
    if (on) {
      setStatus("manual");
      if (!rate && cycleRate) setRateState(String(cycleRate));
    } else if (cycleRate) {
      setRateState(String(cycleRate));
      setStatus("ready");
    }
  };
  /** Starts over from a saved row (or the base currency), for a form reused across rows. */
  const load = (saved?: { currency: string; rate: number; date?: string | null } | null) => {
    kept.current = saved ?? null;
    setCurrencyState(saved?.currency ?? baseCurrency());
    setRateState(saved ? String(saved.rate) : "");
    setCycleRate(saved ? Number(saved.rate) : null);
    setRateDate(saved?.date ?? null);
    setStatus(saved ? "ready" : "base");
    setListOpen(false);
  };
  return {
    currency,
    setCurrency,
    foreign,
    rate,
    setRate: setRateState,
    cycleRate,
    rateDate,
    status,
    retry: () => setTries((n) => n + 1),
    setManual,
    rateOk: !foreign || r > 0,
    toBase,
    load,
    listOpen,
    setListOpen,
  };
}

/** Picker icons (lucide), as in the handoff. */
const METHOD_ICONS: Record<PaymentMethod, LucideIcon> = {
  upi: Smartphone,
  debit_card: CreditCard,
  credit_card: CreditCard,
  cash: Banknote,
  other: CircleEllipsis,
};

/**
 * "Paid with" (design handoff v3, Payment): five equal options in one pill with a sliding
 * indicator; 36px with icons on wide screens, 40px text-only on phones (fits 360px). Clear sets
 * Not set. Tracking only: no amount anywhere reads it.
 */
export function MethodPicker({
  id,
  value,
  onChange,
  label = "Paid with",
  hint,
  required = false,
}: {
  id: string;
  value: PaymentMethod | null | undefined;
  onChange: (v: PaymentMethod | null) => void;
  label?: string;
  hint?: string;
  required?: boolean;
}) {
  const idx = PAYMENT_METHODS.findIndex(([k]) => k === value);
  // Cleared: the indicator fades where it was, so the next pick slides from there.
  const last = useRef(0);
  if (idx >= 0) last.current = idx;
  const pos = idx >= 0 ? idx : last.current;
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span id={`${id}-l`} className="eyebrow">
          {label} {!required && <span className="font-normal tracking-normal normal-case">· optional</span>}
        </span>
        {!required &&
          (value ? (
            <button
              type="button"
              onClick={() => onChange(null)}
              aria-label="Clear payment method"
              className="relative cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-ink-2 after:absolute after:-inset-x-2 after:-inset-y-3 after:content-[''] hover:text-ink"
            >
              Clear
            </button>
          ) : (
            <span className="text-[13px] text-muted">Not set</span>
          ))}
      </div>
      <div
        role="radiogroup"
        aria-labelledby={`${id}-l`}
        className="relative flex gap-0.5 rounded-full border border-line p-[3px]"
      >
        <span
          aria-hidden
          className="absolute top-[3px] bottom-[3px] rounded-full transition-[background-color,left,opacity,transform] duration-[320ms] ease-[cubic-bezier(.3,.8,.25,1)]"
          style={{
            backgroundColor: `color-mix(in srgb, ${paymentChartColor(PAYMENT_METHODS[pos][0])} 14%, var(--ink))`,
            left: `calc(3px + ${pos} * ((100% - 14px) / 5 + 2px))`,
            width: "calc((100% - 14px) / 5)",
            opacity: idx >= 0 ? 1 : 0,
            transform: `scale(${idx >= 0 ? 1 : 0.85})`,
          }}
        />
        {PAYMENT_METHODS.map(([k, full]) => {
          const on = value === k;
          const Icon = METHOD_ICONS[k];
          return (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={full}
              onClick={() => onChange(k)}
              className="relative z-[1] flex h-9 min-w-0 flex-[1_1_0] cursor-pointer items-center justify-center gap-1.5 rounded-full border-0 bg-transparent px-1 text-[13px] font-semibold whitespace-nowrap transition-colors duration-[250ms] active:scale-95 max-[720px]:h-10"
              style={{ color: on ? "var(--bg)" : "var(--muted)" }}
            >
              <Icon size={14} aria-hidden className="flex-none max-[720px]:hidden" />
              {methodShort(k)}
            </button>
          );
        })}
      </div>
      {hint && <span className="text-xs text-pretty text-muted">{hint}</span>}
    </div>
  );
}

export function SwitchRow({
  title,
  sub,
  on,
  onToggle,
  children,
}: {
  title: string;
  sub?: string;
  on: boolean;
  onToggle: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col rounded-[14px] border border-line px-4 py-3.5">
      <div className="flex items-center gap-3.5">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="font-semibold">{title}</span>
          {sub && <span className="text-[13px] text-muted">{sub}</span>}
        </div>
        <Switch on={on} onToggle={onToggle} label={title} />
      </div>
      {children && (
        <div
          className="grid transition-[grid-template-rows] duration-300 ease-soft"
          style={{ gridTemplateRows: on ? "1fr" : "0fr" }}
        >
          <div className="overflow-hidden">{children}</div>
        </div>
      )}
    </div>
  );
}

export function Switch({
  on,
  onToggle,
  label,
  disabled = false,
}: {
  on: boolean;
  onToggle: () => void;
  label: string;
  /** Can't change right now: 45% opacity and aria-disabled; something nearby explains why. */
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onToggle()}
      className="relative h-[26px] w-11 flex-none cursor-pointer rounded-full border-0 transition-[background-color,opacity] duration-200 aria-disabled:cursor-default aria-disabled:opacity-45"
      style={{ background: on ? "var(--lime)" : "var(--line-2)" }}
    >
      <span
        className="absolute top-[3px] left-[3px] h-5 w-5 rounded-full bg-ink transition-transform duration-200 [transition-timing-function:cubic-bezier(.3,1.4,.5,1)]"
        style={{ transform: `translateX(${on ? 18 : 0}px)` }}
      />
    </button>
  );
}

/** "Due on day" field shown under "Repeat every month". */
export function DueDayField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-3.5">
      <label htmlFor={id} className="text-sm text-ink-2">
        Due on day
      </label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        maxLength={2}
        placeholder="1–28"
        value={value}
        onChange={(e) => onChange(cleanDay(e.target.value))}
        className="h-10 w-[76px] rounded-[10px] border border-line-2 bg-tile-2 px-3 text-center text-[15px] text-ink outline-none focus:border-lime focus:shadow-[0_0_0_3px_var(--lime-soft)] focus-visible:outline-none"
      />
      <span className="basis-full text-[13px] text-pretty text-muted">
        Leave blank to only get it suggested. With a day set, it shows as due on that day. It’s only added when you tap
        Record.
      </span>
    </div>
  );
}

export type Note = { text: string; tone: "warn" | "danger" };
export type PreviewProps = {
  label: string;
  value: string;
  line: string;
  sub?: string;
  danger?: boolean;
  notes?: Note[];
};

/** "Safe to spend after" panel at the bottom of a popup. */
export function Preview({ label, value, line, sub, danger, notes = [] }: PreviewProps) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3 rounded-2xl bg-tile-2 px-5 py-[18px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="eyebrow">{label}</span>
        {sub && <span className="tabular text-[13px] text-muted">{sub}</span>}
      </div>
      <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
        <span
          className="tabular font-serif text-[44px] leading-none transition-colors duration-300"
          style={{ color: danger ? "var(--danger)" : "var(--ink)" }}
        >
          {value}
        </span>
        <span className="font-serif text-[19px] text-ink-2">{line}</span>
      </div>
      {notes.map((n) => (
        <div
          key={n.text}
          className="flex items-start gap-2.5 rounded-[10px] px-3 py-2.5 text-[13px] font-semibold"
          style={{ background: `var(--${n.tone}-soft)`, color: `var(--${n.tone})` }}
        >
          <TriangleAlert size={14} className="mt-0.5 flex-none" />
          <span className="text-pretty">{n.text}</span>
        </div>
      ))}
    </div>
  );
}

/** Preview of safe to spend after a change, with the handoff's wording. */
export function safeAfterPreview(
  after: number,
  before: number,
  daysLeft: number,
  savingsTarget: number,
  label = "Safe to spend after",
  money = inr,
): PreviewProps {
  return {
    label,
    value: money(after),
    line: after > 0 ? `${money(after / daysLeft)} a day for ${daysLeft} days` : "nothing left to spend this cycle",
    sub: `was ${money(before)}`,
    danger: after < 0,
    notes:
      after < 0
        ? [{ text: `Dips ${money(-after)} into your ${money(savingsTarget)} savings target.`, tone: "danger" }]
        : [],
  };
}

export type Suggestion = { id: string; name: string; amount: number; when: string; recorded: boolean };

/** Recurring quick-picks at the top of Log expense / Record income, each with a Stop (at once, with Undo). */
export function Suggestions({
  items,
  selected,
  onPick,
  onStop,
  icon = false,
}: {
  items: Suggestion[];
  selected: string | null;
  onPick: (id: string) => void;
  onStop: (id: string) => void;
  icon?: boolean;
}) {
  if (!items.length) return null;
  return (
    <div className="flex flex-col gap-2.5">
      <span className="eyebrow">Recurring</span>
      <div className="flex flex-col gap-1.5">
        {items.map((s) => (
          <div key={s.id} className="flex gap-1.5" data-testid="recurring-suggestion" data-name={s.name}>
            <button
              type="button"
              disabled={s.recorded}
              onClick={() => onPick(s.id)}
              aria-pressed={selected === s.id}
              className="flex min-h-11 min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-2.5 gap-y-0.5 rounded-xl border border-dashed px-3.5 py-1.5 text-left text-[13px] font-semibold transition-colors duration-200 disabled:cursor-default"
              style={{
                borderColor: selected === s.id ? "var(--lime)" : "var(--line-2)",
                background: selected === s.id ? "var(--lime-soft)" : "transparent",
                opacity: s.recorded ? 0.5 : 1,
              }}
            >
              {icon && <Repeat size={13} className="flex-none" />}
              <span>{s.name}</span>
              <span className="tabular">{inr(s.amount)}</span>
              <span className="ml-auto font-serif text-[15px] font-normal text-muted italic">{s.when}</span>
            </button>
            <button
              type="button"
              onClick={() => onStop(s.id)}
              aria-label={`Stop repeating ${s.name}`}
              className="flex w-11 flex-none cursor-pointer items-center justify-center rounded-xl border border-line bg-transparent text-muted hover:border-danger hover:text-danger"
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Bottom-sheet header for Add (design handoff v3, Mobile): Expense | Income tabs replace the
 * title. Switching keeps the amount (the parent reopens the other popup with it).
 */
export function AddTabs({ current, onSwitch }: { current: "expense" | "income"; onSwitch: () => void }) {
  return (
    <div
      role="tablist"
      aria-label="Entry type"
      className="flex h-11 min-w-0 flex-1 gap-0.5 rounded-full border border-line p-[3px]"
    >
      {(
        [
          ["expense", "Expense"],
          ["income", "Income"],
        ] as const
      ).map(([k, label]) => (
        <button
          key={k}
          type="button"
          role="tab"
          aria-selected={current === k}
          onClick={() => k !== current && onSwitch()}
          className="min-w-0 flex-1 cursor-pointer rounded-full border-0 text-sm font-semibold transition-colors duration-200"
          style={{
            background: current === k ? "var(--ink)" : "transparent",
            color: current === k ? "var(--bg)" : "var(--muted)",
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
