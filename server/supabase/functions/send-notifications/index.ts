// Hourly notification job (Supabase Edge Function, Deno), called by pg_cron (server/supabase/cron/).
// Sends bill reminders `bill_reminder_days` ahead, late recurring-share reminders (v8) and, on
// Monday mornings, a weekly summary, by email (users who turned it on) and Web Push (devices that
// turned it on in Settings). Nothing
// goes out in a user's quiet hours; anything due waits for the next run outside them.
// notification_log deduplicates reminders. The delivery queue retries each email and device separately.
// Emails use the v11 shell (_shared/budget/emails.mjs); the optional ones carry an unsubscribe
// link and List-Unsubscribe headers. Policy changes are emailed once to every account (v11).
//
// Secrets: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (set by Supabase), CRON_SECRET (same
// value as in the cron job), APP_URL (links). Email: RESEND_API_KEY, EMAIL_FROM, EMAIL_TOKEN_SECRET
// (same value as the app's: signs the email settings links). Push:
// VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT ("mailto:you@example.com"). A channel
// whose secrets are missing is skipped.

import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import {
  addDays,
  ALERT_HOUR,
  categoryAlerts,
  categoryPush,
  debtMilestones,
  debtPush,
  lastMonthChange,
  netWorthDue,
  netWorthPush,
  overallPace,
  pacePush,
  priceUpPush,
  priceUps,
  recap,
  recapPeriod,
  recapPush,
  recapsDue,
  billPush,
  billsDueOn,
  cardPush,
  cardReminders,
  channels,
  runNotificationCheck,
  cycleOf,
  fetchAll,
  isQuiet,
  latePush,
  lateReminders,
  localParts,
  money,
  inTodaysBase,
  safeNow,
  likelyShort,
  shortPush,
  SHORT_HOUR,
  detectRecurring,
  hiddenKeys,
  recurringFoundPush,
  WEEKLY_HOUR,
  weeklyPush,
  withTripEntries,
} from "./logic.mjs";
import {
  billEmail,
  emailToken,
  lateEmail,
  policyEmail,
  recapEmail as recapEmailOf,
  unsubscribeHeaders,
  unsubscribeLinks,
  weeklyEmail,
} from "../_shared/budget/emails.mjs";
import { needsPolicyNotice, POLICY_POINTS, POLICY_VERSION } from "../_shared/budget/policy.mjs";
import { cycleRates } from "../_shared/budget-fx.mjs";
import { deliverQueued } from "./deliveries.mjs";
import { noticeIsCurrent, scanNotices } from "./scan-notices.ts";
const env = (k: string) => Deno.env.get(k) ?? "";
const emailReady = !!(env("RESEND_API_KEY") && env("EMAIL_FROM") && env("EMAIL_TOKEN_SECRET"));
const pushReady = !!(env("VAPID_PUBLIC_KEY") && env("VAPID_PRIVATE_KEY") && env("VAPID_SUBJECT"));
if (pushReady) webpush.setVapidDetails(env("VAPID_SUBJECT"), env("VAPID_PUBLIC_KEY"), env("VAPID_PRIVATE_KEY"));

type Sub = { id: string; user_id: string };
type Message = { title: string; body: string; url: string; tag: string; actions?: { action: string; title: string }[] };

type Email = { subject: string; html: string; text: string };
type Preference = keyof ReturnType<typeof channels> | "account" | "notices";
type Delivery = { preference: Preference } & (
  | { channel: "email"; payload: { email: Email; headers?: Record<string, string>; policyVersion?: string } }
  | { channel: "push"; subscription_id: string; payload: Message }
);
async function sendEmail(id: string, to: string, email: Email, headers?: Record<string, string>) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env("RESEND_API_KEY")}`,
      "Content-Type": "application/json",
      "Idempotency-Key": id,
    },
    body: JSON.stringify({ from: env("EMAIL_FROM"), to, ...email, ...(headers ? { headers } : {}) }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}`);
}

