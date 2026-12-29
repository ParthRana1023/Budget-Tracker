"use client";

import { useState } from "react";
import { buildCycleModel } from "@/lib/cycleModel.mjs";
import { bankMoves, dueBetween, KEEP } from "@/lib/investments.mjs";
import { addDaysStr, shortDate } from "@/lib/cycle.mjs";
import { methodLabel } from "@/lib/paymentMethods.mjs";
import { useExampleMoney } from "./ExampleMoney";
import { init } from "@/lib/moneySplit.mjs";
import { cycleFor, parseLocalDate } from "@/lib/periods.mjs";
import { planFor } from "@/lib/plan.mjs";
import { cycleHistory, forecastNext, monthOverMonth } from "@/lib/reports.mjs";
import { siteExampleBudget } from "@/lib/siteExampleBudget";
import { InterestAllocation } from "../dashboard/Investments";
import ExpenseDialog from "../dashboard/popups/ExpenseDialog";
import type { PopupContext } from "../dashboard/popups/context";
import { PILL_LIME, type Tx } from "../dashboard/types";
import UntilPayday from "../dashboard/UntilPayday";
import MonthOverMonth from "../MonthOverMonth";
import FinancialSummary from "../FinancialSummary";
import PlanBreakdown from "../PlanBreakdown";
import { REPORT_CARD, ReportHead } from "../ReportCard";
import Reveal from "../ui/Reveal";

const {
  period,
  settings,
  today,
  categories,
  recurringItems,
  transactions,
  model,
  breakdown,
  outstandingDebt,
  invested,
  schedule,
  cards,
  debts,
  payments,
  modelInput,
  investments,
  interest,
  goals,
  drafts,
} = siteExampleBudget;
const cycles = cycleHistory({ transactions, categories, schedule, settings, today, includeTrips: true });
const months = monthOverMonth(cycles, {
  transactions,
  categories,
  investments,
  cards,
  debts,
  payments,
  today,
}).map((row) => {
  if (row.cycle.key !== period.startStr) return row;

  const spent = breakdown.spent;
  const unpaidSpent = Math.min(spent, row.unpaidSpent);
  return {
    ...row,
    invested,
    bills: breakdown.bills,
    debt: outstandingDebt,
    spent,
    unpaidSpent,
    otherSpent: spent - unpaidSpent,
    income: model.income,
  };
});

const next = cycleFor(parseLocalDate(addDaysStr(period.endStr, 1)), schedule);
const nextMonth = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" }).format(new Date(next.startStr));
const plannedInvestment = dueBetween(investments, next.startStr, next.endStr).reduce(
  (total, item) => total + item.amount,
  0,
);
const forecast = forecastNext({
  settings,
  fixed: model.fixed,
  flex: categories.filter((category) => category.type === "flexible"),
  recurringItems,
  fullCycles: cycles.filter((cycle) => !cycle.partial),
  lastIncome: model.income,
  next,
  today,
  cards,
  transactions,
  debts,
  payments,
});

export function PlanExample() {
  const { inr } = useExampleMoney();
  const rows = [
    { label: "Take-home pay", sub: "From your setup", amount: forecast.income, color: "var(--income)" },
    { label: "Savings", sub: "Set aside first", amount: -forecast.savings, color: "var(--savings)" },
    {
      label: "Investments",
      sub: "Paid from your savings",
      amount: plannedInvestment,
      color: "var(--investment-chart)",
      part: true,
    },
    { label: "Fixed bills", sub: "Rent, insurance and utilities", amount: -forecast.fixedTotal, color: "var(--bills)" },
    {
      label: "Subscriptions & other recurring",
      sub: "From your recurring list",
      amount: -forecast.subsTotal,
      color: "var(--bills)",
    },
    {
      label: "Debt",
      sub: "Unpaid credit cards and scheduled loan payments",
      amount: -forecast.debtTotal,
      color: "var(--debt)",
    },
    {
      label: "Left for flexible spending",
      sub: "Groceries, dining, fuel and the rest",
      amount: forecast.left,
      color: "var(--available)",
    },
  ];
  return (
    <Reveal landing className={REPORT_CARD}>
      <ReportHead title={`${nextMonth} forecast`} sub="Example · Plan ahead" />
      <div className="flex flex-col gap-1">
        <span className="eyebrow">Projected safe to spend</span>
        <span className="tabular font-serif text-[clamp(48px,8vw,72px)] leading-[.9]">{inr(forecast.left)}</span>
        <span className="font-serif text-lg text-ink-2">
          About <em className="text-ink">{inr(Math.max(0, forecast.left) / next.totalDays)} a day</em> across{" "}
          {next.totalDays} days.
        </span>
      </div>
      <PlanBreakdown rows={rows} income={forecast.income} animateWaterfall />
    </Reveal>
  );
}

const latestInterest = interest.reduce((latest, entry) => (entry.date > latest.date ? entry : latest));
const interestInvestment = investments.find((item) => item.id === latestInterest.investment_id)!;
const interestGoals = goals.filter((goal) => goal.parent_id).map(({ id, name }) => ({ id, name }));

export function InterestExample() {
  const { inr } = useExampleMoney();
  const [split, setSplit] = useState(() => init(KEEP));
  const total = latestInterest.amount;
  return (
    <div className="mt-auto flex min-w-0 flex-col gap-4 rounded-[14px] border border-line bg-bg p-4">
      <ReportHead title="Record interest" sub={`Example · ${interestInvestment.name}`}>
        <span className="tabular font-serif text-2xl">{inr(total)}</span>
      </ReportHead>
      <InterestAllocation
        total={total}
        investment={interestInvestment.name}
        goals={interestGoals}
        value={split}
        onChange={setSplit}
      />
    </div>
  );
}

