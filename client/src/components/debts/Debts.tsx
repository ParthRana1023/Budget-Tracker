"use client";

// Debts (design handoff v12): what's left on every loan, then one card per loan. The loan detail,
// sheets and payoff planner build on this (plans/v12-ui-plan.md UI-2).

import { payoff, payoffPlan } from "@/lib/debts.mjs";
import { monthLabel } from "@/lib/cycle.mjs";
import { inr } from "@/lib/money.mjs";
import type { Debt, DebtPayment } from "../dashboard/types";

export default function Debts({
  debts,
  payments,
  today,
  payoffExtra,
  payoffMethod,
}: {
  debts: Debt[];
  payments: DebtPayment[];
  today: string;
  payoffExtra: number;
  payoffMethod: "avalanche" | "snowball";
}) {
  const open = debts.filter((d) => !d.closed_on);
  const rows = open.map((d) => ({ d, p: payoff(d, payments, today) }));
  const left = rows.reduce((s, r) => s + r.p.left, 0);
  const borrowed = open.reduce((s, d) => s + Number(d.principal), 0);
  const plan = payoffPlan(debts, payments, today, payoffExtra, payoffMethod);

  return (
    <section className="flex flex-col gap-3.5">
      <h1 className="m-0 mt-0.5 font-serif text-[40px] leading-none font-normal">Debts</h1>
      {!open.length ? (
        <div className="flex flex-col items-start gap-2 rounded-[18px] border border-line bg-tile p-6">
          <h2 className="m-0 font-serif text-[32px] leading-none font-normal">No loans added</h2>
          <p className="m-0 text-ink-2">
            Add a home, car or personal loan to see what’s left and plan to pay it off sooner.
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-1 rounded-[18px] border border-line bg-tile p-6">
            <span className="eyebrow">Still to pay</span>
            <span className="tabular font-serif text-[52px] leading-none">{inr(left)}</span>
            <span className="tabular text-sm text-ink-2">
              of {inr(borrowed)} borrowed · {borrowed ? Math.round((1 - left / borrowed) * 100) : 0}% paid
              {plan.debtFreeDate ? ` · debt-free ${monthLabel(plan.debtFreeDate)}` : ""}
            </span>
          </div>
          {rows.map(({ d, p }) => (
            <div key={d.id} className="flex flex-col gap-1 rounded-[18px] border border-line bg-tile p-4">
              <div className="flex justify-between gap-3">
                <span className="font-semibold">{d.name}</span>
                <span className="tabular font-semibold">{inr(p.left)}</span>
              </div>
              <span className="tabular text-[13px] text-muted">
                {p.paidPct}% paid · EMI {inr(p.emi)}
                {p.endDate ? ` / Ends ${monthLabel(p.endDate)}` : ""}
              </span>
              {p.late && p.nextDue && (
                <span className="text-[13px] font-semibold text-warn">
                  {monthLabel(p.nextDue).split(" ")[0]} EMI not logged yet
                </span>
              )}
            </div>
          ))}
        </>
      )}
    </section>
  );
}
