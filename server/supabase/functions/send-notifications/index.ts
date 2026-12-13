// Hourly notification job (Supabase Edge Function, Deno), called by pg_cron (server/supabase/cron/).
// Sends bill reminders `bill_reminder_days` ahead, late recurring-share reminders (v8) and, on
// Monday mornings, a weekly summary, by email (users who turned it on) and Web Push (devices that
// turned it on in Settings). Nothing
// goes out in a user's quiet hours; anything due waits for the next run outside them.
// notification_log stops repeats: each reminder is claimed once, then sent on every channel.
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
  recap,
  recapPeriod,
  recapPush,
  recapsDue,
  billPush,
  billsDueOn,
  cardPush,
  cardReminders,
  channels,
  cycleOf,
  isQuiet,
  latePush,
  lateReminders,
  localParts,
  money,
  inTodaysBase,
  safeNow,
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

const env = (k: string) => Deno.env.get(k) ?? "";
const emailReady = !!(env("RESEND_API_KEY") && env("EMAIL_FROM") && env("EMAIL_TOKEN_SECRET"));
const pushReady = !!(env("VAPID_PUBLIC_KEY") && env("VAPID_PRIVATE_KEY") && env("VAPID_SUBJECT"));
if (pushReady) webpush.setVapidDetails(env("VAPID_SUBJECT"), env("VAPID_PUBLIC_KEY"), env("VAPID_PRIVATE_KEY"));

type Sub = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string };
type Message = { title: string; body: string; url: string; tag: string; actions?: { action: string; title: string }[] };

type Email = { subject: string; html: string; text: string };
async function sendEmail(to: string, email: Email, headers?: Record<string, string>) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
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

