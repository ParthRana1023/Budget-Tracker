import { REVIEW_DAYS } from "../_shared/budget/rollover.mjs";
import { cashTracked } from "../_shared/budget/cash.mjs";
import { recurringStatus } from "../_shared/budget/recurringStatus.mjs";
import { budgetWarnings, weeklyCheckDue } from "../_shared/budget/notices.mjs";

export const dashboardNoticeUrl = "/dashboard?scroll=notices";

export function cycleNotices({ settings, period, today, pending, rollover, review }) {
  const result = [];
  if (pending)
    result.push({
      ref: `allocate:${pending.cycle_end}:${today}`,
      title: "Review your previous cycle",
      body: "You have leftover Safe to Spend. Choose where it goes in SaveFirst.",
    });
  if (period.daysRemaining <= REVIEW_DAYS)
    result.push({
      ref: `review:${period.endStr}`,
      title: "Your cycle ends today",
      body: review
        ? "Your next cycle is set up. Open SaveFirst to review your choices."
        : "Review your spending and choose where any leftover goes.",
    });
  if (rollover && !rollover.seen_at && Number(rollover.leftover) > 0 && rollover.rule_source !== "pending") {
    result.push({
      ref: `rollover:${rollover.cycle_end}`,
      title: "New cycle started",
      body: "See where last cycle’s leftover went.",
    });
  }
  if (settings.currency_next && settings.currency_from > today)
    result.push({
      ref: `base-next:${settings.currency_from}:${settings.currency_next}`,
      title: "Base currency change scheduled",
      body: "Review your upcoming currency change in SaveFirst.",
    });
  const switched = (settings.plan_changes ?? []).find(
    (row) =>
      row.field === "currency" &&
      !row.superseded_at &&
      row.to_text === settings.currency &&
      row.effective_from >= period.startStr &&
      row.effective_from <= today,
  );
  if (switched)
    result.push({
      ref: `base-new:${switched.effective_from}:${switched.to_text}`,
      title: "Base currency updated",
      body: "Your dashboard now shows amounts in your new base currency.",
    });
  return result;
}

export function balanceNotices(settings, today, discrepancy) {
  const result = [];
  const lastBank = (discrepancy === null ? null : settings.bank_date) ?? settings.balance_as_of;
  if (
    settings.balance_amount != null &&
    (discrepancy === null || discrepancy === 0) &&
    weeklyCheckDue(lastBank, today, settings.bank_reminder_snoozed_until)
  ) {
    result.push({
      ref: `bank-check:${lastBank}:${settings.bank_reminder_snoozed_until ?? ""}`,
      title: "Time to check your bank balance",
      body: "Check against your bank to catch anything you missed logging.",
    });
  }
  if (cashTracked(settings) && weeklyCheckDue(settings.cash_as_of, today, settings.cash_reminder_snoozed_until)) {
    result.push({
      ref: `cash-count:${settings.cash_as_of}:${settings.cash_reminder_snoozed_until ?? ""}`,
      title: "Time to count your cash",
      body: "It’s been at least a week since your last cash count.",
    });
  }
  return result;
}

export function dueNotices({ settings, period, today, cycleTransactions, items }) {
  const result = [];
  if (settings.notify_due !== false && settings.push_bills !== false) {
    for (const item of items) {
      const status = recurringStatus(item, { cycleTransactions, period, today });
      if (status.key === "due")
        result.push({
          ref: `due:${item.id}:${status.dueDate}`,
          title: item.type === "income" ? "Recurring income due" : "Recurring payment due",
          body: "Review a recurring item waiting to be recorded.",
        });
    }
  }
  return result;
}

export function limitNotices(settings, period, model) {
  const result = [];
  for (const warning of budgetWarnings(model)) {
    if ((warning.level === "80" ? settings.notify_warn : settings.notify_over) === false) continue;
    result.push({
      ref: `budget:${period.startStr}:${warning.key}`,
      title: warning.level === "80" ? "Budget nearing its limit" : "Budget limit reached",
      body: "Open Notices to see which budget needs attention.",
    });
  }
  return result;
}
