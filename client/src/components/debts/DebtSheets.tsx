"use client";

// Debts sheets (design handoff v12, Debts › Add or edit loan, Log EMI; plans/v12-ui-plan.md UI-2):
// a bottom sheet under 640 px and a centred dialog above, via ui/Dialog.

import { useState, type ReactNode } from "react";
import { Bike, Car, Gem, GraduationCap, HandCoins, House, ShoppingBag, Smartphone, Trash2 } from "lucide-react";
import { dueCount, dueDate, emiFor, schedule, startFor, type Row } from "@/lib/debts.mjs";
import { monthLabel } from "@/lib/cycle.mjs";
import { currencySymbol, inr, showTyped } from "@/lib/money.mjs";
import type { RecurringItem } from "@/lib/recurringTypes";
import Dialog from "../ui/Dialog";
import { DateField, FIELD, Labeled, cleanAmount, paise, toField } from "../dashboard/popups/parts";
import type { PopupContext } from "../dashboard/popups/context";
import type { Debt, DebtPayment } from "../dashboard/types";

export const MONTH = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
export const ord = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

/** The six kinds the form offers; bike and consumer (allowed by the database) keep an icon. */
const KIND_CHIPS = [
  ["home", "Home"],
  ["car", "Car"],
  ["education", "Education"],
  ["personal", "Personal"],
  ["gold", "Gold"],
  ["other", "Other"],
] as const;
const KIND_ICON: Record<string, typeof House> = {
  home: House,
  car: Car,
  education: GraduationCap,
  personal: HandCoins,
  gold: Gem,
  other: Smartphone,
  bike: Bike,
  consumer: ShoppingBag,
};
export function KindIcon({ kind, size = 18 }: { kind: string; size?: number }) {
  const Icon = KIND_ICON[kind] ?? Smartphone;
  return <Icon size={size} aria-hidden />;
}

const CHIP = "flex h-11 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-semibold text-ink";
const chipStyle = (on: boolean) => ({
  borderColor: on ? "var(--lime)" : "var(--line-2)",
  background: on ? "var(--lime-soft)" : "transparent",
});
const ERR = "border-danger focus:border-danger";
const BARE = "h-full w-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[15px] text-ink outline-none";

function Err({ id, text }: { id: string; text: string | undefined }) {
  return text ? (
    <span id={id} className="text-[13px] text-danger">
      {text}
    </span>
  ) : null;
}

/** A field with a fixed prefix or suffix (₹, %). */
function Affix({ children, pre, post, bad }: { children: ReactNode; pre?: string; post?: string; bad?: boolean }) {
  return (
    <div
      className={`flex h-12 items-center gap-1.5 rounded-xl border bg-tile-2 px-3.5 transition-[border-color,box-shadow] duration-200 focus-within:border-lime focus-within:shadow-[0_0_0_3px_var(--lime-soft)] ${bad ? "border-danger" : "border-line-2"}`}
    >
      {pre && <span className="text-muted">{pre}</span>}
      {children}
      {post && <span className="text-muted">{post}</span>}
    </div>
  );
}

export type LoanFields = {
  name: string;
  kind: string;
  lender: string | null;
  principal: number;
  rate: number;
  tenure_months: number;
  start_date: string;
  paid_before: number;
};
/** 'own' = add "<Name> EMI" to Bills, 'none' = not linked, else a recurring item's id. */
export type BillLink = string;

