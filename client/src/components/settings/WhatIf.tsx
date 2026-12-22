"use client";

// What if (plans/v12-ui-plan.md UI-5, design handoff "What if"): try a change and see before →
// after for safe to spend, goal dates, the debt-free date and net worth in 12 months. Nothing is
// stored until Apply: save first and salary go back to the Budget plan fields (and their "Apply
// from when?" step), an extra loan payment is added to the saved payoff plan, and cuts and
// purchases stay a what-if. Its rows load when it opens; the Settings page doesn't carry them.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowRight, Landmark, PiggyBank, Scissors, ShoppingBag, TrendingUp } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { inr, showTyped } from "@/lib/money.mjs";
import { addDaysStr, monthLabel } from "@/lib/cycle.mjs";
import { withCycleLimits } from "@/lib/cycleLimits.mjs";
import { cycleFor, parseLocalDate } from "@/lib/periods.mjs";
import type { PayDayEntry } from "@/lib/periods.mjs";
import { addMonths, dueBetween } from "@/lib/investments.mjs";
import { netWorth } from "@/lib/netWorth.mjs";
import { usualSpend, whatIf } from "@/lib/whatIf.mjs";
import { forecastNext, planAheadHistory } from "@/lib/reports.mjs";
import { fetchAllTransactions } from "@/lib/settings.mjs";
import { errorFields, reportClientError } from "@/lib/log.mjs";
import Dialog from "../ui/Dialog";
import Slider from "../ui/Slider";
import { Segmented } from "../dashboard/TripReimburse";
import { cleanAmount, FIELD, OFFLINE, paise, SAVE_FAILED, Switch, toField } from "../dashboard/popups/parts";
import type {
  Category,
  CreditCard,
  CycleLimit,
  Debt,
  DebtPayment,
  Goal,
  Investment,
  InvestmentInterest,
  InvestmentValue,
  RecurringItem,
  Settings,
  Tx,
} from "../dashboard/types";

type Loaded = {
  entries: Tx[];
  goals: { id: string; name: string; remaining: number; target: string | null }[];
  investments: Investment[];
  debts: Debt[];
  payments: DebtPayment[];
  worth: number | null;
};
type Levers = {
  cut: { on: boolean; cat: string | null; pct: number; toGoals: boolean };
  buy: { on: boolean; what: string; cost: string; when: "this" | "next" };
  save: { on: boolean; pct: number };
  extra: { on: boolean; amount: string };
  salary: { on: boolean; amount: string; from: string };
};
/** What Apply sends back to the plan fields. */
export type PlanPreset = { salary?: number; savePct?: number };

const FOOTNOTE =
  "This scenario assumes you spend what’s safe to spend and investments hold their value. Goals fill in date order after scheduled investments. Category cuts use comparable completed cycles.";
const QUICK_EXTRA = [100000, 200000, 500000];
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const monthLong = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString("en-GB", { month: "long" });
const mon = (m: string | null | undefined, none: string) => (m ? monthLabel(`${m.slice(0, 7)}-01`) : none);
// The saved payoff plan's extra (as Debts › Payoff planner saves it).
const setExtra = (v: number) => createClient().rpc("update_preferences", { p_changes: { payoff_extra: v } });
const signed = (d: number) => `${d < 0 ? "−" : "+"}${inr(Math.abs(d))}`;