Deno.serve(async (req) => {
  if (!env("CRON_SECRET") || req.headers.get("x-cron-secret") !== env("CRON_SECRET")) {
    return new Response("Forbidden", { status: 403 });
  }
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false },
  });

  const devices = new Map<string, Sub[]>();
  if (pushReady) {
    const { data, error } = await db.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth");
    if (error) return Response.json({ error: error.message }, { status: 500 });
    for (const s of data ?? []) devices.set(s.user_id, [...(devices.get(s.user_id) ?? []), s]);
  }
  // shortcut: the user id list grows with every push user; page through users past a few thousand.
  const filters = emailReady ? ["email_notifications.eq.true", "weekly_summary.eq.true", "recaps.eq.true"] : [];
  if (devices.size) filters.push(`user_id.in.(${[...devices.keys()].join(",")})`);
  if (!filters.length) return Response.json({ sent: 0, failed: 0 });

  const { data: people, error } = await db
    .from("user_settings")
    .select(
      // The plan columns and history feed the weekly summary's safe to spend (same maths as the Dashboard).
      "user_id, currency, email_notifications, weekly_summary, notify_due, push_bills, push_weekly, bill_reminder_days, quiet_hours_on, quiet_from, quiet_to, timezone, take_home_pay, savings_pct, savings_amount, month_start_day, push_cards, push_category_alerts, category_alert_pct, category_alert_min, recaps, week_start, plan_changes(field, from_value, to_value, applies, effective_from, superseded_at, created_at)",
    )
    .or(filters.join(","));
  if (error) return Response.json({ error: error.message }, { status: 500 });

  // Sends to every device; a device the push service reports gone (404/410) is deleted.
  const push = async (subs: Sub[], msg: Message) => {
    let ok = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(msg),
          { TTL: 60 * 60 * 24 },
        );
        ok++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) await db.from("push_subscriptions").delete().eq("id", s.id);
        else throw e;
      }
    }
    return ok;
  };

  const now = new Date();
  let sent = 0,
    failed = 0;
  for (const s of people ?? []) {
    try {
      const local = localParts(now, s.timezone);
      if (isQuiet(local.hour, s)) continue;
      const subs = devices.get(s.user_id) ?? [];
      const on = channels(s, { emailReady, pushReady, devices: subs.length });
      let to = "";
      if (on.bills.email || on.weekly.email || on.recap.email) {
        const { data: user } = await db.auth.admin.getUserById(s.user_id);
        to = user?.user?.email ?? "";
      }
      // The email settings links in this person's optional emails.
      const token = to ? await emailToken(s.user_id, env("EMAIL_TOKEN_SECRET")) : "";
      const optional = (pref: "bills" | "weekly" | "recaps") => {
        const links = unsubscribeLinks(app(), token, pref);
        return { links, headers: unsubscribeHeaders(links) };
      };
      // Claims a log row first: a second run (or a retry) can't send the same reminder again.
      const claim = async (kind: string, ref: string) =>
        (await db.from("notification_log").insert({ user_id: s.user_id, kind, ref }).select()).error === null;

      const billEmail = on.bills.email && !!to;
      if (billEmail || on.bills.push) {
        const days = s.bill_reminder_days;
        const due = addDays(local.date, days);
        const [items, cats] = await Promise.all([
          db.from("recurring_items").select("*").eq("user_id", s.user_id),
          db.from("categories").select("*").eq("user_id", s.user_id),
        ]);
        for (const bill of billsDueOn(items.data ?? [], cats.data ?? [], due)) {
          if (!(await claim("bill", bill.ref))) continue;
          if (billEmail) {
            const { links, headers } = optional("bills");
            await sendEmail(
              to,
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
            sent++;
          }
          if (on.bills.push) sent += await push(subs, billPush(bill, days, due, s.currency));
        }
      }

      // Card bills (push only): 3 days before and on each card's due day, for cards with reminders on.
      if (on.cards.push) {
        const { data: cards, error: cardsError } = await db
          .from("credit_cards")
          .select("id, name, statement_day, due_day, opening_balance, reminders, archived_at")
          .eq("user_id", s.user_id)
          .is("archived_at", null)
          .eq("reminders", true);
        if (cardsError) throw cardsError;
        if (cards?.length) {
          const [entries, items, cats] = await Promise.all([
            db
              .from("transactions")
              .select("type, amount, date, payment_method, card_id, base_currency")
              .eq("user_id", s.user_id)
              .in(
                "card_id",
                cards.map((c) => c.id),
              ),
            db.from("recurring_items").select("original_currency, fx_rate, fx_date").eq("user_id", s.user_id),
            db.from("categories").select("original_currency, fx_rate, fx_date").eq("user_id", s.user_id),
          ]);
          if (entries.error) throw entries.error;
          const inBase = inTodaysBase(entries.data ?? [], s.currency, [...(cats.data ?? []), ...(items.data ?? [])]);
          for (const r of cardReminders(cards, inBase, local.date)) {
            if (await claim("bill", r.ref)) sent += await push(subs, cardPush(r, s.currency));
          }
        }
      }

      // Late recurring shares (v8): 7 days after a share was added, then monthly until it's paid.
      // Same switches as bill reminders. One message per run, for the oldest, like the People tile.
      const lateEmail = on.bills.email && !!to;
      if (lateEmail || on.bills.push) {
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
          const { data: txs, error: txError } = await db
            .from("transactions")
            .select("*")
            .eq("user_id", s.user_id)
            .in("type", ["expense", "repayment", "settlement"]);
          if (txError) throw txError;
          const late = lateReminders(txs ?? [], local.date);
          let fresh = 0;
          for (const r of late) if (await claim("bill", r.ref)) fresh++;
          if (fresh) {
            const msg = latePush(
              late.map((r) => r.item),
              s.currency,
            );
            if (lateEmail) {
              const { links, headers } = optional("bills");
              await sendEmail(
                to,
                lateEmail({ app: app(), links, title: msg.title, body: msg.body, url: msg.url }),
                headers,
              );
              sent++;
            }
            if (on.bills.push) sent += await push(subs, msg);
          }
        }
      }

      const weeklyEmail = on.weekly.email && !!to;
      if ((weeklyEmail || on.weekly.push) && local.weekday === 1 && local.hour >= WEEKLY_HOUR) {
        if (await claim("weekly", local.date)) {
          // A cycle is at most about two months (pay-day changes), so this covers it, the cycle
          // before (whose changes since its payday count here) and last week.
          const [cats, items, txs, trips, tripTx, paydays] = await Promise.all([
            db.from("categories").select("*").eq("user_id", s.user_id),
            db.from("recurring_items").select("*").eq("user_id", s.user_id),
            db.from("transactions").select("*").eq("user_id", s.user_id).gte("date", addDays(local.date, -140)),
            // Safe-to-spend trips and all their expenses, older bookings too (the trip hold, v7).
            db
              .from("trips")
              .select("id, start_date, fund, trip_limit, ended_at")
              .eq("user_id", s.user_id)
              .eq("fund", "safe"),
            db
              .from("transactions")
              .select("*")
              .eq("user_id", s.user_id)
              .eq("type", "expense")
              .not("trip_id", "is", null),
            db
              .from("cycle_rollovers")
              .select("cycle_end, entries")
              .eq("user_id", s.user_id)
              .order("cycle_end", { ascending: false })
              .limit(2),
          ]);
          const failedRead = [cats, items, txs, trips, tripTx, paydays].find((r) => r.error);
          if (failedRead) throw failedRead.error;
          // Entries from before a base switch, in today's base.
          const entries = inTodaysBase(withTripEntries(txs.data ?? [], tripTx.data ?? []), s.currency, [
            ...(cats.data ?? []),
            ...(items.data ?? []),
          ]);
          const spent = entries.filter(
            (t) => t.type === "expense" && t.date >= addDays(local.date, -7) && t.date < local.date,
          );
          const total = spent.reduce((a, t) => a + Number(t.amount), 0);
          const count = spent.length;
          if (weeklyEmail) {
            const { links, headers } = optional("weekly");
            await sendEmail(to, weeklyEmail({ app: app(), links, spent: money(total, s.currency), count }), headers);
            sent++;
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
              earlierAtPayday: snapshot
                ? inTodaysBase(snapshot, s.currency, [...(cats.data ?? []), ...(items.data ?? [])])
                : null,
            });
            sent += await push(subs, weeklyPush(total, cycle.safe, cycle.cycleEnd, s.currency));
          }
        }
      }

      // Category alerts (v10): checked once a day from ALERT_HOUR; each category alerts once a cycle.
      if (on.category.push && local.hour >= ALERT_HOUR && (await claim("bill", `category-check:${local.date}`))) {
        // Up to 3 earlier cycles of history; a cycle is at most about two months (pay-day changes).
        const [cats, items, txs] = await Promise.all([
          db.from("categories").select("*").eq("user_id", s.user_id),
          db.from("recurring_items").select("*").eq("user_id", s.user_id),
          db.from("transactions").select("*").eq("user_id", s.user_id).gte("date", addDays(local.date, -240)),
        ]);
        const failedRead = [cats, items, txs].find((r) => r.error);
        if (failedRead) throw failedRead.error;
        const { cycleStart, day, alerts } = categoryAlerts({
          transactions: inTodaysBase(txs.data ?? [], s.currency, [...(cats.data ?? []), ...(items.data ?? [])]),
          categories: cats.data ?? [],
          settings: s,
          today: local.date,
          thresholdPct: s.category_alert_pct ?? 40,
          minAmount: Number(s.category_alert_min ?? 50000),
        });
        for (const a of alerts) {
          if (await claim("bill", `category:${cycleStart}:${a.categoryId}`))
            sent += await push(subs, categoryPush(a, day, s.currency));
        }
      }

      // Recaps (v10): the cycle that just ended and, in early January, the year before.
      const recapEmail = on.recap.email && !!to;
      if ((recapEmail || on.recap.push) && local.hour >= WEEKLY_HOUR) {
        for (const key of recapsDue(s, local.date)) {
          const period = recapPeriod(key, s);
          if (!period || !(await claim("bill", `recap:${key}`))) continue;
          const [cats, items, txs, goals, contributions, trips] = await Promise.all([
            db.from("categories").select("*").eq("user_id", s.user_id),
            db.from("recurring_items").select("*").eq("user_id", s.user_id),
            db
              .from("transactions")
              .select("*")
              .eq("user_id", s.user_id)
              .gte("date", addDays(period.previous.start, -62)),
            db
              .from("savings_goals")
              .select("id, name, target_amount, saved_before, parent_id")
              .eq("user_id", s.user_id),
            db.from("goal_contributions").select("goal_id, amount, date").eq("user_id", s.user_id),
            db.from("trips").select("id, name, start_date").eq("user_id", s.user_id),
          ]);
          const failedRead = [cats, items, txs, goals, contributions, trips].find((r) => r.error);
          if (failedRead) throw failedRead.error;
          const r = recap({
            period,
            transactions: inTodaysBase(txs.data ?? [], s.currency, [...(cats.data ?? []), ...(items.data ?? [])]),
            categories: cats.data ?? [],
            settings: s,
            today: local.date,
            goals: goals.data ?? [],
            contributions: contributions.data ?? [],
            trips: trips.data ?? [],
          });
          // Nothing logged in the period: no recap.
          if (!r.income && !r.spent && !r.saved) continue;
          const msg = recapPush(r, s.currency);
          if (recapEmail) {
            const { links, headers } = optional("recaps");
            await sendEmail(
              to,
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
            sent++;
          }
          if (on.recap.push) sent += await push(subs, msg);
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
    const { data: stale, error: staleError } = await db
      .from("user_settings")
      .select("user_id, policy_version, policy_accepted_at, quiet_hours_on, quiet_from, quiet_to, timezone")
      .or(`policy_version.is.null,policy_version.lt.${POLICY_VERSION}`);
    if (staleError) failed++;
    for (const p of stale ?? []) {
      try {
        if (isQuiet(localParts(now, p.timezone).hour, p)) continue;
        const acceptedOn = p.policy_accepted_at ? String(p.policy_accepted_at).slice(0, 10) : null;
        if (!needsPolicyNotice({ policyVersion: p.policy_version, acceptedOn })) continue;
        const claimed = await db
          .from("notification_log")
          .insert({ user_id: p.user_id, kind: "account", ref: `policy:${POLICY_VERSION}` })
          .select();
        if (claimed.error) continue;
        const { data: user } = await db.auth.admin.getUserById(p.user_id);
        if (!user?.user?.email) continue;
        await sendEmail(
          user.user.email,
          policyEmail({ app: app(), dateLabel: dayLabel(POLICY_VERSION, true), points: POLICY_POINTS }),
        );
        sent++;
      } catch (e) {
        failed++;
        console.error(
          JSON.stringify({ level: "error", event: "policy_email_failed", message: String(e).slice(0, 200) }),
        );
      }
    }
  }
  return Response.json({ sent, failed });
});
