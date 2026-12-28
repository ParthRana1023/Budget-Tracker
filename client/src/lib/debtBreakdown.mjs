import { cardsSummary } from "./cards.mjs";
import { dueDate } from "./debts.mjs";
import { recurringStatus } from "./recurringStatus.mjs";
import { categoryParts, counted } from "./split.mjs";
import { flexAmount } from "./weekSpend.mjs";

/** Apply card payments to the oldest charges first, then find the unpaid share of the displayed spending. */
export function cardSpendAllocation(transactions) {
  const charges = transactions
    .filter((entry) => entry.type === "expense" && entry.payment_method === "credit_card" && entry.card_id)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.created_at ?? "").localeCompare(a.created_at ?? ""));

  return (cards, cutoff, displayedSpending) => {
    if (!displayedSpending.size || !cards.length) return 0;
    const entriesToDate = transactions.filter((entry) => entry.date <= cutoff);
    const remaining = new Map(cardsSummary(cards, entriesToDate, cutoff).cards.map((card) => [card.id, card.owed]));
    let unpaidSpent = 0;
    for (const charge of charges) {
      const amount = Number(charge.amount);
      const balance = remaining.get(charge.card_id) ?? 0;
      if (charge.date > cutoff || amount <= 0 || balance <= 0) continue;
      const unpaid = Math.min(balance, amount);
      remaining.set(charge.card_id, balance - unpaid);
      unpaidSpent += ((displayedSpending.get(charge) ?? 0) * unpaid) / amount;
    }
    return Math.round(unpaidSpent);
  };
}

/** Separate bills, debt and recorded expenses for the dashboard. */
export function debtBreakdown({
  model,
  debts,
  recurringItems,
  period,
  today,
  cards = /** @type {import("./cards.mjs").Card[]} */ ([]),
  transactions = model.cycleTransactions,
}) {
  const loanItems = new Set(debts.map((debt) => debt.recurring_item_id).filter(Boolean));
  const fixedPayments = new Map();
  const cardSpending = new Map();
  let flexiblePayments = 0;

  for (const entry of model.cycleTransactions) {
    if (entry.type !== "expense" || entry.from_reserve) continue;
    const itemId = entry.external_id?.startsWith("recurring:") ? entry.external_id.split(":")[1] : null;
    if (entry.trip_id || (!entry.debt_id && !loanItems.has(itemId))) {
      if (entry.payment_method === "credit_card" && entry.card_id) {
        cardSpending.set(entry, entry.trip_id ? counted(entry) : flexAmount(entry, model.byId));
      }
      continue;
    }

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

  const spent = model.flexSpent + model.tripSpent - flexiblePayments;
  return {
    bills: model.fixedCommitted - fixedDebt - unpaidDebt,
    unpaidBills: model.unpaidBills - unpaidDebt,
    debt: model.cardDebtCarry + fixedDebt + unpaidDebt + flexiblePayments,
    spent,
    unpaidSpent:
      cards.length && cardSpending.size
        ? Math.min(spent, cardSpendAllocation(transactions)(cards, today, cardSpending))
        : 0,
  };
}