export default function WhatIf({
  open,
  onClose,
  userId,
  settings,
  schedule,
  today,
  safe,
  categories,
  recurringItems,
  cards,
  cycleLimits = [],
  onPlan,
  saved,
}: {
  open: boolean;
  onClose: () => void;
  userId: string;
  settings: Settings;
  schedule: PayDayEntry[];
  today: string;
  /** Safe to spend this cycle, as the Dashboard works it out. */
  safe: number;
  categories: Category[];
  recurringItems: RecurringItem[];
  cards: CreditCard[];
  /** One-cycle limits (v13): applied to next cycle's planned bills if set. */
  cycleLimits?: CycleLimit[];
  /** Save first and salary go to the plan fields. */
  onPlan: (preset: PlanPreset) => void;
  /** Refresh, then toast with Undo. */
  saved: (message: string, undo?: () => PromiseLike<{ error: unknown }>) => Promise<void>;
}) {
  const [data, setData] = useState<Loaded | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"change" | "result">("change");

  const pay = Number(settings.take_home_pay ?? 0);
  const amtMode = settings.savings_amount != null;
  const nowPct = amtMode
    ? pay
      ? Math.round((Number(settings.savings_amount) / pay) * 100)
      : 20
    : Number(settings.savings_pct ?? 20);
  const period = useMemo(() => cycleFor(parseLocalDate(today), schedule), [today, schedule]);
  const thisMonth = period.startStr.slice(0, 7);
  // "From" choices: this cycle's month, the next, and the next April (a new financial year).
  const fromChoices = useMemo(() => {
    const next = addMonths(`${thisMonth}-01`, 1).slice(0, 7);
    let apr = `${thisMonth.slice(0, 4)}-04`;
    while (apr <= next) apr = `${Number(apr.slice(0, 4)) + 1}-04`;
    return [thisMonth, next, apr].map(
      (m) =>
        [m, m.slice(0, 4) === today.slice(0, 4) ? monthLabel(`${m}-01`).slice(0, 3) : monthLabel(`${m}-01`)] as const,
    );
  }, [thisMonth, today]);
  const fresh = (): Levers => ({
    cut: { on: false, cat: null, pct: 20, toGoals: true },
    buy: { on: false, what: "", cost: "", when: "this" },
    // Turned on, it starts 5 points above today's (the handoff's 20% → 25%).
    save: { on: false, pct: Math.min(50, Math.max(5, nowPct + 5)) },
    extra: { on: false, amount: toField(200000) },
    salary: { on: false, amount: toField(pay), from: fromChoices[1][0] },
  });
  const [lv, setLv] = useState<Levers>(fresh);
  const set = <K extends keyof Levers>(k: K, patch: Partial<Levers[K]>) => {
    setLv((s) => ({ ...s, [k]: { ...s[k], ...patch } }));
    setError(null);
  };

  const load = async () => {
    setLoadFailed(false);
    const db = createClient();
    const [tx, goals, contribs, inv, interest, values, debts, payments] = await Promise.all([
      fetchAllTransactions(db),
      db.from("savings_goals").select("*").eq("user_id", userId),
      db.from("goal_contributions").select("goal_id, amount").eq("user_id", userId),
      db.from("investments").select("*").eq("user_id", userId),
      db.from("investment_interest").select("id, investment_id, amount, date, kept").eq("user_id", userId),
      db.from("investment_values").select("id, investment_id, date, value").eq("user_id", userId),
      db.from("debts").select("*").eq("user_id", userId).order("start_date"),
      db.from("debt_payments").select("*").eq("user_id", userId).order("date"),
    ]);
    const failed = [tx, goals, contribs, inv, interest, values, debts, payments].find((r) => r.error);
    if (failed) {
      reportClientError("what_if_load_failed", { userId, ...errorFields(failed.error) });
      return setLoadFailed(true);
    }
    const allGoals = (goals.data ?? []) as Goal[];
    const given = (contribs.data ?? []) as { goal_id: string; amount: number }[];
    const investments = (inv.data ?? []) as Investment[];
    const loans = (debts.data ?? []) as Debt[];
    const paid = (payments.data ?? []) as DebtPayment[];
    const entries = (tx.data ?? []) as Tx[];
    const goalMoney = allGoals.reduce(
      (s, g) =>
        s +
        Number(g.saved_before ?? 0) +
        given.filter((c) => c.goal_id === g.id).reduce((t, c) => t + Number(c.amount), 0),
      0,
    );
    setData({
      entries,
      // Main goals: a sub-goal's money counts towards its main goal's target.
      goals: allGoals
        .filter((g) => !g.parent_id)
        .map((g) => {
          const ids = new Set([g.id, ...allGoals.filter((s) => s.parent_id === g.id).map((s) => s.id)]);
          const have =
            allGoals.filter((s) => ids.has(s.id)).reduce((t, s) => t + Number(s.saved_before ?? 0), 0) +
            given.filter((c) => ids.has(c.goal_id)).reduce((t, c) => t + Number(c.amount), 0);
          return {
            id: g.id,
            name: g.name,
            remaining: Math.max(0, Number(g.target_amount) - have),
            target: g.target_date,
          };
        }),
      investments,
      debts: loans,
      payments: paid,
      worth: netWorth({
        settings,
        entries,
        investments,
        interest: (interest.data ?? []) as InvestmentInterest[],
        values: (values.data ?? []) as InvestmentValue[],
        cards,
        debts: loans,
        payments: paid,
        goalMoney,
        today,
      }).total,
    });
  };
  useEffect(() => {
    if (open && !data) void load();
    if (!open) {
      setLv(fresh());
      setTab("change");
      setError(null);
    }
  }, [open]);

  const nextStart = addDaysStr(period.endStr, 1);
  const categoryHistory = useMemo(
    () =>
      data &&
      planAheadHistory({
        transactions: data.entries,
        settings,
        categories,
        recurringItems: [],
        today,
        next: cycleFor(parseLocalDate(nextStart), schedule),
      }),
    [data, settings, categories, today, nextStart, schedule],
  );
  const chips = useMemo(
    () =>
      categoryHistory
        ? categories
            .filter((c) => c.is_active !== false && c.type !== "fixed")
            .map((c) => ({ c, avg: usualSpend(c.id, categoryHistory) }))
            .filter((x) => x.avg > 0)
            .sort((a, b) => b.avg - a.avg)
        : [],
    [categoryHistory, categories],
  );
  const cat = lv.cut.cat ?? chips[0]?.c.id ?? null;
  const loans = (data?.debts ?? []).filter((d) => !d.closed_on);
  const salaryNew = paise(lv.salary.amount);
  const buyCost = paise(lv.buy.cost);
  const extraAmt = paise(lv.extra.amount);

  const r = useMemo(
    () =>
      data &&
      whatIf(
        {
          settings,
          entries: data.entries,
          today,
          period,
          safe,
          fixed: 0,
          categoryHistory: categoryHistory ?? undefined,
          commitmentsFor: (next, month) => {
            const planned = forecastNext({
              settings,
              fixed: withCycleLimits(categories, cycleLimits, next.startStr).filter(
                (c) => c.is_active !== false && c.type === "fixed",
              ),
              flex: [],
              fullCycles: [],
              lastIncome: 0,
              recurringItems,
              next,
              today,
              cards: month === 1 ? cards : [],
              transactions: data.entries,
              debts: data.debts,
              payments: data.payments,
            });
            return planned.fixedTotal + planned.subsTotal + planned.debtTotal;
          },
          investmentsFor: (next) =>
            dueBetween(data.investments, next.startStr, next.endStr).reduce((sum, { amount }) => sum + amount, 0),
          debts: data.debts,
          payments: data.payments,
          goals: data.goals,
          netWorthNow: data.worth,
        },
        {
          cut: lv.cut.on && cat ? { categoryId: cat, pct: lv.cut.pct, toGoals: lv.cut.toGoals } : null,
          oneOff: lv.buy.on && buyCost > 0 ? { amount: buyCost, when: lv.buy.when } : null,
          saveFirst: lv.save.on ? { pct: lv.save.pct } : null,
          extraDebt: lv.extra.on && loans.length ? extraAmt : 0,
          salary: lv.salary.on && salaryNew > 0 ? { amount: salaryNew, from: lv.salary.from } : null,
        },
      ),
    [
      data,
      settings,
      today,
      period,
      safe,
      categoryHistory,
      categories,
      cycleLimits,
      recurringItems,
      cards,
      lv,
      cat,
      buyCost,
      extraAmt,
      salaryNew,
      loans.length,
    ],
  );

  const onCount = Object.values(lv).filter((x) => x.on).length;
  const applySave = lv.save.on && (amtMode || lv.save.pct !== nowPct);
  const applySalary = lv.salary.on && salaryNew > 0 && salaryNew !== pay;
  const applyExtra = lv.extra.on && loans.length > 0 && extraAmt > 0;
  const applyCount = [applySave, applySalary, applyExtra].filter(Boolean).length;
  const stays = [lv.cut.on && "cut", lv.buy.on && "purchase"].filter(Boolean) as string[];
  const note = !onCount
    ? "Turn on a change to see what moves."
    : [
        applyCount &&
          `Applies ${list(
            [
              applySave && `save first at ${lv.save.pct}%`,
              applySalary && `a salary of ${inr(salaryNew)}`,
              applyExtra && `${inr(extraAmt)} more to loans`,
            ].filter(Boolean) as string[],
          )}.`,
        stays.length && `The ${list(stays)} ${stays.length > 1 ? "stay" : "stays"} a what-if.`,
        (applySave || applySalary) && "You pick when plan changes start.",
      ]
        .filter(Boolean)
        .join(" ");

  const apply = async () => {
    if (!applyCount) return;
    if (applyExtra) {
      if (!navigator.onLine) return setError(OFFLINE);
      const was = Number(settings.payoff_extra ?? 0);
      setBusy(true);
      const { error: err } = await setExtra(was + extraAmt);
      setBusy(false);
      if (err) {
        reportClientError("what_if_apply_failed", { userId, ...errorFields(err) });
        return setError(SAVE_FAILED);
      }
      await saved(`Payoff plan · ${inr(was + extraAmt)} extra a month`, () => setExtra(was));
    }
    onClose();
    if (applySave || applySalary)
      onPlan({ salary: applySalary ? salaryNew : undefined, savePct: applySave ? lv.save.pct : undefined });
  };

  // Results. Safe to spend shows this cycle when only a purchase this cycle moves it, else the next.
  const planned =
    (lv.cut.on && lv.cut.toGoals) || lv.save.on || applyExtra || lv.salary.on || (lv.buy.on && lv.buy.when === "next");
  const safeCard = r && (planned ? { ...r.safe.next } : { ...r.safe.now, month: thisMonth });
  const roomMonth = r && (r.safe.now.after < 0 ? thisMonth : r.safe.next.month);
  const debtSooner = r?.debtFree?.monthsSooner ?? 0;

  const peek = r && safeCard && (
    <div className="grid grid-cols-2 gap-2.5">
      <Peek label="Safe to spend">
        {inr(safeCard.before)} → {inr(safeCard.after)}
      </Peek>
      <Peek label="Debt-free">
        {r.debtFree ? `${mon(r.debtFree.before, "—")} → ${mon(r.debtFree.after, "—")}` : "No loans"}
      </Peek>
    </div>
  );

  const changes = (
    <div className="flex flex-col gap-3">
      <h3 className="eyebrow m-0 max-[640px]:hidden">Change</h3>
      <ChangeCard
        icon={<Scissors size={18} />}
        title="Cut a category"
        sub={
          lv.cut.on && r?.cut
            ? `${categories.find((c) => c.id === cat)?.name ?? ""} ${lv.cut.pct}% less · ${inr(r.cut.freed)} a month ${lv.cut.toGoals ? "to goals" : "spent elsewhere"}`
            : "Spend less in one category"
        }
        on={lv.cut.on}
        onToggle={() => set("cut", { on: !lv.cut.on })}
      >
        {chips.length ? (
          <>
            <div role="radiogroup" aria-label="Category" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
              {chips.map(({ c, avg }) => (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={cat === c.id}
                  onClick={() => set("cut", { cat: c.id })}
                  className="h-11 flex-none cursor-pointer rounded-full border px-4 text-sm font-semibold whitespace-nowrap"
                  style={
                    cat === c.id
                      ? { borderColor: "var(--lime)", background: "var(--lime-soft)", color: "var(--ink)" }
                      : { borderColor: "var(--line-2)", background: "transparent", color: "var(--ink-2)" }
                  }
                >
                  {c.name} · {inr(avg)}
                </button>
              ))}
            </div>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <label htmlFor="wi-cut" className="text-ink-2">
                Spend less by
              </label>
              <b className="tabular">
                {lv.cut.pct}% · {inr(r?.cut?.freed ?? 0)} a month
              </b>
            </div>
            <Slider
              id="wi-cut"
              min={5}
              max={60}
              step={1}
              value={lv.cut.pct}
              onChange={(v) => set("cut", { pct: v })}
              valueText={`${lv.cut.pct}%`}
            />
            <Segmented
              label="Where the money goes"
              value={lv.cut.toGoals ? "goals" : "else"}
              options={[
                ["goals", "Put it toward goals"],
                ["else", "Spend it elsewhere"],
              ]}
              onChange={(v) => set("cut", { toGoals: v === "goals" })}
            />
          </>
        ) : (
          <span className="text-sm text-muted">No spending in your last 3 cycles to cut yet.</span>
        )}
      </ChangeCard>

      <ChangeCard
        icon={<ShoppingBag size={18} />}
        title="One-off purchase"
        sub={
          lv.buy.on && buyCost > 0
            ? `${lv.buy.what.trim() || "A purchase"} · ${inr(buyCost)} ${lv.buy.when === "this" ? "this cycle" : "next cycle"}`
            : "Something big you’re thinking of buying"
        }
        on={lv.buy.on}
        onToggle={() => set("buy", { on: !lv.buy.on })}
      >
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,160px),1fr))] gap-2.5">
          <label className="flex flex-col gap-1.5 text-sm text-ink-2">
            What
            <input
              value={lv.buy.what}
              maxLength={60}
              placeholder="A new phone"
              onChange={(e) => set("buy", { what: e.target.value })}
              className={FIELD}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm text-ink-2">
            Cost
            <input
              inputMode="decimal"
              autoComplete="off"
              value={showTyped(lv.buy.cost)}
              onChange={(e) => set("buy", { cost: cleanAmount(e.target.value) })}
              className={`${FIELD} tabular`}
            />
          </label>
        </div>
        <Segmented
          label="When"
          value={lv.buy.when}
          options={[
            ["this", "This cycle"],
            ["next", "Next cycle"],
          ]}
          onChange={(v) => set("buy", { when: v })}
        />
      </ChangeCard>

      <ChangeCard
        icon={<PiggyBank size={18} />}
        title="Save first"
        sub={
          lv.save.on
            ? `${lv.save.pct}% instead of ${amtMode ? inr(Number(settings.savings_amount)) : `${nowPct}%`} · ${inr(Math.round((pay * lv.save.pct) / 100))} a month`
            : `Now ${amtMode ? inr(Number(settings.savings_amount)) : `${nowPct}%`} a month`
        }
        on={lv.save.on}
        onToggle={() => set("save", { on: !lv.save.on })}
      >
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <label htmlFor="wi-save" className="text-ink-2">
            Save first
          </label>
          <b className="tabular">
            {lv.save.pct}% · {inr(Math.round((pay * lv.save.pct) / 100))} a month
          </b>
        </div>
        <div>
          <Slider
            id="wi-save"
            min={5}
            max={50}
            step={1}
            value={lv.save.pct}
            mark={Math.min(50, Math.max(5, nowPct))}
            onChange={(v) => set("save", { pct: v })}
            valueText={`${lv.save.pct}%`}
          />
          <div className="relative h-4 text-xs text-muted">
            <span className="absolute left-0">5%</span>
            <span
              className="absolute -translate-x-1/2 whitespace-nowrap"
              style={{ left: `${((Math.min(50, Math.max(5, nowPct)) - 5) / 45) * 100}%` }}
            >
              Now {nowPct}%
            </span>
            <span className="absolute right-0">50%</span>
          </div>
        </div>
      </ChangeCard>

      <ChangeCard
        icon={<Landmark size={18} />}
        title="Extra loan payment"
        sub={
          !loans.length
            ? "No loans added. Add one in Debts."
            : lv.extra.on && extraAmt > 0
              ? `${inr(extraAmt)} a month on top of your payoff plan`
              : "Pay your loans off faster"
        }
        on={lv.extra.on && loans.length > 0}
        disabled={!!data && !loans.length}
        onToggle={() => set("extra", { on: !lv.extra.on })}
      >
        <label className="flex flex-col gap-1.5 text-sm text-ink-2">
          A month
          <input
            inputMode="decimal"
            autoComplete="off"
            value={showTyped(lv.extra.amount)}
            onChange={(e) => set("extra", { amount: cleanAmount(e.target.value) })}
            className={`${FIELD} tabular`}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          {QUICK_EXTRA.map((q) => (
            <button
              key={q}
              type="button"
              aria-pressed={extraAmt === q}
              onClick={() => set("extra", { amount: toField(q) })}
              className="h-9 cursor-pointer rounded-full border border-line-2 bg-transparent px-3.5 text-[13px] font-semibold text-ink-2 aria-pressed:border-lime aria-pressed:bg-lime-soft aria-pressed:text-ink"
            >
              {inr(q)}
            </button>
          ))}
        </div>
      </ChangeCard>

      <ChangeCard
        icon={<TrendingUp size={18} />}
        title="Salary change"
        sub={
          lv.salary.on && salaryNew > 0
            ? `${inr(salaryNew)} from ${monthLabel(`${lv.salary.from}-01`)}`
            : "A raise or a new job"
        }
        on={lv.salary.on}
        onToggle={() => set("salary", { on: !lv.salary.on })}
      >
        <label className="flex flex-col gap-1.5 text-sm text-ink-2">
          <span className="flex justify-between gap-3">
            New salary
            {salaryNew > 0 && salaryNew !== pay && (
              <b className="tabular" style={{ color: salaryNew > pay ? "var(--lime-text)" : "var(--warn)" }}>
                {signed(salaryNew - pay)}
              </b>
            )}
          </span>
          <input
            inputMode="decimal"
            autoComplete="off"
            value={showTyped(lv.salary.amount)}
            onChange={(e) => set("salary", { amount: cleanAmount(e.target.value) })}
            className={`${FIELD} tabular`}
          />
        </label>
        <Segmented
          label="From"
          value={lv.salary.from}
          options={fromChoices}
          onChange={(v) => set("salary", { from: v })}
        />
      </ChangeCard>
    </div>
  );

  const results = r && safeCard && (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3 max-[640px]:hidden">
        <h3 className="eyebrow m-0 inline-flex items-center gap-1.5">
          Before <ArrowRight size={12} aria-label="to" /> after
        </h3>
        <span className="text-xs text-muted">{plural(onCount, "change")} on</span>
      </div>
      <ResultCard
        title={`Safe to spend · ${monthLong(safeCard.month)}`}
        chip={safeCard.after !== safeCard.before ? signed(safeCard.after - safeCard.before) : null}
        good={safeCard.after > safeCard.before}
        danger={r.safe.overRoom}
      >
        <BeforeAfter before={inr(safeCard.before)} after={inr(safeCard.after)} />
        <span className="text-sm text-ink-2">
          {planned
            ? "What’s left each cycle after rent, bills, EMIs and saving first."
            : "What’s left this cycle after what you’ve spent and set aside."}
          {lv.salary.on &&
            r.safe.later.month > r.safe.next.month &&
            ` From ${monthLabel(`${r.safe.later.month}-01`)}: ${inr(r.safe.later.after)}.`}
        </span>
        {r.safe.overRoom && roomMonth && (
          <span role="status" className="text-sm font-semibold text-danger">
            That’s more than {monthLong(roomMonth)} has room for. Try less, or wait a cycle.
          </span>
        )}
      </ResultCard>

      <ResultCard
        title="Goal dates"
        chip={
          r.goalsSooner > 0
            ? `Up to ${plural(r.goalsSooner, "month")} sooner`
            : r.goalsSooner < 0
              ? `Up to ${plural(-r.goalsSooner, "month")} later`
              : null
        }
        good={r.goalsSooner > 0}
      >
        {r.goals.length ? (
          <div className="flex flex-col divide-y divide-line">
            {r.goals.map((g) => {
              const late = g.after && g.target ? g.monthsLate : null;
              const tag =
                late != null
                  ? late < 0
                    ? [`${plural(-late, "month")} early`, "var(--lime-text)"]
                    : late === 0
                      ? ["On time", "var(--lime-text)"]
                      : [`${plural(late, "month")} late`, "var(--warn)"]
                  : g.monthsSooner
                    ? g.monthsSooner > 0
                      ? [`${plural(g.monthsSooner, "month")} sooner`, "var(--lime-text)"]
                      : [`${plural(-g.monthsSooner, "month")} later`, "var(--warn)"]
                    : null;
              return (
                <div key={g.id} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="flex min-w-0 flex-col">
                    <span className="font-semibold">{g.name}</span>
                    <span className="tabular text-[13px] text-muted">
                      {inr(g.remaining)} to go{g.target ? ` · by ${mon(g.target, "")}` : ""}
                    </span>
                  </div>
                  <div className="flex flex-none flex-col items-end text-right">
                    <span className="tabular text-sm">
                      <span className="text-muted">{mon(g.before, "20+ years")} → </span>
                      <b>{mon(g.after, "20+ years")}</b>
                    </span>
                    {tag && (
                      <span className="text-[13px] font-semibold" style={{ color: tag[1] }}>
                        {tag[0]}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <span className="text-sm text-muted">No goals yet. Add one to see when you’ll reach it.</span>
        )}
      </ResultCard>

      {r.debtFree && (
        <ResultCard
          title="Debt-free"
          chip={debtSooner > 0 ? `${plural(debtSooner, "month")} sooner` : null}
          good={debtSooner > 0}
        >
          <BeforeAfter
            before={mon(r.debtFree.before, "Not paid off")}
            after={mon(r.debtFree.after, "Not paid off")}
            lime={debtSooner > 0}
          />
          <span className="text-sm text-ink-2">
            {r.debtFree.interestSaved > 0 ? `${inr(r.debtFree.interestSaved)} less interest.` : "Same interest."}
          </span>
        </ResultCard>
      )}

      <ResultCard
        title="Net worth in 12 months"
        chip={
          r.netWorth12.before != null && r.netWorth12.after !== r.netWorth12.before
            ? signed(r.netWorth12.after! - r.netWorth12.before)
            : null
        }
        good={(r.netWorth12.after ?? 0) > (r.netWorth12.before ?? 0)}
      >
        {r.netWorth12.before == null ? (
          <span className="text-sm text-muted">Add your bank balance on the Dashboard to see this.</span>
        ) : (
          <>
            <BeforeAfter before={inr(r.netWorth12.before)} after={inr(r.netWorth12.after!)} />
            <span className="text-sm text-ink-2">{inr(data!.worth!)} today.</span>
          </>
        )}
      </ResultCard>
      <p className="m-0 text-xs text-pretty text-muted">{FOOTNOTE}</p>
    </div>
  );

  return (
    <Dialog
      open={open}
      onClose={onClose}
      eyebrow="Budget plan"
      title="What if..."
      lede="Try a change and see what moves. Nothing is saved until you apply it."
      size="xl"
      headerAction={
        <button
          type="button"
          onClick={() => {
            setLv(fresh());
            setError(null);
          }}
          className="h-[38px] flex-none cursor-pointer rounded-full border-0 bg-transparent px-3 text-[13px] font-semibold text-ink-2 hover:text-ink"
        >
          Reset
        </button>
      }
      hint={note}
      cancelLabel="Close"
      submitLabel={applyCount ? `Apply ${plural(applyCount, "change")}` : "Apply"}
      disabled={!applyCount}
      busy={busy}
      error={error}
      onSubmit={apply}
    >
      {!r ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          {loadFailed ? (
            <>
              <span role="alert" className="text-sm font-semibold text-danger">
                Couldn’t load your numbers. Check your connection and try again.
              </span>
              <button
                type="button"
                onClick={() => void load()}
                className="h-10 cursor-pointer rounded-full border border-line-2 bg-transparent px-4 text-sm font-semibold text-ink"
              >
                Try again
              </button>
            </>
          ) : (
            <span role="status" className="text-sm text-muted">
              Working out your numbers…
            </span>
          )}
        </div>
      ) : (
        <>
          <div className="sticky top-0 z-[1] hidden flex-col gap-3 border-b border-line bg-tile px-[18px] py-3.5 max-[640px]:flex">
            <div role="tablist" aria-label="What if" className="flex gap-0.5 rounded-full border border-line p-[3px]">
              {(
                [
                  ["change", "Change"],
                  ["result", "Result"],
                ] as const
              ).map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  id={`wi-tab-${k}`}
                  aria-selected={tab === k}
                  aria-controls={`wi-${k}`}
                  onClick={() => setTab(k)}
                  className="flex h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full border-0 text-sm font-semibold"
                  style={{
                    background: tab === k ? "var(--ink)" : "transparent",
                    color: tab === k ? "var(--bg)" : "var(--ink-2)",
                  }}
                >
                  {l}
                  {k === "change" && onCount > 0 && (
                    <span
                      aria-label={`${plural(onCount, "change")} on`}
                      className="flex h-5 min-w-5 items-center justify-center rounded-full bg-lime px-1.5 text-xs font-bold text-lime-ink"
                    >
                      {onCount}
                    </span>
                  )}
                </button>
              ))}
            </div>
            {peek}
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-2 max-[640px]:block min-[641px]:grid-rows-[minmax(0,1fr)]">
            <div
              id="wi-change"
              role="tabpanel"
              aria-labelledby="wi-tab-change"
              className={`overflow-y-auto px-6 py-5 max-[640px]:px-[18px] ${tab === "change" ? "" : "max-[640px]:hidden"}`}
            >
              {changes}
            </div>
            <div
              id="wi-result"
              role="tabpanel"
              aria-labelledby="wi-tab-result"
              className={`overflow-y-auto border-l border-line bg-tile-2 px-6 py-5 max-[640px]:border-l-0 max-[640px]:bg-tile max-[640px]:px-[18px] ${tab === "result" ? "" : "max-[640px]:hidden"}`}
            >
              {results}
            </div>
          </div>
        </>
      )}
    </Dialog>
  );
}

function Peek({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl border border-line px-3 py-2">
      <span className="eyebrow text-[11px]">{label}</span>
      <span className="tabular truncate text-sm font-semibold">{children}</span>
    </div>
  );
}

function ChangeCard({
  icon,
  title,
  sub,
  on,
  onToggle,
  disabled = false,
  children,
}: {
  icon: ReactNode;
  title: string;
  sub: string;
  on: boolean;
  onToggle: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex flex-col rounded-2xl border bg-tile px-4 py-3.5 transition-[border-color] duration-200"
      style={{ borderColor: on ? "var(--lime)" : "var(--line)" }}
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="flex h-10 w-10 flex-none items-center justify-center rounded-xl"
          style={
            on
              ? { background: "var(--lime-soft)", color: "var(--lime-text)" }
              : { background: "var(--tile-2)", color: "var(--ink-2)" }
          }
        >
          {icon}
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="font-semibold">{title}</span>
          <span className="tabular text-[13px] text-pretty text-muted">{sub}</span>
        </div>
        <Switch on={on} onToggle={onToggle} label={title} disabled={disabled} />
      </div>
      <div
        className="grid transition-[grid-template-rows] duration-300 ease-soft motion-reduce:transition-none"
        style={{ gridTemplateRows: on ? "1fr" : "0fr" }}
      >
        <div className="overflow-hidden" inert={!on}>
          <div className="flex flex-col gap-3 pt-3.5">{children}</div>
        </div>
      </div>
    </section>
  );
}

function ResultCard({
  title,
  chip,
  good,
  danger = false,
  children,
}: {
  title: string;
  chip: string | null;
  good: boolean;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-2 rounded-2xl border bg-tile px-4 py-3.5"
      style={{ borderColor: danger ? "var(--danger)" : "var(--line)" }}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold text-ink-2">{title}</span>
        {chip && (
          <span
            className="tabular rounded-full px-2.5 py-1 text-xs font-semibold"
            style={
              good
                ? { background: "var(--lime-soft)", color: "var(--lime-text)" }
                : { background: "var(--warn-soft)", color: "var(--warn)" }
            }
          >
            {chip}
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

function BeforeAfter({ before, after, lime = false }: { before: string; after: string; lime?: boolean }) {
  return (
    <span className="tabular flex flex-wrap items-baseline gap-x-3">
      <span className="text-[17px] text-muted">{before}</span>
      <ArrowRight size={16} aria-label="to" className="self-center text-muted" />
      <span className="font-serif text-[34px] leading-none" style={{ color: lime ? "var(--lime-text)" : "var(--ink)" }}>
        {after}
      </span>
    </span>
  );
}
