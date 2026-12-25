"use client";

import { siteExampleBudget } from "@/lib/siteExampleBudget";
import SafeToSpend from "./dashboard/SafeToSpend";

const { period, today, transactions, model, breakdown, outstandingDebt, invested } = siteExampleBudget;

export default function SafeToSpendExample({ compact = false }: { compact?: boolean }) {
  return (
    <SafeToSpend
      example
      compact={compact}
      model={model}
      breakdown={breakdown}
      outstandingDebt={outstandingDebt}
      invested={invested}
      transactions={transactions}
      today={today}
      cycleStart={period.startStr}
      cycleDays={period.totalDays}
      daysLeft={period.daysRemaining}
    />
  );
}
