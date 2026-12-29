"use client";

import { useState } from "react";
import { payoff } from "@/lib/debts.mjs";
import { chartItem, putAt, valueAt } from "@/lib/invChart.mjs";
import { siteExampleBudget } from "@/lib/siteExampleBudget";
import { openTrips, tripStats } from "@/lib/trips.mjs";
import { TypeSplit, ValueChart } from "../dashboard/InvestmentCharts";
import { SpendingOverTime } from "../dashboard/TripCharts";
import { PayoffPlanner } from "../debts/Debts";
import LandingShowcase from "./LandingShowcase";
import { InterestExample } from "./LandingExamples";
import { useExampleMoney } from "./ExampleMoney";

const { today, settings, investments, interest, values, debts, payments, trips, transactions } = siteExampleBudget;
const trip = openTrips(trips, today).first!;
const spending = tripStats(trip, transactions, { today });
const investmentChart = investments.filter((item) => !item.closed_on).map((item) => chartItem(item, interest, values));
const loanBalance = debts.reduce((total, loan) => total + payoff(loan, payments, today).left, 0);

function InvestmentPreview() {
  const [type, setType] = useState<string | null>(null);
  const { inr } = useExampleMoney();
  const cur = today.slice(0, 7);
  const value = investmentChart.reduce((total, item) => total + valueAt(item, cur), 0);
  const putIn = investmentChart.reduce((total, item) => total + putAt(item, cur), 0);
  return (
    <div className="grid min-w-0 gap-3.5">
      <dl className="m-0 grid grid-cols-1 gap-3 rounded-[18px] border border-line bg-tile p-5 sm:grid-cols-3">
        {[
          ["Portfolio value", inr(value)],
          ["Contributed", inr(putIn)],
          ["Growth", `+${inr(value - putIn)}`],
        ].map(([label, amount]) => (
          <div key={label}>
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="m-0 tabular font-serif text-[clamp(24px,4vw,34px)] leading-none">{amount}</dd>
          </div>
        ))}
      </dl>
      <ValueChart items={investmentChart} cur={cur} type={type} setType={setType} />
      <TypeSplit items={investmentChart} cur={cur} type={type} setType={setType} />
      <details className="rounded-[18px] border border-line bg-tile p-5">
        <summary className="cursor-pointer font-semibold">Try allocating interest</summary>
        <div className="pt-4">
          <InterestExample />
        </div>
      </details>
    </div>
  );
}

export default function LandingProductPreviews({ signedIn }: { signedIn: boolean }) {
  return (
    <>
      <LandingShowcase
        id="trips"
        label="Trips"
        title={trip.name}
        description="Set a trip budget as a guide. Record bookings and expenses as they happen, and see how much of the budget you’ve used."
        appHref={signedIn ? "/trips" : undefined}
      >
        <SpendingOverTime st={spending} today={today} budgetLabel="Trip budget" />
      </LandingShowcase>
      <LandingShowcase
        id="investments"
        label="Investments"
        title="See what you put in and what grew."
        description="Compare a fixed deposit, recurring deposit, index fund SIP and gold ETF. See how much came from contributions and how much came from growth."
        appHref={signedIn ? "/investments" : undefined}
      >
        <InvestmentPreview />
      </LandingShowcase>
      <LandingShowcase
        id="debts"
        label="Debts"
        title="See when you could be debt-free."
        description="Try a higher monthly payment, then compare paying the highest rate or the smallest balance first."
        appHref={signedIn ? "/debts" : undefined}
      >
        <div className="flex min-w-0 flex-col gap-3.5">
          <PayoffPlanner
            debts={debts}
            payments={payments}
            today={today}
            left={loanBalance}
            savedExtra={settings.payoff_extra ?? 0}
            savedMethod={settings.payoff_method ?? "avalanche"}
          />
        </div>
      </LandingShowcase>
    </>
  );
}
