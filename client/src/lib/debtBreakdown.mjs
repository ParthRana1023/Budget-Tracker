import { dueDate } from "./debts.mjs";
import { recurringStatus } from "./recurringStatus.mjs";
import { categoryParts } from "./split.mjs";

/** Split existing budget amounts into bills, debt and other spending for the dashboard. */
export function debtBreakdown({ model, debts, recurringItems, period, today }) {
  const loanItems = new Set(debts.map((debt) => debt.recurring_item_id).filter(Boolean));
  const fixedPayments = new Map();
  let flexiblePayments = 0;

  for (const entry of model.cycleTransactions) {
    if (entry.type !== "expense" || entry.from_reserve || entry.trip_id) continue;
    const itemId = entry.external_id?.startsWith("recurring:") ? entry.external_id.split(":")[1] : null;
    if (!entry.debt_id && !loanItems.has(itemId)) continue;

    for (const { category_id, amount } of categoryParts(entry)) {
      if (model.byId.get(category_id)?.type === "fixed") {
        fixedPayments.set(category_id, (fixedPayments.get(category_id) ?? 0) + amount);
      } else {
        flexiblePayments += amount;
      }
    }
  }

  const upcoming = new Map();
  for (const debt of debts) {
    if (debt.closed_on || dueDate(debt, 1) > period.endStr) continue;
    const item = recurringItems.find((row) => row.id === debt.recurring_item_id);
    if (!item || model.byId.get(item.category_id)?.type !== "fixed") continue;
    const status = recurringStatus(item, { cycleTransactions: model.cycleTransactions, period, today }).key;
    if (status === "due" || status === "upcoming" || status === "suggested") {
      upcoming.set(item.category_id, (upcoming.get(item.category_id) ?? 0) + Number(item.amount));
    }
  }

  let fixedDebt = 0;
  let unpaidDebt = 0;
  for (const category of model.fixed) {
    const spent = model.spentByCat.get(category.id) ?? 0;
    const unspent = model.skippedCats.has(category.id) ? 0 : Math.max(0, Number(category.monthly_limit) - spent);
    fixedDebt += fixedPayments.get(category.id) ?? 0;
    unpaidDebt += Math.min(unspent, upcoming.get(category.id) ?? 0);
  }

  return {
    bills: model.fixedCommitted - fixedDebt - unpaidDebt,
    unpaidBills: model.unpaidBills - unpaidDebt,
    debt: model.cardDebtCarry + fixedDebt + unpaidDebt + flexiblePayments,
    spent: model.bar.spent - flexiblePayments,
  };
}
