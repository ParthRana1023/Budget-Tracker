"use client";

// Debts (design handoff v12, Debts.dc.html; plans/v12-ui-plan.md UI-2): what's left on every loan,
// a loan's detail with its balance over time and logged EMIs, and the payoff planner. At 760 px and
// up a list column sits beside the detail, like People; narrower, the detail replaces the list
// with a "‹ Debts" back row. The numbers come from lib/debts.mjs.

import { useExampleMoney } from "@/components/site/ExampleMoney";
import { useEffect, useMemo, useState } from "react";
import { CalendarClock, Check, ChevronLeft, ChevronRight, Link2, Minus, Plus, TrendingDown } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { emiOf, payoff, payoffPlan, schedule, type Row } from "@/lib/debts.mjs";
import { cycleKeyFor, monthLabel, shortDate } from "@/lib/cycle.mjs";
import { inr } from "@/lib/money.mjs";
import type { Act } from "../dashboard/Investments";
import type { PopupContext } from "../dashboard/popups/context";
import { cleanAmount } from "../dashboard/popups/parts";
import type { Debt, DebtPayment } from "../dashboard/types";
import { KindIcon, LoanSheet, LogEmiSheet, MONTH, ord, type BillLink, type LoanFields } from "./DebtSheets";

type Method = "avalanche" | "snowball";
const FAIL = "Couldn’t save. Check your connection and try again.";
const NARROW = "(max-width: 759.98px)";
const PLANNER = "planner";
const SHOWN = 6;
const BACK =
  "-ml-2.5 flex h-11 cursor-pointer items-center gap-0.5 self-start rounded-full border-0 bg-transparent pr-3.5 pl-1.5 text-sm font-semibold text-ink-2 hover:text-ink active:bg-tile-2";
const OUTLINE =
  "flex h-11 cursor-pointer items-center justify-center gap-2 rounded-full border border-line-2 bg-transparent px-4 text-sm font-bold text-ink hover:bg-tile-2";
const LIME =
  "flex h-11 cursor-pointer items-center justify-center gap-2 rounded-full border-0 bg-lime px-5 text-sm font-bold text-lime-ink disabled:cursor-not-allowed disabled:opacity-40";
const CARD = "rounded-[18px] border border-line bg-tile";
const STEP = 500;
const QUICK = [0, 1000, 2500, 5000];