const app = () => env("APP_URL").replace(/\/$/, "");
/** "1 January" (and the year with `year`) for a YYYY-MM-DD date. */
const dayLabel = (date: string, year = false) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    ...(year ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
type NotificationDb = ReturnType<typeof createClient<any>>;
async function scheduleNotifications(db: NotificationDb) {
  // Every read pages past the API's 1000-row limit (fetchAll), which otherwise drops rows silently.
  const devices = new Map<string, Sub[]>();
  if (pushReady) {
    const { data, error } = await fetchAll(() => db.from("push_subscriptions").select("id, user_id").order("id"));
    if (error) throw error;
    for (const s of data as Sub[]) devices.set(s.user_id, [...(devices.get(s.user_id) ?? []), s]);
  }

  // The plan columns and history feed the weekly summary's safe to spend (same maths as the Dashboard).
  const SETTINGS =
    "user_id, currency, email_notifications, weekly_summary, notify_due, push_bills, push_weekly, bill_reminder_days, quiet_hours_on, quiet_from, quiet_to, timezone, take_home_pay, savings_pct, savings_amount, month_start_day, push_cards, push_category_alerts, category_alert_pct, category_alert_min, recaps, push_pace, push_price_up, push_debt, push_net_worth, push_short, push_recurring_found, payoff_extra, payoff_method, balance_amount, balance_as_of, cash_amount, cash_as_of, cash_from, cash_seen, cash_check_payments, week_start, onboarded_at, currency_next, currency_from, notify_warn, notify_over, bank_amount, bank_date, bank_checked_at, bank_check_payments, bank_reminder_snoozed_until, cash_reminder_snoozed_until, policy_version, policy_accepted_at, plan_changes(field, from_value, to_value, applies, effective_from, superseded_at, created_at, to_text)";
  // Users with an email on, then users with a device, 200 ids a request so the URL stays short.
  const lists: Array<() => any> = emailReady
    ? [
        () =>
          db
            .from("user_settings")
            .select(SETTINGS)
            .or("email_notifications.eq.true,weekly_summary.eq.true,recaps.eq.true")
            .order("user_id"),
      ]
    : [];
  const pushUsers = [...devices.keys()];
  for (let i = 0; i < pushUsers.length; i += 200) {
    const ids = pushUsers.slice(i, i + 200);
    lists.push(() => db.from("user_settings").select(SETTINGS).in("user_id", ids).order("user_id"));
  }
  const byUser = new Map<string, any>();
  for (const list of lists) {
    const { data, error } = await fetchAll(list);
    if (error) throw error;
    for (const p of data) byUser.set(p.user_id, p);
  }
  const people = [...byUser.values()];

  const queue = async (user: string, kind: string, refs: string[], deliveries: Delivery[]) => {
    const { data, error } = await db.rpc("queue_notification", {
      p_user: user,
      p_kind: kind,
      p_refs: refs,
      p_deliveries: deliveries,
    });
    if (error) throw error;
    return data === true;
  };
  const now = new Date();
  let failed = 0;
  for (const s of people) {
    try {
      const local = localParts(now, s.timezone);
      if (isQuiet(local.hour, s)) continue;
      const subs = devices.get(s.user_id) ?? [];
      const on = channels(s, { emailReady, pushReady, devices: subs.length });
      const resolveRates = cycleRates(db, s.currency, cycleOf(s, local.date).startStr, s.plan_changes);
      const inBaseCurrency = async (rows: any[], prices: any[]) =>
        inTodaysBase(rows, s.currency, await resolveRates(rows, prices));
      // The email settings links in this person's optional emails.
      const token =
        on.bills.email || on.weekly.email || on.recap.email
          ? await emailToken(s.user_id, env("EMAIL_TOKEN_SECRET"))
          : "";
      if (subs.length) {
        try {
          const acceptedOn = s.policy_accepted_at ? String(s.policy_accepted_at).slice(0, 10) : null;
          if (needsPolicyNotice({ policyVersion: s.policy_version, acceptedOn })) {
            const { error } = await db.rpc("queue_notice_push", {
              p_user: s.user_id,
              p_ref: `policy:${POLICY_VERSION}`,
              p_title: "Privacy policy updated",
              p_body: "Read what changed in SaveFirst’s privacy policy.",
              p_url: "/privacy",
            });
            if (error) throw error;
          }
          if (s.onboarded_at) await scanNotices(db, s, local.date, inBaseCurrency);
        } catch (error) {
          failed++;
          console.error(
            JSON.stringify({ level: "error", event: "notice_scan_failed", message: String(error).slice(0, 200) }),
          );
        }
      }
      const optional = (pref: "bills" | "weekly" | "recaps") => {
        const links = unsubscribeLinks(app(), token, pref);
        return { links, headers: unsubscribeHeaders(links) };
      };
      const check = (ref: string, run: () => Promise<void>) =>
        runNotificationCheck(db, { user_id: s.user_id, kind: "bill", ref }, run);
      const once = async (
        kind: string,
        refs: string[],
        preference: Preference,
        build: (
          email: (message: Email, headers?: Record<string, string>) => void,
          push: (message: Message) => void,
        ) => void | Promise<void>,
      ) => {
        if (!refs.length) return false;
        const existing = await db
          .from("notification_log")
          .select("ref")
          .eq("user_id", s.user_id)
          .eq("kind", kind)
          .eq("ref", refs[0])
          .maybeSingle();
        if (existing.error) throw existing.error;
        if (refs.length === 1 && existing.data) return false;
        const deliveries: Delivery[] = [];
        await build(
          (email, headers) => {
            deliveries.push({ channel: "email", preference, payload: { email, headers } });
          },
          (payload) => {
            for (const sub of subs) deliveries.push({ channel: "push", preference, subscription_id: sub.id, payload });
          },
        );
        return queue(s.user_id, kind, refs, deliveries);
      };

      const billByEmail = on.bills.email;
      if (billByEmail || on.bills.push) {
        const days = s.bill_reminder_days;
        const due = addDays(local.date, days);
        const [items, cats] = await Promise.all([
          db.from("recurring_items").select("*").eq("user_id", s.user_id),
          db.from("categories").select("*").eq("user_id", s.user_id),
        ]);
        for (const bill of billsDueOn(items.data ?? [], cats.data ?? [], due)) {
          await once("bill", [bill.ref], "bills", (email, push) => {
            if (billByEmail) {
              const { links, headers } = optional("bills");
              email(
                billEmail({
                  app: app(),
                  links,
                  name: bill.name,
                  amount: money(bill.amount, s.currency),
                  dueLabel: dayLabel(due),
                  whenLabel: days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`,
                }),
                headers,
              );
            }
            if (on.bills.push && (days !== 0 || !s.onboarded_at || !bill.ref.startsWith("item:"))) {
              push(billPush(bill, days, due, s.currency));
            }
          });
        }
      }

      // Card bills (push only): before the due date, on it, and on the optional monthly day.
      if (on.cards.push) {
        const { data: cards, error: cardsError } = await db
          .from("credit_cards")
          .select("id, name, statement_day, due_day, opening_balance, reminders, reminder_day, archived_at")
          .eq("user_id", s.user_id)
          .is("archived_at", null)
          .eq("reminders", true);
        if (cardsError) throw cardsError;
        if (cards?.length) {
          const [entries, items, cats] = await Promise.all([
            fetchAll(() =>
              db
                .from("transactions")
                .select("type, amount, date, payment_method, card_id, base_currency")
                .eq("user_id", s.user_id)
                .lte("date", local.date)
                .in(
                  "card_id",
                  cards.map((c) => c.id),
                )
                .order("id"),
            ),
            db.from("recurring_items").select("original_currency, fx_rate, fx_date").eq("user_id", s.user_id),
            db.from("categories").select("original_currency, fx_rate, fx_date").eq("user_id", s.user_id),
          ]);
          const failedRead = [entries, cats, items].find((r) => r.error);
          if (failedRead) throw failedRead.error;
          const inBase = await inBaseCurrency(entries.data ?? [], [...(cats.data ?? []), ...(items.data ?? [])]);
          for (const r of cardReminders(cards, inBase, local.date)) {
            await once("bill", [r.ref], "cards", (_email, push) => {
              push(cardPush(r, s.currency));
            });
          }
        }
      }

      // Late recurring shares (v8): 7 days after a share was added, then monthly until it's paid.
      // Same switches as bill reminders. One message per run, for the oldest, like the People tile.
      const lateByEmail = on.bills.email;
      if (lateByEmail || on.bills.push) {
        const { data: rules, error: rulesError } = await db
          .from("recurring_items")
          .select("id")
          .eq("user_id", s.user_id)
          .not("split", "is", null)
          .limit(1);
        if (rulesError) throw rulesError;
        // shortcut: only users with a split rule today are checked; a share left from a split that
        // was removed since isn't reminded. Drop the check if that matters.
        if (rules?.length) {
          // Every expense and payment ever: a share stays open until it's paid back.
          const { data: txs, error: txError } = await fetchAll(() =>
            db
              .from("transactions")
              .select("*")
              .eq("user_id", s.user_id)
              .in("type", ["expense", "repayment", "settlement"])
              .order("id"),
          );
          if (txError) throw txError;
          const late = lateReminders(await inBaseCurrency(txs, []), local.date);
          // One message for all of them, sent when at least one is newly due.
          await once(
            "bill",
            late.map((r) => r.ref),
            "bills",
            (email, push) => {
              const msg = latePush(
                late.map((r) => r.item),
                s.currency,
              );
              if (lateByEmail) {
                const { links, headers } = optional("bills");
                email(lateEmail({ app: app(), links, title: msg.title, body: msg.body, url: msg.url }), headers);
              }
              if (on.bills.push) push(msg);
            },
          );
        }
      }

      const weeklyByEmail = on.weekly.email;
      if ((weeklyByEmail || on.weekly.push) && local.weekday === 1 && local.hour >= WEEKLY_HOUR) {
        await once("weekly", [local.date], "weekly", async (email, push) => {
          // A cycle is at most about two months (pay-day changes), so this covers it, the cycle
          // before (whose changes since its payday count here) and last week.
          const [cats, items, cards, txs, trips, tripTx, paydays, cycleLimits] = await Promise.all([
            db.from("categories").select("*").eq("user_id", s.user_id),
            db.from("recurring_items").select("*").eq("user_id", s.user_id),
            db.from("credit_cards").select("*").eq("user_id", s.user_id),
            fetchAll(() =>
              db
                .from("transactions")
                .select("*")
                .eq("user_id", s.user_id)
                .or(
                  `date.gte.${addDays(local.date, -140)},counts_from.gte.${addDays(local.date, -140)},card_id.not.is.null`,
                )
                .order("id"),
            ),
            // Include older bookings when a trip was funded by an earlier rollover hold.
            db
              .from("trips")
              .select("id, start_date, fund, legacy_trip_limit, ended_at")
              .eq("user_id", s.user_id)
              .eq("fund", "safe"),
            fetchAll(() =>
              db
                .from("transactions")
                .select("*")
                .eq("user_id", s.user_id)
                .eq("type", "expense")
                .not("trip_id", "is", null)
                .order("id"),
            ),
            db
              .from("cycle_rollovers")
              .select("cycle_end, entries")
              .eq("user_id", s.user_id)
              .order("cycle_end", { ascending: false })
              .limit(2),
            db.from("category_cycle_limits").select("category_id, cycle_start, monthly_limit").eq("user_id", s.user_id),
          ]);
          const failedRead = [cats, items, cards, txs, trips, tripTx, paydays, cycleLimits].find((r) => r.error);
          if (failedRead) throw failedRead.error;
          // Entries from before a base switch, in today's base.
          const entries = await inBaseCurrency(withTripEntries(txs.data, tripTx.data), [
            ...(cats.data ?? []),
            ...(items.data ?? []),
          ]);
          const spent = entries.filter(
            (t) => t.type === "expense" && t.date >= addDays(local.date, -7) && t.date < local.date,
          );
          const total = spent.reduce((a, t) => a + Number(t.amount), 0);
          const count = spent.length;
          if (weeklyByEmail) {
            const { links, headers } = optional("weekly");
            email(weeklyEmail({ app: app(), links, spent: money(total, s.currency), count }), headers);
          }
          if (on.weekly.push) {
            // The cycle before this one ended the day before this cycle's first day.
            const start = cycleOf(s, local.date).startStr;
            const snapshot = (paydays.data ?? []).find((r) => r.cycle_end === addDays(start, -1))?.entries;
            const cycle = safeNow({
              settings: s,
              categories: cats.data ?? [],
              transactions: entries,
              recurringItems: items.data ?? [],
              today: local.date,
              trips: trips.data ?? [],
              cards: cards.data ?? [],
              earlierAtPayday: snapshot
                ? await inBaseCurrency(snapshot, [...(cats.data ?? []), ...(items.data ?? [])])
                : null,
              cycleLimits: cycleLimits.data ?? [],
            });
            push(weeklyPush(total, cycle.safe, cycle.cycleEnd, s.currency));
          }
        });
      }

      if (on.recurringFound.push && local.hour >= WEEKLY_HOUR) {
        await check(`recurring-check:${local.date}`, async () => {
          const yesterday = addDays(local.date, -1);
          const [txs, items, dis, cats] = await Promise.all([
            fetchAll(() =>
              db
                .from("transactions")
                .select("*")
                .eq("user_id", s.user_id)
                .eq("type", "expense")
                .gte("date", addDays(local.date, -400))
                .lte("date", yesterday)
                .order("id"),
            ),
            db.from("recurring_items").select("*").eq("user_id", s.user_id),
            db
              .from("forecast_dismissals")
              .select("kind, ref, dismissed_on, score")
              .eq("user_id", s.user_id)
              .eq("kind", "recurring"),
            db.from("categories").select("*").eq("user_id", s.user_id),
          ]);
          const failedRead = [txs, items, dis, cats].find((r) => r.error);
          if (failedRead) throw failedRead.error;
          const hidden = hiddenKeys(dis.data ?? [], s, local.date);
          const entries = await inBaseCurrency(txs.data, [...(cats.data ?? []), ...(items.data ?? [])]);
          for (const c of detectRecurring(entries, items.data ?? [], yesterday, hidden)) {
            if (c.dates.at(-1) !== yesterday) continue;
            await once("bill", [`recurring:${c.key}`], "recurringFound", (_email, push) => {
              push(recurringFoundPush(c, s.currency));
            });
          }
        });
      }

      // Category alerts (v10) and the evening nudges (v12: spending pace, price rises): checked once
      // a day from ALERT_HOUR. Each category alerts once a cycle, the pace at most once a week and
      // never on a day a category alert went out, each price rise once. A check that fails is given
      // back and runs again next hour; what was already sent stays claimed.
      if (
        (on.category.push || on.pace.push || on.priceUp.push || on.short.push) &&
        local.hour >= (on.short.push ? SHORT_HOUR : ALERT_HOUR)
      ) {
        await check(`category-check:${local.date}`, async () => {
          // Up to 3 earlier cycles of history; a cycle is at most about two months (pay-day changes).
          const [cats, items, cards, txs, trips, tripTx, paydays, cycleLimits] = await Promise.all([
            db.from("categories").select("*").eq("user_id", s.user_id),
            db.from("recurring_items").select("*").eq("user_id", s.user_id),
            db.from("credit_cards").select("*").eq("user_id", s.user_id),
            fetchAll(() =>
              db
                .from("transactions")
                .select("*")
                .eq("user_id", s.user_id)
                .or(
                  `date.gte.${addDays(local.date, -240)},counts_from.gte.${addDays(local.date, -240)},card_id.not.is.null`,
                )
                .order("id"),
            ),
            // The pace needs safe to spend, worked out as for the weekly summary.
            db
              .from("trips")
              .select("id, start_date, fund, legacy_trip_limit, ended_at")
              .eq("user_id", s.user_id)
              .eq("fund", "safe"),
            fetchAll(() =>
              db
                .from("transactions")
                .select("*")
                .eq("user_id", s.user_id)
                .eq("type", "expense")
                .not("trip_id", "is", null)
                .order("id"),
            ),
            db
              .from("cycle_rollovers")
              .select("cycle_end, entries")
              .eq("user_id", s.user_id)
              .order("cycle_end", { ascending: false })
              .limit(2),
            db.from("category_cycle_limits").select("category_id, cycle_start, monthly_limit").eq("user_id", s.user_id),
          ]);
          const failedRead = [cats, items, cards, txs, trips, tripTx, paydays, cycleLimits].find((r) => r.error);
          if (failedRead) throw failedRead.error;
          const rateRows = [...(cats.data ?? []), ...(items.data ?? [])];
          const inBase = await inBaseCurrency(txs.data, rateRows);
          let alerted = false;
          if (on.category.push) {
            const { cycleStart, day, alerts } = categoryAlerts({
              transactions: inBase,
              categories: cats.data ?? [],
              settings: s,
              today: local.date,
              thresholdPct: s.category_alert_pct ?? 40,
              minAmount: Number(s.category_alert_min ?? 50000),
            });
            for (const a of alerts) {
              const queued = await once(
                "bill",
                [`category:${cycleStart}:${a.categoryId}`],
                "category",
                (_email, push) => {
                  push(categoryPush(a, day, s.currency));
                },
              );
              alerted ||= queued;
            }
          }
          // This cycle, worked out as on the Dashboard: for the pace and likely-short nudges.
          const cycleInput = async () => {
            const start = cycleOf(s, local.date).startStr;
            const snapshot = (paydays.data ?? []).find((r) => r.cycle_end === addDays(start, -1))?.entries;
            return {
              settings: s,
              categories: cats.data ?? [],
              transactions: await inBaseCurrency(withTripEntries(txs.data, tripTx.data), rateRows),
              recurringItems: items.data ?? [],
              today: local.date,
              trips: trips.data ?? [],
              cards: cards.data ?? [],
              earlierAtPayday: snapshot ? await inBaseCurrency(snapshot, rateRows) : null,
              cycleLimits: cycleLimits.data ?? [],
            };
          };
          if (on.priceUp.push) {
            for (const x of priceUps({ transactions: inBase, recurringItems: items.data ?? [], today: local.date }))
              await once("bill", [`price:${x.itemId}:${x.date}`], "priceUp", (_email, push) => {
                push(priceUpPush(x, s.currency));
              });
          }
          // Work out both nudges together so the daily claim doesn't consume the short check at 6 pm.
          const short = on.short.push ? likelyShort(await cycleInput()) : null;
          let shortSent = false;
          if (short)
            shortSent = await once("bill", [`short:${short.cycleStart}`], "short", (_email, push) => {
              push(shortPush(short, s.currency));
            });
          if (on.pace.push && !alerted && !shortSent) {
            const cycle = safeNow(await cycleInput());
            const p = overallPace(cycle, cycle);
            // Once a week: the claim is for the week's Monday.
            const monday = addDays(local.date, -((local.weekday + 6) % 7));
            if (p)
              await once("bill", [`pace:${monday}`], "pace", (_email, push) => {
                push(pacePush(p, s.currency));
              });
          }
        });
      }

      // Loan milestones (v12): the morning after the EMI that crosses one is logged. Each loan's
      // milestone goes out once.
      if (on.debt.push && local.hour >= WEEKLY_HOUR) {
        await check(`debt-check:${local.date}`, async () => {
          const [debts, payments] = await Promise.all([
            db.from("debts").select("*").eq("user_id", s.user_id).is("closed_on", null),
            fetchAll(() => db.from("debt_payments").select("*").eq("user_id", s.user_id).order("id")),
          ]);
          if (debts.error) throw debts.error;
          if (payments.error) throw payments.error;
          const plan = { extra: Number(s.payoff_extra ?? 0), method: s.payoff_method };
          for (const m of debtMilestones(debts.data ?? [], payments.data ?? [], local.date, plan))
            await once("bill", [`debt:${m.debtId}:${m.key}`], "debt", (_email, push) => {
              push(debtPush(m, local.date, s.currency));
            });
        });
      }

      // Net worth (v12): last month against the last tracked month, on the 1st (to 3rd). Nothing goes
      // out (and the claim stays) while there's no bank balance or either month is unknown.
      if (on.netWorth.push && netWorthDue(local.date) && local.hour >= WEEKLY_HOUR) {
        await once("bill", [`networth:${local.date.slice(0, 7)}`], "netWorth", async (_email, push) => {
          const [cats, items, txs, investments, interest, values, cards, debts, payments, manual] = await Promise.all([
            db.from("categories").select("original_currency, fx_rate, fx_date").eq("user_id", s.user_id),
            db.from("recurring_items").select("original_currency, fx_rate, fx_date").eq("user_id", s.user_id),
            // Every entry: the bank balance is worked out from the starting balance either way.
            fetchAll(() => db.from("transactions").select("*").eq("user_id", s.user_id).order("id")),
            db.from("investments").select("*").eq("user_id", s.user_id),
            fetchAll(() => db.from("investment_interest").select("*").eq("user_id", s.user_id).order("id")),
            fetchAll(() => db.from("investment_values").select("*").eq("user_id", s.user_id).order("id")),
            db.from("credit_cards").select("*").eq("user_id", s.user_id),
            db.from("debts").select("*").eq("user_id", s.user_id),
            fetchAll(() => db.from("debt_payments").select("*").eq("user_id", s.user_id).order("id")),
            db.from("net_worth_months").select("*").eq("user_id", s.user_id),
          ]);
          const failedRead = [cats, items, txs, investments, interest, values, cards, debts, payments, manual].find(
            (r) => r.error,
          );
          if (failedRead) throw failedRead.error;
          const c = lastMonthChange({
            settings: s,
            entries: await inBaseCurrency(txs.data, [...(cats.data ?? []), ...(items.data ?? [])]),
            investments: investments.data ?? [],
            interest: interest.data,
            values: values.data,
            cards: cards.data ?? [],
            debts: debts.data ?? [],
            payments: payments.data ?? [],
            manualMonths: manual.data ?? [],
            today: local.date,
          });
          if (!c) return;
          push(netWorthPush(c, s.currency));
        });
      }

      // Recaps (v10): the cycle that just ended and, in early January, the year before.
      const recapByEmail = on.recap.email;
      if ((recapByEmail || on.recap.push) && local.hour >= WEEKLY_HOUR) {
        for (const key of recapsDue(s, local.date)) {
          const period = recapPeriod(key, s);
          if (!period) continue;
          await once("bill", [`recap:${key}`], "recap", async (email, push) => {
            const [cats, items, txs, goals, contributions, trips] = await Promise.all([
              db.from("categories").select("*").eq("user_id", s.user_id),
              db.from("recurring_items").select("*").eq("user_id", s.user_id),
              // A year's recap reads two years and more: well past one page for an active user.
              fetchAll(() =>
                db
                  .from("transactions")
                  .select("*")
                  .eq("user_id", s.user_id)
                  .gte("date", addDays(period.previous.start, -62))
                  .order("id"),
              ),
              db
                .from("savings_goals")
                .select("id, name, target_amount, saved_before, parent_id")
                .eq("user_id", s.user_id),
              fetchAll(() =>
                db.from("goal_contributions").select("goal_id, amount, date").eq("user_id", s.user_id).order("id"),
              ),
              db.from("trips").select("id, name, start_date").eq("user_id", s.user_id),
            ]);
            const failedRead = [cats, items, txs, goals, contributions, trips].find((r) => r.error);
            if (failedRead) throw failedRead.error;
            const r = recap({
              period,
              transactions: await inBaseCurrency(txs.data, [...(cats.data ?? []), ...(items.data ?? [])]),
              categories: cats.data ?? [],
              settings: s,
              today: local.date,
              goals: goals.data ?? [],
              contributions: contributions.data,
              trips: trips.data ?? [],
            });
            // Nothing logged in the period: no recap (the claim stays, so it isn't checked again).
            if (!r.income && !r.spent && !r.saved) return;
            const msg = recapPush(r, s.currency);
            if (recapByEmail) {
              const { links, headers } = optional("recaps");
              email(
                recapEmailOf({
                  app: app(),
                  links,
                  label: r.label,
                  url: msg.url,
                  savingsRate: r.savingsRate,
                  noSpendDays: r.noSpendDays,
                  kind: period.kind,
                }),
                headers,
              );
            }
            if (on.recap.push) push(msg);
          });
        }
      }
    } catch (e) {
      // One user's failure (e.g. Resend down) doesn't stop the rest; no personal data in the log.
      failed++;
      console.error(JSON.stringify({ level: "error", event: "notification_failed", message: String(e).slice(0, 200) }));
    }
  }

  // Policy changes (v11): once per account that hasn't seen this version (signed up or accepted
  // before it), outside quiet hours. An account email: no switch turns it off.
  if (emailReady) {
    const { data: stale, error: staleError } = await fetchAll(() =>
      db
        .from("user_settings")
        .select("user_id, policy_version, policy_accepted_at, quiet_hours_on, quiet_from, quiet_to, timezone")
        .or(`policy_version.is.null,policy_version.lt.${POLICY_VERSION}`)
        .order("user_id"),
    );
    if (staleError) {
      failed++;
    }
    for (const p of stale) {
      try {
        const acceptedOn = p.policy_accepted_at ? String(p.policy_accepted_at).slice(0, 10) : null;
        if (!needsPolicyNotice({ policyVersion: p.policy_version, acceptedOn })) continue;
        if (isQuiet(localParts(now, p.timezone).hour, p)) continue;
        await queue(
          p.user_id,
          "account",
          [`policy:${POLICY_VERSION}`],
          [
            {
              channel: "email",
              preference: "account",
              payload: {
                policyVersion: POLICY_VERSION,
                email: policyEmail({ app: app(), dateLabel: dayLabel(POLICY_VERSION, true), points: POLICY_POINTS }),
              },
            },
          ],
        );
      } catch (e) {
        failed++;
        console.error(
          JSON.stringify({ level: "error", event: "policy_email_failed", message: String(e).slice(0, 200) }),
        );
      }
    }
  }
  return failed;
}

async function drainNotifications(db: NotificationDb, noticesOnly: boolean, failed: number) {
  const deliveryNow = new Date();
  if (!noticesOnly) {
    const { error: expireError } = await db
      .from("notification_deliveries")
      .delete()
      .lte("expires_at", deliveryNow.toISOString());
    if (expireError) failed++;
  }
  const ready = [...(emailReady && !noticesOnly ? ["email"] : []), ...(pushReady ? ["push"] : [])];
  if (!ready.length) return Response.json({ sent: 0, failed });
  const pending = await fetchAll(() => {
    const query = db
      .from("notification_deliveries")
      .select("*")
      .in("channel", ready)
      .lte("available_at", deliveryNow.toISOString())
      .gt("expires_at", deliveryNow.toISOString());
    return (noticesOnly ? query.eq("preference", "notices") : query).order("id");
  });
  if (pending.error) return Response.json({ error: pending.error.message, failed }, { status: 500 });

  const addresses = new Map<string, string | null>();
  const settings = new Map<string, any>();
  const DELIVERY_PREFS =
    "timezone, quiet_hours_on, quiet_from, quiet_to, policy_version, policy_accepted_at, email_notifications, notify_due, weekly_summary, push_bills, push_weekly, push_cards, push_category_alerts, push_pace, push_price_up, push_debt, push_net_worth, push_short, push_recurring_found, recaps, cash_as_of, cash_reminder_snoozed_until, bank_amount, bank_date, balance_as_of, bank_reminder_snoozed_until";
  const delivery = await deliverQueued(
    db,
    pending.data,
    deliveryNow,
    async (job: Delivery & { id: string; user_id: string }) => {
      if (!settings.has(job.user_id)) {
        const { data, error } = await db
          .from("user_settings")
          .select(DELIVERY_PREFS)
          .eq("user_id", job.user_id)
          .maybeSingle();
        if (error) throw error;
        settings.set(job.user_id, data);
      }
      const s = settings.get(job.user_id);
      if (!s) return "discard";
      if (isQuiet(localParts(new Date(), s.timezone).hour, s)) return "wait";
      if (job.preference === "account") {
        const acceptedOn = s.policy_accepted_at ? String(s.policy_accepted_at).slice(0, 10) : null;
        if (
          job.channel !== "email" ||
          job.payload.policyVersion !== POLICY_VERSION ||
          !needsPolicyNotice({ policyVersion: s.policy_version, acceptedOn })
        )
          return "discard";
      } else if (job.preference === "notices") {
        if (
          job.channel !== "push" ||
          !(await noticeIsCurrent(db, job.user_id, job.payload.tag, s, localParts(deliveryNow, s.timezone).date))
        )
          return "discard";
      } else {
        const enabled = channels(s, { emailReady, pushReady, devices: 1 })[job.preference];
        if (job.channel === "push" ? !enabled.push : !("email" in enabled && enabled.email)) return "discard";
      }
      if (job.channel === "email") {
        if (!addresses.has(job.user_id)) {
          const { data, error } = await db.auth.admin.getUserById(job.user_id);
          if (error) throw error;
          addresses.set(job.user_id, data.user?.email ?? null);
        }
        const to = addresses.get(job.user_id);
        if (!to) return "discard";
        await sendEmail(job.id, to, job.payload.email, job.payload.headers);
        return "sent";
      }

      // A device can be transferred to another account without changing its subscription ID.
      const { data: sub, error: subError } = await db
        .from("push_subscriptions")
        .select("id, endpoint, p256dh, auth")
        .eq("id", job.subscription_id)
        .eq("user_id", job.user_id)
        .maybeSingle();
      if (subError) throw subError;
      if (!sub) return "discard";
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(job.payload),
          { TTL: 86400, topic: job.id.replaceAll("-", ""), timeout: 10000 },
        );
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status !== 404 && status !== 410) throw e;
        const { error } = await db.from("push_subscriptions").delete().eq("id", sub.id).eq("user_id", job.user_id);
        if (error) throw error;
        return "discard";
      }
      return "sent";
    },
    (error: unknown) => {
      console.error(
        JSON.stringify({ level: "error", event: "notification_delivery_failed", message: String(error).slice(0, 200) }),
      );
    },
  );
  return Response.json({ sent: delivery.sent, failed: failed + delivery.failed });
}

Deno.serve(async (req) => {
  if (!env("CRON_SECRET") || req.headers.get("x-cron-secret") !== env("CRON_SECRET")) {
    return new Response("Forbidden", { status: 403 });
  }
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const noticesOnly = new URL(req.url).searchParams.get("notices") === "1";
  try {
    const failed = noticesOnly ? 0 : await scheduleNotifications(db);
    return await drainNotifications(db, noticesOnly, failed);
  } catch (error) {
    console.error(
      JSON.stringify({ level: "error", event: "notification_job_failed", message: String(error).slice(0, 200) }),
    );
    return Response.json({ error: "Notification job failed" }, { status: 500 });
  }
});