export function LoanSheet({
  ctx,
  debt,
  payments,
  bills,
  onClose,
  onSave,
  onDelete,
}: {
  ctx: PopupContext;
  /** The loan being edited; absent when adding one. */
  debt?: Debt;
  payments: DebtPayment[];
  /** Recurring expense bills it can link to. */
  bills: RecurringItem[];
  onClose: () => void;
  /** emi is what the new "<Name> EMI" bill is for. */
  onSave: (f: LoanFields, bill: BillLink, emi: number) => void;
  onDelete?: () => void;
}) {
  const { today } = ctx;
  const mine = debt ? payments.filter((p) => p.debt_id === debt.id) : [];
  const first = debt ? dueDate(debt, 1) : today;
  const [f, setF] = useState({
    name: debt?.name ?? "",
    kind: debt?.kind ?? "personal",
    lender: debt?.lender ?? "",
    amount: debt ? toField(Number(debt.principal)) : "",
    rate: debt ? String(Number(debt.rate)) : "",
    tenure: debt ? String(debt.tenure_months % 12 ? debt.tenure_months : debt.tenure_months / 12) : "",
    unit: (debt && debt.tenure_months % 12 ? "m" : "y") as "y" | "m",
    fy: Number(first.slice(0, 4)),
    fm: Number(first.slice(5, 7)),
    day: Math.min(28, Number(first.slice(8, 10))),
    paid: debt ? String(Number(debt.paid_before) + mine.length) : "",
    bill: debt ? (debt.recurring_item_id ?? "none") : "own",
  });
  // Until the user types a count, "EMIs paid so far" follows the first EMI (handoff field 9).
  const [touched, setTouched] = useState(!!debt);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  const months = Math.round((parseFloat(f.tenure) || 0) * (f.unit === "y" ? 12 : 1));
  const principal = paise(f.amount);
  const rate = parseFloat(f.rate);
  const firstEmi = `${f.fy}-${String(f.fm).padStart(2, "0")}-${String(f.day).padStart(2, "0")}`;
  const draft = {
    id: "draft",
    name: f.name,
    principal,
    rate: Number.isFinite(rate) ? rate : 0,
    tenure_months: months,
    start_date: startFor(firstEmi),
  };
  const valid = principal > 0 && months >= 1 && months <= 360 && rate >= 0 && rate <= 40;
  const due = months >= 1 ? dueCount(draft, today) : 0;
  const paid = touched ? Math.max(0, Math.min(months || 0, parseInt(f.paid) || 0)) : due;
  const rows = valid ? schedule(draft) : [];
  const emi = valid ? emiFor(principal, draft.rate, months) : 0;
  const nm = f.name.trim() || "Loan";
  const thisYear = Number(today.slice(0, 4));
  const years = Array.from({ length: 32 }, (_, i) => thisYear + 1 - i);

  const submit = () => {
    const e: Record<string, string> = {};
    if (!f.name.trim()) e.name = "Give the loan a name.";
    if (!(principal > 0)) e.amount = "Enter how much you borrowed.";
    if (!(f.rate.trim() !== "" && rate >= 0 && rate <= 40)) e.rate = "Interest should be between 0% and 40% a year.";
    if (!(months >= 1 && months <= 360)) e.tenure = "Tenure should be between 1 month and 30 years.";
    setErrs(e);
    if (Object.keys(e).length) return;
    // EMIs that will be logged once saved: this loan's own payments, plus the linked bill's entries
    // from the start on (a trigger turns those into payments). The rest were paid before tracking.
    const start = startFor(firstEmi);
    const own = mine.filter((p) => !p.transaction_id).length;
    const fromBill =
      f.bill === "own" || f.bill === "none"
        ? 0
        : ctx.transactions.filter(
            (t) => t.type === "expense" && t.date >= start && t.external_id?.startsWith(`recurring:${f.bill}:`),
          ).length;
    onSave(
      {
        name: f.name.trim(),
        kind: f.kind,
        lender: f.lender.trim() || null,
        principal,
        rate,
        tenure_months: months,
        start_date: start,
        paid_before: Math.max(0, Math.min(months, paid - own - fromBill)),
      },
      f.bill,
      emi,
    );
  };

  const billOpts: Array<[string, string, string]> = [
    ...(debt?.recurring_item_id
      ? []
      : [
          ["own", `Add “${nm} EMI” to Bills`, "A new recurring bill on the EMI day. Recording it logs the EMI."] as [
            string,
            string,
            string,
          ],
        ]),
    ...bills.map(
      (b) =>
        [b.id, `${b.name} · ${ord(b.day_of_month ?? 1)}`, "Recording this bill logs the EMI too."] as [
          string,
          string,
          string,
        ],
    ),
    ["none", "Not linked, I log each EMI here", "Good for EMIs charged to a credit card."],
  ];

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={debt ? "Edit loan" : "New loan"}
      title={debt ? debt.name : "Add a loan"}
      dirty
      submitLabel={debt ? "Save changes" : "Add loan"}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Labeled id="ln-name" label="Name">
        <input
          id="ln-name"
          type="text"
          maxLength={80}
          placeholder="Car loan"
          value={f.name}
          aria-invalid={!!errs.name}
          aria-describedby={errs.name ? "ln-name-err" : undefined}
          onChange={(e) => set({ name: e.target.value })}
          className={`${FIELD} ${errs.name ? ERR : ""}`}
        />
        <Err id="ln-name-err" text={errs.name} />
      </Labeled>
      <div role="radiogroup" aria-label="Kind" className="flex flex-wrap gap-2">
        {KIND_CHIPS.map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={f.kind === k}
            onClick={() => set({ kind: k })}
            className={CHIP}
            style={chipStyle(f.kind === k)}
          >
            <KindIcon kind={k} size={16} />
            {l}
          </button>
        ))}
      </div>
      <Labeled id="ln-lender" label="Lender" optional>
        <input
          id="ln-lender"
          type="text"
          maxLength={80}
          placeholder="HDFC Bank"
          value={f.lender}
          onChange={(e) => set({ lender: e.target.value })}
          className={FIELD}
        />
      </Labeled>
      <div className="grid gap-4 min-[480px]:grid-cols-2">
        <Labeled id="ln-amount" label="Amount borrowed">
          <Affix pre={currencySymbol()} bad={!!errs.amount}>
            <input
              id="ln-amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={showTyped(f.amount)}
              aria-invalid={!!errs.amount}
              aria-describedby={errs.amount ? "ln-amount-err" : undefined}
              onChange={(e) => set({ amount: cleanAmount(e.target.value) })}
              className={`tabular ${BARE}`}
            />
          </Affix>
          <Err id="ln-amount-err" text={errs.amount} />
        </Labeled>
        <Labeled id="ln-rate" label="Interest a year">
          <Affix post="%" bad={!!errs.rate}>
            <input
              id="ln-rate"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={f.rate}
              aria-invalid={!!errs.rate}
              aria-describedby="ln-rate-help"
              onChange={(e) => set({ rate: e.target.value.replace(/[^\d.]/g, "").slice(0, 6) })}
              className={`tabular ${BARE}`}
            />
          </Affix>
          {errs.rate ? (
            <Err id="ln-rate-help" text={errs.rate} />
          ) : (
            <span id="ln-rate-help" className="text-[13px] text-muted">
              No-cost EMI? Enter 0.
            </span>
          )}
        </Labeled>
        <Labeled id="ln-tenure" label="Tenure">
          <Affix bad={!!errs.tenure}>
            <input
              id="ln-tenure"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={f.tenure}
              aria-invalid={!!errs.tenure}
              aria-describedby={errs.tenure ? "ln-tenure-err" : undefined}
              onChange={(e) => set({ tenure: e.target.value.replace(/\D/g, "").slice(0, 3) })}
              className={`tabular ${BARE}`}
            />
            <span
              role="radiogroup"
              aria-label="Tenure in"
              className="flex flex-none gap-0.5 rounded-full bg-tile p-[3px]"
            >
              {(
                [
                  ["y", "Years"],
                  ["m", "Months"],
                ] as const
              ).map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={f.unit === k}
                  onClick={() => set({ unit: k })}
                  className="h-8 cursor-pointer rounded-full border-0 px-3 text-[13px] font-semibold"
                  style={{
                    background: f.unit === k ? "var(--ink)" : "transparent",
                    color: f.unit === k ? "var(--bg)" : "var(--muted)",
                  }}
                >
                  {l}
                </button>
              ))}
            </span>
          </Affix>
          <Err id="ln-tenure-err" text={errs.tenure} />
        </Labeled>
        <div className="flex min-w-0 flex-col gap-2">
          <span id="ln-first" className="eyebrow">
            First EMI
          </span>
          <div className="flex gap-2" role="group" aria-labelledby="ln-first">
            <select
              aria-label="First EMI month"
              value={f.fm}
              onChange={(e) => set({ fm: Number(e.target.value) })}
              className={FIELD}
            >
              {MONTH.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
            <select
              aria-label="First EMI year"
              value={f.fy}
              onChange={(e) => set({ fy: Number(e.target.value) })}
              className={`${FIELD} max-w-[108px]`}
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>
        <Labeled id="ln-day" label="EMI day">
          <select id="ln-day" value={f.day} onChange={(e) => set({ day: Number(e.target.value) })} className={FIELD}>
            {Array.from({ length: 28 }, (_, i) => (
              <option key={i} value={i + 1}>
                {ord(i + 1)} of the month
              </option>
            ))}
          </select>
        </Labeled>
        <Labeled id="ln-paid" label="EMIs paid so far">
          <input
            id="ln-paid"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={touched ? f.paid : String(due)}
            aria-describedby="ln-paid-help"
            onChange={(e) => {
              setTouched(true);
              set({ paid: e.target.value.replace(/\D/g, "").slice(0, 3) });
            }}
            className={`tabular ${FIELD}`}
          />
          <span id="ln-paid-help" className="text-[13px] text-pretty text-muted">
            {due
              ? `${monthLabel(firstEmi)} to now is ${due}. Change it if you missed any.`
              : "How many EMIs you’ve already paid"}
          </span>
        </Labeled>
      </div>
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="eyebrow mb-2">Link to a recurring bill</legend>
        <div role="radiogroup" aria-label="Link to a recurring bill" className="flex flex-col gap-2">
          {billOpts.map(([k, l, s]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={f.bill === k}
              onClick={() => set({ bill: k })}
              className="flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-left text-ink"
              style={chipStyle(f.bill === k)}
            >
              <span
                aria-hidden
                className="mt-0.5 grid size-5 flex-none place-items-center rounded-full border-2"
                style={{ borderColor: f.bill === k ? "var(--lime)" : "var(--line-2)" }}
              >
                {f.bill === k && <span className="size-2.5 rounded-full bg-lime" />}
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="text-sm font-semibold">{l}</span>
                <span className="text-[13px] text-muted">{s}</span>
              </span>
            </button>
          ))}
        </div>
      </fieldset>
      <div
        aria-live="polite"
        className="tabular grid grid-cols-3 gap-2 rounded-xl bg-tile-2 p-3.5 text-[13px] text-muted"
      >
        <span className="flex flex-col gap-0.5">
          EMI<b className="text-[15px] text-ink">{valid ? inr(emi) : "—"}</b>
        </span>
        <span className="flex flex-col gap-0.5">
          Total interest
          <b className="text-[15px] text-ink">{valid ? inr(rows.reduce((s, r) => s + r.interest, 0)) : "—"}</b>
        </span>
        <span className="flex flex-col gap-0.5">
          Last EMI<b className="text-[15px] text-ink">{rows.length ? monthLabel(rows[rows.length - 1].date) : "—"}</b>
        </span>
      </div>
      {debt &&
        onDelete &&
        (confirm ? (
          <div role="alert" className="flex flex-col gap-3 rounded-xl bg-danger-soft p-3.5">
            <span className="text-sm text-pretty text-ink">
              Delete {debt.name}? Its logged EMIs and its place in the planner go too. Expenses already in the ledger
              stay.
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onDelete}
                className="h-10 cursor-pointer rounded-full border-0 bg-danger px-4 text-sm font-bold text-danger-ink"
              >
                Delete loan
              </button>
              <button
                type="button"
                onClick={() => setConfirm(false)}
                className="h-10 cursor-pointer rounded-full border border-line-2 bg-transparent px-4 text-sm font-semibold text-ink"
              >
                Keep it
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirm(true)}
            className="flex cursor-pointer items-center gap-2 self-start border-0 bg-transparent py-1 text-sm font-semibold text-danger"
          >
            <Trash2 size={14} />
            Delete this loan
          </button>
        ))}
    </Dialog>
  );
}

