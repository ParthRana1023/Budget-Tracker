import { buildCycleModel } from "../_shared/budget/cycleModel.mjs";
import { EARLY_INCOME_DAYS, effectiveDate } from "../_shared/budget/cycle.mjs";
import { bankGap } from "../_shared/budget/accountBalance.mjs";
import { bankEntries } from "../_shared/budget/cash.mjs";
import { bankMoves } from "../_shared/budget/investments.mjs";
import { expectsSalary, salaryAlreadyRecorded, weeklyCheckDue } from "../_shared/budget/notices.mjs";
import { addDays, cycleOf, fetchAll } from "./logic.mjs";
import { balanceNotices, cycleNotices, dashboardNoticeUrl, dueNotices, limitNotices } from "./dashboard-notices.mjs";

async function hasRecordedSalary(db: any, user: string, cycleStart: string) {
  const earliest = addDays(cycleStart, -EARLY_INCOME_DAYS);
  const { data, error } = await fetchAll(() =>
    db
      .from("transactions")
      .select("type, date, counts_from, income:income_sources(type)")
      .eq("user_id", user)
      .eq("type", "income")
      .lte("date", cycleStart)
      .or(`date.gte.${earliest},counts_from.eq.${cycleStart}`)
      .order("id"),
  );
  if (error) throw error;
  return salaryAlreadyRecorded(data, cycleStart);
}

export async function scanNotices(
  db: any,
  s: any,
  today: string,
  inBaseCurrency: (entries: any[], prices: any[]) => Promise<any[]>,
) {
  const period = cycleOf(s, today);
  const previousEnd = addDays(period.startStr, -1);
  const queue = async (notices: { ref: string; title: string; body: string }[]) => {
    for (const notice of notices) {
      const { error } = await db.rpc("queue_notice_push", {
        p_user: s.user_id,
        p_ref: notice.ref,
        p_title: notice.title,
        p_body: notice.body,
        p_url: dashboardNoticeUrl,
      });
      if (error) throw error;
    }
  };
  const [pending, rollover, review] = await Promise.all([
    db
      .from("cycle_rollovers")
      .select("cycle_end")
      .eq("user_id", s.user_id)
      .eq("rule_source", "pending")
      .lt("cycle_end", today)
      .order("cycle_end")
      .limit(1)
      .maybeSingle(),
    db
      .from("cycle_rollovers")
      .select("cycle_end, seen_at, leftover, rule_source")
      .eq("user_id", s.user_id)
      .eq("cycle_end", previousEnd)
      .maybeSingle(),
    today === period.endStr
      ? db
          .from("cycle_reviews")
          .select("cycle_end")
          .eq("user_id", s.user_id)
          .eq("cycle_end", period.endStr)
          .maybeSingle()
      : { data: null },
  ]);
  const cycleError = [pending, rollover, review].find((result) => result.error)?.error;
  if (cycleError) throw cycleError;
  await queue(
    cycleNotices({ settings: s, period, today, pending: pending.data, rollover: rollover.data, review: review.data }),
  );

  const hasBankFigure = s.bank_amount != null && s.bank_date && s.balance_as_of && s.bank_date >= s.balance_as_of;
  const calculateBank =
    hasBankFigure && s.balance_amount != null && weeklyCheckDue(s.bank_date, today, s.bank_reminder_snoozed_until);
  await queue(balanceNotices(hasBankFigure ? { ...s, balance_amount: null } : s, today, null));

  const from = calculateBank && s.balance_as_of < period.startStr ? s.balance_as_of : period.startStr;
  const [cats, items, entries, limits, investments] = await Promise.all([
    fetchAll(() => db.from("categories").select("*").eq("user_id", s.user_id).order("id")),
    fetchAll(() => db.from("recurring_items").select("*").eq("user_id", s.user_id).order("id")),
    fetchAll(() =>
      db
        .from("transactions")
        .select("*")
        .eq("user_id", s.user_id)
        .or(
          `and(date.gte.${from},date.lte.${period.endStr}),and(counts_from.gte.${period.startStr},counts_from.lte.${period.endStr})`,
        )
        .order("id"),
    ),
    fetchAll(() =>
      db
        .from("category_cycle_limits")
        .select("category_id, cycle_start, monthly_limit")
        .eq("user_id", s.user_id)
        .eq("cycle_start", period.startStr)
        .order("category_id"),
    ),
    calculateBank
      ? fetchAll(() => db.from("investments").select("*").eq("user_id", s.user_id).order("id"))
      : { data: [] },
  ]);
  const readError = [cats, items, entries, limits, investments].find((result) => "error" in result && result.error);
  if (readError && "error" in readError) throw readError.error;
  const salaryExpectedToday = today === period.startStr && expectsSalary(s, period.startStr, items.data);
  if (salaryExpectedToday && !(await hasRecordedSalary(db, s.user_id, period.startStr))) {
    await queue([
      {
        ref: `salary:${period.startStr}`,
        title: "Record salary",
        body: "Your new cycle started. Record your salary if it has arrived.",
      },
    ]);
  }
  const cycleTransactions = entries.data.filter((row: any) => {
    const date = effectiveDate(row);
    return date >= period.startStr && date <= period.endStr;
  });
  const dueItems = salaryExpectedToday
    ? items.data.filter((item: any) => item.type !== "income" || item.income_type !== "salary")
    : items.data;
  await queue(dueNotices({ settings: s, period, today, cycleTransactions, items: dueItems }));
  const transactions = await inBaseCurrency(entries.data, [...cats.data, ...items.data]);
  const model = buildCycleModel({
    settings: s,
    categories: cats.data,
    transactions,
    recurringItems: items.data,
    period,
    today,
    cycleLimits: limits.data,
  });
  await queue(limitNotices(s, period, model));
  if (calculateBank) {
    const discrepancy = bankGap(
      s,
      bankEntries(transactions, s),
      bankMoves(investments.data, s.balance_as_of, s.bank_date, s.bank_checked_at),
    );
    await queue(balanceNotices({ ...s, cash_amount: null }, today, discrepancy));
  }
}

/** A notification delayed by quiet hours can outlive the action it asked for. */
export async function noticeIsCurrent(db: any, user: string, ref: string, s: any, today: string) {
  const [kind, key, day] = ref.split(":");
  let query;
  switch (kind) {
    case "bank-draft":
      query = db.from("bank_drafts").select("id").eq("user_id", user).eq("id", key).eq("status", "new");
      break;
    case "allocate":
      if (day !== today) return false;
      query = db
        .from("cycle_rollovers")
        .select("id")
        .eq("user_id", user)
        .eq("cycle_end", key)
        .eq("rule_source", "pending");
      break;
    case "rollover":
      query = db
        .from("cycle_rollovers")
        .select("id")
        .eq("user_id", user)
        .eq("cycle_end", key)
        .is("seen_at", null)
        .neq("rule_source", "pending");
      break;
    case "review":
      return key === today;
    case "salary":
      return key === today && !(await hasRecordedSalary(db, user, key));
    case "cash-count":
      return key === s.cash_as_of && (s.cash_reminder_snoozed_until ?? "") === day;
    case "bank-check": {
      const lastBank = s.bank_amount != null && s.bank_date >= s.balance_as_of ? s.bank_date : s.balance_as_of;
      return key === lastBank && (s.bank_reminder_snoozed_until ?? "") === day;
    }
    default:
      return true;
  }
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return !!data;
}
