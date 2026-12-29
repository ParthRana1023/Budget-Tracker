import { inr as formatAmount } from "@/lib/money.mjs";
import { type cycleHistory, overviewTotals } from "@/lib/reports.mjs";
import { REPORT_CARD as CARD, ReportHead as Head } from "./ReportCard";
import CountUp from "./ui/CountUp";

export default function FinancialSummary({
  cycles,
  includeTrips,
  periodLabel,
  target,
  netInvested,
  outstandingDebt,
  inr = formatAmount,
}: {
  cycles: ReturnType<typeof cycleHistory>;
  includeTrips: boolean;
  periodLabel: string;
  target: number;
  netInvested: number;
  outstandingDebt: number;
  inr?: (amount: number) => string;
}) {
  const totals = overviewTotals(cycles, includeTrips);
  const completed = cycles.slice(0, -1);
  const savedRate = totals.income > 0 ? (totals.saved / totals.income) * 100 : null;
  const asShareOfIncome = (amount: number) =>
    totals.income > 0 ? `${Math.round((amount / totals.income) * 100)}%` : "—";
  const sections = [
    {
      label: "Income",
      value: inr(totals.income),
      color: "var(--income)",
      details: [
        ["Salary", inr(totals.salary)],
        ["Other income", inr(totals.otherIncome)],
        ...(completed.length
          ? [["Average per completed month", inr((totals.income - cycles.at(-1)!.income) / completed.length)]]
          : []),
      ],
    },
    {
      label: "Spent",
      value: inr(totals.spent),
      color: "var(--spent)",
      details: [
        ["Fixed bills", inr(totals.fixed)],
        ["Flexible spending", inr(totals.flexible)],
        ...(includeTrips ? [["Trip spending", inr(totals.tripSpending)]] : []),
        ["Spending as a share of income", asShareOfIncome(totals.spent)],
        ["Fixed bills as a share of income", asShareOfIncome(totals.fixed)],
      ],
    },
    {
      label: "Saved",
      value: inr(totals.saved),
      color: "var(--lime-text)",
      details: [
        ["Set aside in completed cycles", inr(totals.setAside)],
        ["Rollover moved to savings", inr(totals.savedRollover)],
        ["Other additions to savings", inr(totals.otherSaved)],
        [`Savings rate · ${target}% target`, savedRate === null ? "—" : `${Math.round(savedRate)}%`],
      ],
    },
    {
      label: "Net invested",
      value: inr(netInvested),
      color: "var(--investment-chart)",
      note: "Contributions less principal returned",
      details: [
        ["Card payments", inr(totals.cardPayments)],
        ["Debt outstanding today", inr(outstandingDebt)],
      ],
    },
  ];

  return (
    <section className={`${CARD} @container flex-[3_1_480px]`}>
      <Head title="Income, spending and savings" sub={periodLabel} />
      <div className="grid flex-1 gap-3 @min-[470px]:grid-cols-2">
        {sections.map(({ label, value, color, note, details }) => (
          <div key={label} className="flex min-w-0 flex-col gap-3 rounded-xl border border-line bg-tile-2 p-3.5">
            <div className="flex flex-col gap-1">
              <h3 className="eyebrow m-0">{label}</h3>
              <span
                className="tabular font-serif text-[clamp(24px,8cqw,34px)] leading-none wrap-anywhere"
                style={{ color }}
              >
                <CountUp text={value} />
              </span>
              {note && <span className="text-xs text-muted">{note}</span>}
            </div>
            <dl className="m-0 mt-auto grid gap-2.5 border-t border-line-2 pt-3 text-sm">
              {details.map(([name, amount]) => (
                <div key={name} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <dt className="text-ink-2">{name}</dt>
                  <dd className="tabular m-0 font-semibold">{amount}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </section>
  );
}