export function LogEmiSheet({
  ctx,
  debt,
  row,
  bill,
  onClose,
  onSave,
}: {
  ctx: PopupContext;
  debt: Debt;
  /** The next unlogged EMI. */
  row: Row;
  /** The linked bill, when there is one. */
  bill: RecurringItem | null;
  onClose: () => void;
  onSave: (date: string, prepaid: number) => void;
}) {
  const { today } = ctx;
  // A linked EMI records a ledger entry, which can't go before last cycle.
  const min = bill ? ctx.earliest : debt.start_date;
  const [date, setDate] = useState(row.date > today ? today : row.date < min ? min : row.date);
  const [extra, setExtra] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const prepaid = paise(extra);

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={debt.name}
      title={`Log ${MONTH[Number(row.date.slice(5, 7)) - 1]} EMI`}
      dirty={!!extra}
      error={err}
      submitLabel={`Log ${inr(row.emi + prepaid)}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (prepaid > row.balance) return setErr(`That’s more than the ${inr(row.balance)} left after this EMI.`);
        onSave(date, prepaid);
      }}
    >
      <div className="tabular flex justify-between gap-3 rounded-xl bg-tile-2 p-4">
        <span className="flex flex-col gap-1 text-[13px] text-muted">
          EMI<b className="text-xl text-ink">{inr(row.emi)}</b>
        </span>
        <span className="flex flex-col items-end gap-1 text-[13px] text-muted">
          Of which interest<b className="text-xl text-ink">{inr(row.interest)}</b>
        </span>
      </div>
      <DateField
        ctx={ctx}
        id="emi-date"
        label="Paid on"
        value={date}
        onChange={setDate}
        min={min}
        max={today}
        hint={false}
      />
      <Labeled id="emi-extra" label="Prepaid on top" optional>
        <Affix pre={currencySymbol()}>
          <input
            id="emi-extra"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={showTyped(extra)}
            aria-describedby="emi-extra-help"
            onChange={(e) => {
              setErr(null);
              setExtra(cleanAmount(e.target.value));
            }}
            className={`tabular ${BARE}`}
          />
        </Affix>
        <span id="emi-extra-help" className="text-[13px] text-muted">
          Goes straight to the balance, so the loan ends sooner. The EMI stays the same.
        </span>
      </Labeled>
      <p className="m-0 text-sm text-pretty text-ink-2">
        {bill
          ? `This also records ${bill.name} in Bills, so it isn’t counted twice.`
          : "It isn’t linked to a bill, so this only updates the loan. If you paid by card, the card bill already has it."}
      </p>
    </Dialog>
  );
}