/** 17 -> '1 year 5 months'. */
const span = (n: number) => {
  const y = Math.floor(n / 12),
    m = n % 12;
  return (
    [y && `${y} ${y === 1 ? "year" : "years"}`, m && `${m} ${m === 1 ? "month" : "months"}`]
      .filter(Boolean)
      .join(" ") || "—"
  );
};
const longMonth = (iso: string) => `${MONTH[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const rateText = (d: Debt) => (Number(d.rate) ? `${Number(d.rate)}%` : "no-cost");
/** The planner's target order (same as payoffPlan): avalanche = highest rate, snowball = smallest balance. */
const byMethod = (method: Method) => (a: { left: number; rate: number }, b: { left: number; rate: number }) =>
  method === "snowball" ? a.left - b.left || b.rate - a.rate : b.rate - a.rate || a.left - b.left;

function Bar({ pct, h }: { pct: number; h: number }) {
  return (
    <span className="block w-full overflow-hidden rounded-full bg-track" style={{ height: h }}>
      <span className="block h-full rounded-full bg-lime" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </span>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl bg-tile-2 p-3.5">
      <span className="text-[13px] text-muted">{label}</span>
      <b className="tabular text-lg leading-tight">{value}</b>
      {sub && <span className="text-[13px] text-muted">{sub}</span>}
    </div>
  );
}

export default function Debts({
  ctx,
  debts: all,
  payments,
  payoffExtra,
  payoffMethod,
  act,
  onSub,
}: {
  ctx: PopupContext;
  debts: Debt[];
  payments: DebtPayment[];
  payoffExtra: number;
  payoffMethod: Method;
  act: Act;
  /** A phone loan detail or the planner is open: the shell hides its "‹ More" row (U4). Stable. */
  onSub: (open: boolean) => void;
}) {
  const { today, recurringItems } = ctx;
  const debts = useMemo(() => all.filter((d) => !d.closed_on), [all]);
  const rows = useMemo(() => debts.map((d) => ({ d, p: payoff(d, payments, today) })), [debts, payments, today]);
  const saved = useMemo(
    () => payoffPlan(debts, payments, today, payoffExtra, payoffMethod),
    [debts, payments, today, payoffExtra, payoffMethod],
  );
  const left = rows.reduce((s, r) => s + r.p.left, 0);
  const borrowed = debts.reduce((s, d) => s + Number(d.principal), 0);
  const emis = rows.filter((r) => !r.p.done).reduce((s, r) => s + r.p.emi, 0);

  const [narrow, setNarrow] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [dlg, setDlg] = useState<{ t: "add" } | { t: "edit"; d: Debt } | { t: "log"; d: Debt; row: Row } | null>(null);
  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    const q = new URLSearchParams(window.location.search);
    if (q.get("dv") === PLANNER) setSel(PLANNER);
    else if (q.get("loan")) setSel(q.get("loan"));
    return () => mq.removeEventListener("change", on);
  }, []);
  const picked =
    sel === PLANNER && debts.length
      ? PLANNER
      : (debts.find((d) => d.id === sel)?.id ?? (narrow ? null : (debts[0]?.id ?? null)));
  useEffect(() => onSub(narrow && !!picked), [narrow, picked, onSub]);
  useEffect(() => () => onSub(false), [onSub]);
  const pick = (k: string | null) => {
    setSel(k);
    window.history.replaceState(
      null,
      "",
      k === PLANNER ? "/debts?dv=planner" : k ? `/debts?loan=${encodeURIComponent(k)}` : "/debts",
    );
    if (narrow) window.scrollTo(0, 0);
  };

  const db = createClient();
  /** Bills a loan can link to: active expenses not already paying another open loan. */
  const billsFor = (d?: Debt) =>
    recurringItems.filter(
      (r) =>
        r.type === "expense" &&
        (r.active || r.id === d?.recurring_item_id) &&
        !debts.some((x) => x.id !== d?.id && x.recurring_item_id === r.id),
    );
  /** The "<Name> EMI" bill on the EMI day, in the fixed EMI category when there is one. */
  const ownBill = (f: LoanFields, emi: number) => {
    const cat =
      ctx.categories.find((c) => c.type === "fixed" && /emi|loan/i.test(c.name)) ??
      ctx.categories.find((c) => c.type === "fixed");
    return db
      .from("recurring_items")
      .insert({
        user_id: ctx.userId,
        name: `${f.name} EMI`.slice(0, 80),
        amount: emi,
        type: "expense",
        category_id: cat?.id ?? null,
        day_of_month: Number(f.start_date.slice(8, 10)),
      })
      .select("id")
      .single();
  };
  const saveLoan = (f: LoanFields, bill: BillLink, emi: number, was?: Debt) => {
    setDlg(null);
    let made: string | null = null;
    void act(
      async () => {
        let item: string | null = bill === "none" ? null : bill;
        if (bill === "own") {
          const r = await ownBill(f, emi);
          if (r.error) return r;
          item = made = (r.data as { id: string }).id;
        }
        const row = { ...f, recurring_item_id: item };
        const r = was
          ? await db.from("debts").update(row).eq("id", was.id).select("id").single()
          : await db
              .from("debts")
              .insert({ user_id: ctx.userId, ...row })
              .select("id")
              .single();
        if (r.error && made) await db.from("recurring_items").delete().eq("id", made);
        return r;
      },
      was ? `${f.name} saved` : `Added ${f.name}`,
      FAIL,
      async (data) => {
        const id = (data as { id: string }).id;
        const r = was
          ? await db
              .from("debts")
              .update({
                name: was.name,
                kind: was.kind,
                lender: was.lender,
                principal: was.principal,
                rate: was.rate,
                tenure_months: was.tenure_months,
                start_date: was.start_date,
                paid_before: was.paid_before,
                recurring_item_id: was.recurring_item_id,
              })
              .eq("id", id)
          : await db.from("debts").delete().eq("id", id);
        if (!r.error && made) return db.from("recurring_items").delete().eq("id", made);
        return r;
      },
    );
  };
  const deleteLoan = (d: Debt) => {
    setDlg(null);
    const mine = payments.filter((p) => p.debt_id === d.id);
    void act(
      () => db.from("debts").delete().eq("id", d.id),
      `Deleted ${d.name}`,
      FAIL,
      async () => {
        // The loan comes back; its linked bill's entries relink by trigger, the rest are put back.
        const r = await db.from("debts").insert(d);
        if (r.error) return r;
        const own = mine.filter((p) => !p.transaction_id);
        if (own.length) {
          const p = await db.from("debt_payments").insert(own);
          if (p.error) return p;
        }
        for (const p of mine.filter((x) => x.transaction_id && Number(x.prepaid) > 0)) {
          const u = await db
            .from("debt_payments")
            .update({ prepaid: p.prepaid })
            .eq("transaction_id", p.transaction_id!);
          if (u.error) return u;
        }
        return { error: null };
      },
    ).then((ok) => ok && pick(null));
  };
  const logEmi = (d: Debt, row: Row, date: string, prepaid: number) => {
    setDlg(null);
    const bill = recurringItems.find((r) => r.id === d.recurring_item_id) ?? null;
    const msg = `${MONTH[Number(row.date.slice(5, 7)) - 1]} EMI logged for ${d.name}`;
    if (bill) {
      // Recording the bill makes the payment row (trigger); a prepayment goes on that row.
      void act(
        async () => {
          const r = await db.rpc("record_entry_with_recurring", {
            p_type: "expense",
            p_amount: row.emi,
            p_date: date,
            p_category_id: bill.category_id,
            p_note: bill.name,
            p_item_id: bill.id,
            p_income_type: bill.income_type,
            p_cycle_key: cycleKeyFor(date, ctx.schedule),
          });
          if (r.error || !prepaid) return r;
          const u = await db
            .from("debt_payments")
            .update({ prepaid })
            .eq("transaction_id", r.data as string);
          return { error: u.error, data: r.data };
        },
        msg,
        FAIL,
        (txId) =>
          db
            .from("transactions")
            .delete()
            .eq("id", txId as string),
      );
      return;
    }
    void act(
      () =>
        db
          .from("debt_payments")
          .insert({ user_id: ctx.userId, debt_id: d.id, date, amount: row.emi, prepaid })
          .select("id")
          .single(),
      msg,
      FAIL,
      (data) =>
        db
          .from("debt_payments")
          .delete()
          .eq("id", (data as { id: string }).id),
    );
  };
  const savePlan = (extra: number, method: Method) =>
    act(
      () => db.rpc("update_preferences", { p_changes: { payoff_extra: extra, payoff_method: method } }),
      "Plan saved",
      FAIL,
      () => db.rpc("update_preferences", { p_changes: { payoff_extra: payoffExtra, payoff_method: payoffMethod } }),
    );

  const planLine =
    payoffExtra > 0 && saved.debtFreeDate
      ? `${inr(payoffExtra)} extra a month · debt-free ${monthLabel(saved.debtFreeDate)}${saved.monthsSaved ? `, ${span(saved.monthsSaved)} sooner` : ""}`
      : "See how much sooner a little extra gets you there";

  const listCol = (
    <div className="flex min-w-0 flex-col gap-4 min-[760px]:pr-6">
      <h1 className="m-0 font-serif text-[56px] leading-none font-normal">Debts</h1>
      {debts.length ? (
        <>
          <div className="flex flex-col gap-2">
            <span className="eyebrow">Still to pay</span>
            <span className="tabular font-serif text-[52px] leading-none">{inr(left)}</span>
            <span className="tabular text-sm text-ink-2">
              of {inr(borrowed)} borrowed · {borrowed ? Math.round((1 - left / borrowed) * 100) : 0}% paid
            </span>
            <Bar pct={borrowed ? (1 - left / borrowed) * 100 : 0} h={8} />
            <div className="mt-1 grid grid-cols-2 gap-2">
              <Stat label="EMIs a month" value={inr(emis)} />
              <Stat label="Debt-free" value={saved.debtFreeDate ? monthLabel(saved.debtFreeDate) : "—"} />
            </div>
          </div>
          <button
            type="button"
            onClick={() => pick(PLANNER)}
            aria-current={picked === PLANNER || undefined}
            className="flex min-h-[68px] cursor-pointer items-center gap-3.5 rounded-[18px] border bg-lime-soft p-4 text-left text-ink"
            style={{ borderColor: picked === PLANNER ? "var(--lime)" : "transparent" }}
          >
            <span className="grid size-10 flex-none place-items-center rounded-xl bg-lime text-lime-ink">
              <TrendingDown size={20} aria-hidden />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <b className="text-[15px]">Payoff planner</b>
              <span className="text-[13px] text-pretty text-ink-2">{planLine}</span>
            </span>
            <ChevronRight size={18} aria-hidden className="flex-none text-muted" />
          </button>
          <span className="eyebrow mt-1">Loans · {debts.length}</span>
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {rows.map(({ d, p }) => (
              <li key={d.id}>
                <button
                  type="button"
                  onClick={() => pick(d.id)}
                  aria-current={picked === d.id || undefined}
                  aria-label={`${d.name}, ${inr(p.left)} left, ${p.paidPct}% paid${p.endDate ? `, ends ${longMonth(p.endDate)}` : ""}${p.late ? ", EMI not logged" : ""}`}
                  className="flex w-full cursor-pointer flex-col gap-3 rounded-[18px] border p-4 text-left text-ink"
                  style={{
                    borderColor: picked === d.id ? "var(--line-2)" : "var(--line)",
                    background: picked === d.id ? "var(--tile-2)" : "var(--tile)",
                  }}
                >
                  <span className="flex items-center gap-3">
                    <span className="grid size-10 flex-none place-items-center rounded-xl bg-tile-2 text-ink-2">
                      <KindIcon kind={d.kind} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <b className="truncate text-[15px]">{d.name}</b>
                      <span className="truncate text-[13px] text-muted">
                        {[d.lender, Number(d.rate) ? `${Number(d.rate)}%` : "No-cost EMI"].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <b className="tabular flex-none text-[15px]">{inr(p.left)}</b>
                  </span>
                  <Bar pct={p.paidPct} h={6} />
                  <span className="tabular flex justify-between gap-2 text-[13px] text-ink-2">
                    <span>
                      {p.done ? "Paid off" : `${p.paidPct}% paid`} · EMI {inr(p.emi)}
                    </span>
                    {p.endDate && <span>Ends {monthLabel(p.endDate)}</span>}
                  </span>
                  {p.late && p.nextDue && (
                    <span className="flex items-center gap-1.5 text-[13px] font-semibold text-warn">
                      <CalendarClock size={14} aria-hidden />
                      {MONTH[Number(p.nextDue.slice(5, 7)) - 1]} EMI not logged yet
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => setDlg({ t: "add" })}
            aria-haspopup="dialog"
            className={`${OUTLINE} h-12`}
          >
            <Plus size={16} aria-hidden />
            Add a loan
          </button>
        </>
      ) : (
        <section aria-labelledby="db-empty-h" className={`${CARD} flex flex-col items-start gap-4 p-6`}>
          <span className="grid size-12 place-items-center rounded-2xl bg-lime-soft text-lime-text">
            <TrendingDown size={22} aria-hidden />
          </span>
          <h2 id="db-empty-h" className="m-0 font-serif text-[36px] leading-[1.05] font-normal">
            No loans added
          </h2>
          <p className="m-0 text-pretty text-ink-2">
            Add a home, car, education or personal loan. You’ll see what’s left, when it ends, and how much interest a
            little extra each month saves.
          </p>
          <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm text-ink-2">
            {[
              "Link the EMI to a bill and it’s logged when you record the bill",
              "Loans count against your net worth",
              "Loan milestone alerts turn on once you add one",
            ].map((t) => (
              <li key={t} className="flex items-start gap-2">
                <Check size={16} aria-hidden className="mt-0.5 flex-none text-lime-text" />
                {t}
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setDlg({ t: "add" })} aria-haspopup="dialog" className={`${LIME} h-12`}>
            <Plus size={16} aria-hidden />
            Add a loan
          </button>
        </section>
      )}
      <p className="m-0 text-[13px] text-pretty text-muted">
        Credit card bills aren’t loans here. They stay on the Dashboard and count in Net worth.
      </p>
    </div>
  );

  const loan = debts.find((d) => d.id === picked);
  return (
    <>
      <div
        className={
          debts.length ? "grid gap-6 min-[760px]:grid-cols-[360px_minmax(0,1fr)] min-[760px]:gap-0" : "max-w-[560px]"
        }
      >
        {(!narrow || !picked) && (
          <aside className="min-w-0 min-[760px]:border-r min-[760px]:border-line">{listCol}</aside>
        )}
        {picked && (
          <div className="flex min-w-0 flex-col gap-4 min-[760px]:pl-8">
            {narrow && (
              <button type="button" onClick={() => pick(null)} className={BACK}>
                <ChevronLeft size={20} aria-hidden />
                Debts
              </button>
            )}
            {picked === PLANNER ? (
              <PayoffPlanner
                key={`${payoffExtra}:${payoffMethod}`}
                debts={debts}
                payments={payments}
                today={today}
                left={left}
                savedExtra={payoffExtra}
                savedMethod={payoffMethod}
                onSave={savePlan}
              />
            ) : (
              loan && (
                <LoanDetail
                  key={loan.id}
                  d={loan}
                  payments={payments}
                  today={today}
                  bill={recurringItems.find((r) => r.id === loan.recurring_item_id) ?? null}
                  onEdit={() => setDlg({ t: "edit", d: loan })}
                  onLog={(row) => setDlg({ t: "log", d: loan, row })}
                />
              )
            )}
          </div>
        )}
      </div>

      {(dlg?.t === "add" || dlg?.t === "edit") && (
        <LoanSheet
          ctx={ctx}
          debt={dlg.t === "edit" ? dlg.d : undefined}
          payments={payments}
          bills={billsFor(dlg.t === "edit" ? dlg.d : undefined)}
          onClose={() => setDlg(null)}
          onSave={(f, bill, emi) => saveLoan(f, bill, emi, dlg.t === "edit" ? dlg.d : undefined)}
          onDelete={dlg.t === "edit" ? () => deleteLoan(dlg.d) : undefined}
        />
      )}
      {dlg?.t === "log" && (
        <LogEmiSheet
          ctx={ctx}
          debt={dlg.d}
          row={dlg.row}
          bill={recurringItems.find((r) => r.id === dlg.d.recurring_item_id) ?? null}
          onClose={() => setDlg(null)}
          onSave={(date, prepaid) => logEmi(dlg.d, dlg.row, date, prepaid)}
        />
      )}
    </>
  );
}

function LoanDetail({
  d,
  payments,
  today,
  bill,
  onEdit,
  onLog,
}: {
  d: Debt;
  payments: DebtPayment[];
  today: string;
  bill: { name: string; day_of_month: number | null } | null;
  onEdit: () => void;
  onLog: (row: Row) => void;
}) {
  const [all, setAll] = useState(false);
  const rows = useMemo(() => schedule(d, payments), [d, payments]);
  const p = payoff(d, payments, today);
  const next = rows[p.logged] ?? null;
  const day = Number((rows[0]?.date ?? d.start_date).slice(8, 10));
  const logged = rows.slice(0, p.logged).reverse();
  const kind = d.kind.charAt(0).toUpperCase() + d.kind.slice(1);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <span className="eyebrow">{[kind, d.lender].filter(Boolean).join(" · ")}</span>
          <h2 className="m-0 font-serif text-[clamp(40px,7vw,60px)] leading-none font-normal">{d.name}</h2>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onEdit} aria-haspopup="dialog" className={OUTLINE}>
            Edit
          </button>
          <button
            type="button"
            onClick={() => next && onLog(next)}
            disabled={p.done || !next}
            aria-haspopup="dialog"
            className={LIME}
          >
            Log EMI
          </button>
        </div>
      </div>

      {p.late && next && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-[18px] bg-warn-soft p-4">
          <CalendarClock size={18} aria-hidden className="flex-none text-warn" />
          <span className="min-w-0 flex-1 text-sm text-pretty text-ink">
            Your {MONTH[Number(next.date.slice(5, 7)) - 1]} EMI of {inr(next.emi)} was due on {shortDate(next.date)}.
            Log it once it’s paid.
          </span>
          <button type="button" onClick={() => onLog(next)} aria-haspopup="dialog" className={LIME}>
            Log it
          </button>
        </div>
      )}

      <section className={`${CARD} flex flex-col gap-4 p-[clamp(18px,3vw,26px)]`}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="tabular font-serif text-[clamp(48px,8vw,72px)] leading-none">{inr(p.left)}</span>
          <span className="tabular text-sm text-ink-2">left of {inr(Number(d.principal))}</span>
        </div>
        <Bar pct={p.paidPct} h={10} />
        <span className="tabular text-[13px] text-muted">
          {p.paidPct}% paid · {p.logged} of {p.total} EMIs logged
        </span>
        <div className="grid grid-cols-2 gap-2 min-[1000px]:grid-cols-4">
          <Stat label="EMI" value={inr(emiOf(d))} sub={`on the ${ord(day)}`} />
          <Stat label="Interest" value={`${Number(d.rate)}%`} sub={Number(d.rate) ? "a year" : "No-cost EMI"} />
          <Stat
            label="Ends"
            value={p.endDate ? monthLabel(p.endDate) : "—"}
            sub={
              p.done
                ? "Paid off"
                : p.monthsLeft != null
                  ? `${p.monthsLeft} ${p.monthsLeft === 1 ? "EMI" : "EMIs"} left`
                  : undefined
            }
          />
          <Stat
            label="Interest to go"
            value={p.interestLeft != null ? inr(p.interestLeft) : "—"}
            sub={`${inr(p.interestPaid)} paid so far`}
          />
        </div>
      </section>

      {rows.length > 0 && <BalanceChart d={d} rows={rows} logged={p.logged} />}

      <section className={`${CARD} flex flex-wrap items-center gap-3.5 p-4`}>
        <span className="grid size-10 flex-none place-items-center rounded-xl bg-lime-soft text-lime-text">
          <Link2 size={18} aria-hidden />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b className="text-[15px]">{bill ? `Paid through ${bill.name}` : "Not linked to a bill"}</b>
          <span className="text-[13px] text-pretty text-muted">
            {bill
              ? `Recording ${bill.name} in Bills logs this EMI too, on the ${ord(bill.day_of_month ?? day)} each month.`
              : "Log each EMI here. Link it to a bill and recording the bill logs the EMI for you."}
          </span>
        </span>
        <button type="button" onClick={onEdit} aria-haspopup="dialog" className={OUTLINE}>
          {bill ? "Change" : "Link a bill"}
        </button>
      </section>

      {logged.length > 0 && (
        <section className={`${CARD} flex flex-col p-[clamp(18px,3vw,26px)] pb-4`}>
          <div className="flex items-baseline justify-between gap-3 border-b border-line pb-3">
            <h3 className="m-0 font-serif text-[28px] leading-none font-normal">Logged EMIs</h3>
            <span className="text-[13px] text-muted">{logged.length} logged</span>
          </div>
          <ul className="m-0 flex list-none flex-col p-0">
            {(all ? logged : logged.slice(0, SHOWN)).map((r) => (
              <li
                key={r.n}
                className="flex items-center justify-between gap-3 border-b border-line py-3.5 last:border-0"
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <b className="text-[15px]">{longMonth(r.date)}</b>
                  <span className="tabular text-[13px] text-pretty text-muted">
                    {r.paidOn ? `Paid ${shortDate(r.paidOn)}` : "Paid before tracking"} · {inr(r.interest)} interest ·{" "}
                    {inr(r.principal + r.extra)} off the balance
                  </span>
                </span>
                <span className="flex flex-none flex-col items-end gap-1">
                  <b className="tabular text-[15px]">{inr(r.emi)}</b>
                  {r.extra > 0 && (
                    <span className="rounded-full bg-lime-soft px-2 py-0.5 text-[12px] font-semibold text-lime-text">
                      {inr(r.extra)} prepaid
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {logged.length > SHOWN && (
            <button
              type="button"
              onClick={() => setAll(!all)}
              aria-expanded={all}
              className="mt-2 h-11 cursor-pointer self-start border-0 bg-transparent p-0 text-sm font-bold text-lime-text"
            >
              {all ? "Show fewer" : `Show all ${logged.length}`}
            </button>
          )}
        </section>
      )}
    </>
  );
}

/** Balance from the start to payoff: logged months solid with a fill, the rest dashed. */
function BalanceChart({ d, rows, logged }: { d: Debt; rows: Row[]; logged: number }) {
  const P = Number(d.principal);
  const pts = [P, ...rows.map((r) => r.balance)];
  const n = pts.length - 1;
  const x = (i: number) => (i / n) * 100;
  const y = (b: number) => 4 + (1 - b / P) * 92;
  const line = (from: number, to: number) =>
    pts
      .slice(from, to + 1)
      .map((b, i) => `${i ? "L" : "M"}${x(from + i)},${y(b)}`)
      .join(" ");
  const now = pts[logged];
  const end = rows[rows.length - 1];
  const at = x(logged);
  return (
    <section className={`${CARD} flex flex-col gap-4 p-[clamp(18px,3vw,26px)]`}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 className="m-0 font-serif text-[28px] leading-none font-normal">Balance over time</h3>
        <span className="flex gap-4 text-[12px] text-muted" aria-hidden>
          <span className="flex items-center gap-1.5">
            <span className="h-[3px] w-4 rounded-full bg-debt" />
            Paid so far
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dashed border-muted" />
            Still to go
          </span>
        </span>
      </div>
      <div
        role="img"
        aria-label={`Balance falls from ${inr(P)} in ${longMonth(d.start_date)} to ${inr(now)} today${end.balance <= 0 ? `, and reaches zero in ${longMonth(end.date)}` : ""}.`}
        className="relative mt-6 h-[170px]"
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
          <line x1="0" x2="100" y1="50" y2="50" stroke="var(--line)" vectorEffect="non-scaling-stroke" />
          <line x1="0" x2="100" y1="100" y2="100" stroke="var(--line)" vectorEffect="non-scaling-stroke" />
          {logged > 0 && <path d={`${line(0, logged)} L${at},100 L0,100 Z`} fill="var(--debt)" fillOpacity={0.12} />}
          {logged < n && (
            <path
              d={line(logged, n)}
              fill="none"
              stroke="var(--muted)"
              strokeWidth={1.5}
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {logged > 0 && (
            <path
              d={line(0, logged)}
              fill="none"
              stroke="var(--debt)"
              strokeWidth={2.5}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        <span
          aria-hidden
          className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-tile bg-debt"
          style={{ left: `${at}%`, top: `${y(now)}%` }}
        />
        <span
          aria-hidden
          className="tabular absolute rounded-md bg-ink px-2 py-1 text-[12px] font-semibold whitespace-nowrap text-bg"
          style={{
            left: `${at}%`,
            top: `${y(now)}%`,
            transform: `translate(${at > 70 ? "-100%" : at < 15 ? "0" : "-50%"}, calc(-100% - 10px))`,
          }}
        >
          Today · {inr(now)}
        </span>
      </div>
      <div className="tabular flex justify-between gap-3 text-[12px] text-muted">
        <span>
          {monthLabel(d.start_date)} · {inr(P)}
        </span>
        <span>
          {monthLabel(end.date)} · {inr(end.balance)}
        </span>
      </div>
    </section>
  );
}

export function PayoffPlanner({
  debts,
  payments,
  today,
  left,
  savedExtra,
  savedMethod,
  onSave,
}: {
  debts: Debt[];
  payments: DebtPayment[];
  today: string;
  left: number;
  savedExtra: number;
  savedMethod: Method;
  onSave?: (extra: number, method: Method) => Promise<unknown>;
}) {
  const { currencySymbol, inr, showTyped, toMajor, toMinor } = useExampleMoney();
  const field = (value: number) => String(toMajor(Math.round(value)));
  const [typed, setTyped] = useState(savedExtra ? field(savedExtra) : "");
  const [method, setMethod] = useState<Method>(savedMethod);
  const extra = toMinor(Number(typed) || 0);
  const dirty = extra !== savedExtra || method !== savedMethod;
  const plan = useMemo(
    () => payoffPlan(debts, payments, today, extra, method),
    [debts, payments, today, extra, method],
  );
  const step = toMinor(STEP);
  const order = debts
    .map((d) => ({ d, left: payoff(d, payments, today).left, rate: Number(d.rate) }))
    .filter((x) => x.left > 0)
    .sort(byMethod(method));
  const ends = new Map(plan.order.map((o) => [o.id, o]));
  const sooner = plan.monthsSaved ?? 0;

  return (
    <>
      <div className="flex flex-col gap-2">
        <span className="eyebrow">
          {debts.length} {debts.length === 1 ? "loan" : "loans"} · {inr(left)} left
        </span>
        <h2 className="m-0 font-serif text-[clamp(40px,7vw,60px)] leading-none font-normal">Payoff planner</h2>
        <p className="m-0 max-w-[560px] font-serif text-[22px] leading-snug text-pretty text-ink-2 italic">
          Pay a little extra each month and see when you’re debt-free. Your EMIs don’t change.
        </p>
      </div>

      <section className={`${CARD} flex flex-col gap-3.5 p-[clamp(18px,3vw,24px)]`}>
        <label htmlFor="pl-extra" className="text-sm font-semibold">
          Extra per month
        </label>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            aria-label={`${inr(step)} less`}
            onClick={() => setTyped(field(Math.max(0, extra - step)))}
            className="grid size-11 flex-none cursor-pointer place-items-center rounded-full border border-line-2 bg-transparent text-ink hover:bg-tile-2"
          >
            <Minus size={18} aria-hidden />
          </button>
          <div className="flex h-14 min-w-0 flex-1 items-center gap-2 rounded-xl border border-line-2 bg-tile-2 px-4 focus-within:border-lime focus-within:shadow-[0_0_0_3px_var(--lime-soft)]">
            <span className="font-serif text-[28px] text-muted">{currencySymbol()}</span>
            <input
              id="pl-extra"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              value={showTyped(typed)}
              onChange={(e) => setTyped(cleanAmount(e.target.value))}
              className="tabular h-full w-full min-w-0 border-0 bg-transparent p-0 font-serif text-[32px] text-ink outline-none"
            />
          </div>
          <button
            type="button"
            aria-label={`${inr(step)} more`}
            onClick={() => setTyped(field(extra + step))}
            className="grid size-11 flex-none cursor-pointer place-items-center rounded-full border border-line-2 bg-transparent text-ink hover:bg-tile-2"
          >
            <Plus size={18} aria-hidden />
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {QUICK.map((q) => {
            const v = toMinor(q);
            return (
              <button
                key={q}
                type="button"
                aria-pressed={extra === v}
                onClick={() => setTyped(q ? field(v) : "")}
                className="h-10 cursor-pointer rounded-full border px-3.5 text-[13px] font-semibold text-ink"
                style={{
                  borderColor: extra === v ? "var(--lime)" : "var(--line-2)",
                  background: extra === v ? "var(--lime-soft)" : "transparent",
                }}
              >
                {q ? inr(v) : "None"}
              </button>
            );
          })}
        </div>
        <p className="m-0 text-[13px] text-pretty text-muted">
          {onSave
            ? "It comes out of safe to spend each cycle. To see the knock-on effect, open What if in Settings › Budget plan."
            : "Try an extra payment and compare the payoff methods for these example loans."}
        </p>
      </section>

      <div role="radiogroup" aria-label="Payoff method" className="grid gap-2.5 min-[560px]:grid-cols-2">
        {(
          [
            ["avalanche", "Avalanche", "Highest interest first. Saves the most money."],
            ["snowball", "Snowball", "Smallest balance first. Quick wins keep you going."],
          ] as const
        ).map(([k, l, s]) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={method === k}
            onClick={() => setMethod(k)}
            className="flex cursor-pointer items-start gap-3 rounded-[18px] border-[1.5px] p-4 text-left text-ink"
            style={{
              borderColor: method === k ? "var(--lime)" : "var(--line)",
              background: method === k ? "var(--lime-soft)" : "var(--tile)",
            }}
          >
            <span
              aria-hidden
              className="mt-0.5 grid size-5 flex-none place-items-center rounded-full border-2"
              style={{ borderColor: method === k ? "var(--lime)" : "var(--line-2)" }}
            >
              {method === k && <span className="size-2.5 rounded-full bg-lime" />}
            </span>
            <span className="flex flex-col gap-0.5">
              <b className="text-[15px]">{l}</b>
              <span className="text-[13px] text-ink-2">{s}</span>
            </span>
          </button>
        ))}
      </div>

      <div aria-live="polite" className="grid gap-2.5 min-[560px]:grid-cols-3">
        <div className="flex flex-col gap-1.5 rounded-[18px] bg-lime p-4 text-lime-ink">
          <span className="eyebrow" style={{ color: "inherit", opacity: 0.72 }}>
            Debt-free
          </span>
          <span className="font-serif text-[34px] leading-none">
            {plan.debtFreeDate ? monthLabel(plan.debtFreeDate) : "—"}
          </span>
          {plan.baseline.debtFreeDate && (
            <span className="text-[13px] opacity-80">was {monthLabel(plan.baseline.debtFreeDate)}</span>
          )}
        </div>
        <div className={`${CARD} flex flex-col gap-1.5 p-4`}>
          <span className="eyebrow">Sooner by</span>
          <span className="font-serif text-[34px] leading-none">{span(sooner)}</span>
          <span className="text-[13px] text-ink-2">
            {sooner > 0 && plan.months != null ? `${plan.months} months from now` : "Try an extra amount"}
          </span>
        </div>
        <div className={`${CARD} flex flex-col gap-1.5 p-4`}>
          <span className="eyebrow">Interest saved</span>
          <span className="tabular font-serif text-[34px] leading-none text-lime-text">{inr(plan.interestSaved)}</span>
          <span className="tabular text-[13px] text-ink-2">{inr(plan.interest)} still to pay</span>
        </div>
      </div>

      <section className={`${CARD} flex flex-col p-[clamp(18px,3vw,24px)] pb-2`}>
        <h3 className="m-0 font-serif text-[26px] leading-none font-normal">Where the extra goes</h3>
        <p className="m-0 mt-1.5 border-b border-line pb-3 text-[13px] text-muted">
          When a loan is paid off, its EMI joins the extra for the next one.
        </p>
        <ol className="m-0 flex list-none flex-col p-0">
          {order.map(({ d, left: l }, i) => {
            const o = ends.get(d.id);
            const same = !o?.endDate || !o.was || o.endDate.slice(0, 7) === o.was.slice(0, 7);
            const now = i === 0 && extra > 0;
            return (
              <li key={d.id} className="flex items-center gap-3.5 border-b border-line py-3.5 last:border-0">
                <span
                  className="grid size-8 flex-none place-items-center rounded-full text-[13px] font-bold"
                  style={{
                    background: now ? "var(--lime)" : "var(--tile-2)",
                    color: now ? "var(--lime-ink)" : "var(--ink-2)",
                  }}
                >
                  {i + 1}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <b className="truncate text-[15px]">{d.name}</b>
                  <span className="tabular text-[13px] text-muted">
                    {inr(l)} · {rateText(d)}
                    {now ? " · gets the extra now" : ""}
                  </span>
                </span>
                <span className="flex flex-none flex-col items-end gap-0.5 text-right">
                  <b className="text-[15px]">{o?.endDate ? `Paid off ${monthLabel(o.endDate)}` : "—"}</b>
                  <span className="text-[12px]" style={{ color: same ? "var(--muted)" : "var(--lime-text)" }}>
                    {same || !o?.was ? "no change" : `was ${monthLabel(o.was)}`}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
      </section>

      {onSave && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button type="button" onClick={() => void onSave(extra, method)} disabled={!dirty} className={`${LIME} h-12`}>
            {dirty ? "Save plan" : "Plan saved"}
          </button>
          <span className="text-[13px] text-pretty text-muted">
            {dirty
              ? "Saving shows this plan on Debts, the Dashboard and in What if."
              : savedExtra > 0
                ? `Saved: ${inr(savedExtra)} extra a month, ${savedMethod === "snowball" ? "smallest balance" : "highest interest"} first.`
                : "No extra saved yet."}
          </span>
          {dirty && (
            <button
              type="button"
              onClick={() => {
                setTyped(savedExtra ? field(savedExtra) : "");
                setMethod(savedMethod);
              }}
              className="h-11 cursor-pointer border-0 bg-transparent p-0 text-sm font-bold text-lime-text"
            >
              Undo changes
            </button>
          )}
        </div>
      )}
    </>
  );
}
