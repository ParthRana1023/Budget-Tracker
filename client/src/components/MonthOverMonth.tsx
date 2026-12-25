import { useExampleMoney } from "@/components/site/ExampleMoney";
import type { monthOverMonth } from "@/lib/reports.mjs";
import { REPORT_CARD as CARD, ReportHead as Head, ReportKey as Key } from "./ReportCard";

type MonthRows = ReturnType<typeof monthOverMonth>;
const PLOT = "relative flex h-[220px] w-full justify-center px-2 py-0";

const MONTH_SERIES = [
  ["savings", "Savings", "var(--savings)"],
  ["invested", "Invested", "var(--investment-chart)"],
  ["bills", "Bills", "var(--bills)"],
  ["debt", "Debt", "var(--debt)"],
  ["spent", "Spent", "var(--spent)"],
  ["income", "Income", "var(--income)"],
] as const;
const MONTH_STACK = [
  ...MONTH_SERIES.filter(([key]) => key !== "debt" && key !== "spent" && key !== "income"),
  ["unpaidSpent", "Unpaid spend", "var(--debt)"],
  ["otherSpent", "Other spent", "var(--spent)"],
] as const;
const MONTH_AMOUNT_ROW = "flex min-h-8 items-center border-b border-line px-2 py-1 text-xs last:border-b-0";

export default function MonthOverMonth({
  monthRows,
  currentLabel,
  currentDay,
  currentSafeToSpend,
  onMonth,
  labelZero = true,
}: {
  monthRows: MonthRows;
  currentLabel: string;
  currentDay: number;
  currentSafeToSpend?: number;
  onMonth?: (cycle: MonthRows[number]["cycle"]) => void;
  labelZero?: boolean;
}) {
  const { inr, toMinor } = useExampleMoney();
  const peak =
    Math.max(
      toMinor(1),
      ...monthRows.map((row) =>
        Math.max(
          row.income,
          MONTH_STACK.reduce((sum, [key]) => sum + row[key], 0),
        ),
      ),
    ) * 1.08;
  const tickTarget = Math.max(1, peak / (4 * toMinor(1)));
  const magnitude = 10 ** Math.floor(Math.log10(tickTarget));
  const step = [1, 2, 2.5, 5, 10].find((value) => value * magnitude >= tickTarget) ?? 10;
  const tickStep = toMinor(Math.ceil(step * magnitude));
  const top = tickStep * 4;
  const ticks = Array.from({ length: 5 }, (_, i) => i * tickStep);
  const labeledTicks = labelZero ? ticks : ticks.slice(1);
  const monthHeight = (value: number) => `${(value / top) * 100}%`;

  return (
    <section className={CARD}>
      <Head
        title="Month over month"
        sub="Unpaid spend is included in Spent. Debt includes balances from earlier periods."
      >
        <div className="flex flex-wrap gap-3">
          {MONTH_STACK.map(([key, label, color]) => (
            <Key key={key} color={color} label={label} />
          ))}
          <Key color="var(--income)" label="Income" dashed />
        </div>
      </Head>
      <div className="grid grid-cols-[auto_minmax(0,1fr)]">
        <div aria-hidden className="pt-7">
          <div className="relative h-[220px] px-2 text-right text-xs text-muted">
            {labeledTicks.map((value) => (
              <span key={value} className="tabular block whitespace-nowrap" style={{ visibility: "hidden" }}>
                {inr(value)}
              </span>
            ))}
            {labeledTicks.map((value) => (
              <span
                key={value}
                data-month-axis-tick
                className="tabular absolute right-2 translate-y-1/2 whitespace-nowrap"
                style={{ bottom: monthHeight(value) }}
              >
                {inr(value)}
              </span>
            ))}
          </div>
          <div className="h-[38px]" />
          <div data-month-row-labels className="border-t border-line-2">
            {MONTH_SERIES.map(([key, label]) => (
              <div key={key} className={`${MONTH_AMOUNT_ROW} justify-end text-muted`}>
                {label}
              </div>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto pt-7">
          <div className="relative flex w-max min-w-full">
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[220px]">
              {ticks.map((value) => (
                <span
                  key={value}
                  data-month-gridline
                  className="absolute inset-x-0 border-t border-line-2 opacity-40 last:translate-y-px"
                  style={{ bottom: monthHeight(value) }}
                />
              ))}
            </div>
            {monthRows.map((row) => {
              const c = row.cycle;
              const stack = (
                <span
                  className="relative flex h-full w-full max-w-36 flex-col justify-end"
                  aria-hidden
                  data-month-stack
                >
                  {row.income > 0 && (
                    <span
                      data-income-reference
                      data-grow="drop"
                      className="absolute -inset-x-2 z-[1] border-t-2 border-dashed border-income"
                      style={{ bottom: monthHeight(row.income) }}
                    />
                  )}
                  {MONTH_STACK.map(([key, , color]) => (
                    <span key={key} data-grow="stack" style={{ height: monthHeight(row[key]), background: color }} />
                  ))}
                </span>
              );
              return (
                <div key={c.key} data-month-column className="min-w-36 flex-1 border-l border-line-2">
                  {onMonth ? (
                    <button
                      type="button"
                      onClick={() => onMonth(c)}
                      aria-label={`See entries for ${c.labelLong} ${c.year}`}
                      className={`${PLOT} cursor-pointer border-0 bg-transparent hover:opacity-80`}
                    >
                      {stack}
                    </button>
                  ) : (
                    <div className={PLOT}>{stack}</div>
                  )}
                  <div className="flex h-[38px] items-center justify-center font-serif text-[15px] text-muted italic">
                    {c.label} {c.year}
                  </div>
                  <dl aria-label={`${c.labelLong} ${c.year} amounts`} className="m-0 border-t border-line-2">
                    {MONTH_SERIES.map(([key, label]) => (
                      <div key={key} className={`${MONTH_AMOUNT_ROW} justify-center`}>
                        <dt className="sr-only">{label}</dt>
                        <dd className="tabular m-0 whitespace-nowrap text-ink">{inr(row[key])}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <span className="text-[13px] text-muted">
        {onMonth && "Select a month to see where it went. "}
        {currentLabel} is partial (day {currentDay}).
        {currentSafeToSpend !== undefined && (
          <>
            {" Savings, bills and spending for this cycle include amounts set aside in Safe to Spend above. "}
            <span className="tabular font-semibold text-ink">{inr(currentSafeToSpend)} safe to spend this cycle.</span>
          </>
        )}
      </span>
    </section>
  );
}