const expenseContext: PopupContext = {
  userId: "landing-example",
  today,
  period,
  schedule,
  earliest: cycles[cycles.length - 2].period.startStr,
  model,
  categories,
  transactions,
  recurringItems,
  cards,
  goals,
  cash: { now: settings.cash_amount ?? 0, low: 0 },
  previewSafe: (entries) =>
    buildCycleModel({
      ...modelInput,
      transactions: [
        ...transactions,
        ...entries.map((entry, index): Tx => ({
          id: `example-expense-${index}`,
          type: "expense",
          date: today,
          amount: 0,
          category_id: null,
          external_id: null,
          note: null,
          ...entry,
        })),
      ],
    }).safe,
  refreshCards: async () => {},
  saved: async () => {},
};

const sampleExpense = transactions.find(
  (entry) => entry.note === "Weekend groceries" && entry.date >= period.startStr,
)!;

export function ExpenseExample() {
  const { inr } = useExampleMoney();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<Tx[]>([]);
  const [all, setAll] = useState(false);
  const recent = [
    ...transactions.filter(
      (entry) => entry.date >= period.startStr && (entry.type === "expense" || entry.type === "income"),
    ),
    ...saved,
  ]
    .reverse()
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <div className={REPORT_CARD}>
      <ReportHead title="Ledger" sub={`Example · ${months.at(-1)!.cycle.labelLong} cycle`}>
        <button type="button" aria-haspopup="dialog" className={PILL_LIME} onClick={() => setOpen(true)}>
          Try Log expense
        </button>
      </ReportHead>
      <ul className="m-0 list-none divide-y divide-line p-0">
        {recent.slice(0, all ? recent.length : 5).map((entry) => {
          const income = entry.type === "income";
          const category = income ? "Income" : model.byId.get(entry.category_id ?? "")?.name;
          return (
            <li key={entry.id} className="flex items-start justify-between gap-3 py-3">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="font-semibold break-words">{entry.payee || entry.note || category}</span>
                <span className="text-xs text-muted">
                  {shortDate(entry.date)} · {category}
                  {entry.payment_method ? ` · ${methodLabel(entry.payment_method)}` : ""}
                </span>
              </span>
              <span className={`shrink-0 tabular text-sm font-semibold ${income ? "text-income" : "text-ink"}`}>
                {income ? "+" : "−"}
                {inr(entry.amount)}
              </span>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        className="self-start text-sm font-semibold text-lime-text"
        onClick={() => setAll(!all)}
        aria-expanded={all}
      >
        {all ? "Show recent entries" : "See this cycle’s entries"}
      </button>
      {saved.length > 0 && (
        <span role="status" className="text-sm text-lime-text">
          Example expense complete.
        </span>
      )}
      {open && (
        <ExpenseDialog
          ctx={expenseContext}
          prefill={{
            amount: sampleExpense.amount,
            categoryId: sampleExpense.category_id ?? undefined,
            method: "upi",
            payee: sampleExpense.payee ?? undefined,
            note: sampleExpense.note ?? undefined,
          }}
          onClose={() => setOpen(false)}
          onExampleSave={(entry) =>
            setSaved((entries) => [...entries, { ...entry, id: `new-example-${entries.length}` }])
          }
        />
      )}
    </div>
  );
}

const draftType: Record<string, string> = { debit: "Debit", credit: "Credit", card: "Card purchase" };

export function BankDraftExamples() {
  const { inr } = useExampleMoney();
  return (
    <ul
      aria-label="Example bank drafts"
      className="m-0 mt-4 grid list-none gap-2 border-t border-line p-0 pt-4 sm:grid-cols-3"
    >
      {drafts.map((item) => (
        <li
          key={item.kind}
          className="flex min-w-0 items-center justify-between gap-3 rounded-xl bg-tile-2 px-3 py-2.5"
        >
          <span className="flex min-w-0 flex-col">
            <span className="text-xs text-muted">{draftType[item.kind]}</span>
            <span className="text-sm font-semibold break-words">{item.payee}</span>
          </span>
          <span className="tabular shrink-0 text-sm font-semibold">{inr(item.amount)}</span>
        </li>
      ))}
    </ul>
  );
}

export function UntilPaydayExample() {
  return (
    <UntilPayday
      example
      model={model}
      period={period}
      today={today}
      transactions={transactions}
      categories={categories}
      recurringItems={recurringItems}
      settings={settings}
    />
  );
}

export function ReportExample() {
  return (
    <Reveal landing>
      <MonthOverMonth
        monthRows={months}
        currentLabel={months.at(-1)!.cycle.labelLong}
        currentDay={period.daysElapsed}
        currentSafeToSpend={model.safe}
        labelZero={false}
      />
    </Reveal>
  );
}

export function FinancialSummaryExample() {
  const { inr } = useExampleMoney();
  const plan = planFor(settings, period.startStr);
  const target =
    plan.savings_amount != null
      ? plan.take_home_pay
        ? Math.round((plan.savings_amount / plan.take_home_pay) * 100)
        : 0
      : Number(plan.savings_pct ?? 0);
  return (
    <Reveal landing>
      <FinancialSummary
        cycles={cycles}
        includeTrips
        periodLabel={`Example · ${cycles.length - 1} completed cycles and ${cycles.at(-1)!.labelLong} so far`}
        target={target}
        netInvested={0 - bankMoves(investments, cycles[0].period.startStr, today)}
        outstandingDebt={outstandingDebt}
        inr={inr}
      />
    </Reveal>
  );
}
