// Hourly payday job (Supabase Edge Function, Deno), called by pg_cron (server/supabase/cron/cycle-rollover.sql).
// For each set-up user whose cycle has just ended (in their timezone), places the old cycle's leftover
// as their review chose, or holds it for an explicit review on the dashboard.
//
// Secrets: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (set by Supabase), CRON_SECRET (same value as
// in the cron job; shared with send-notifications).

import { createClient } from "jsr:@supabase/supabase-js@2";
import { addDays, cycleOf, fetchAll, inTodaysBase, localParts, withTripEntries } from "../send-notifications/logic.mjs";
import { cycleRates } from "../_shared/budget-fx.mjs";
import { endedCycle, planRollover } from "./logic.mjs";
import { cycleBefore } from "../_shared/budget/rollover.mjs";

const env = (k: string) => Deno.env.get(k) ?? "";

Deno.serve(async (req) => {
  if (!env("CRON_SECRET") || req.headers.get("x-cron-secret") !== env("CRON_SECRET")) {
    return new Response("Forbidden", { status: 403 });
  }
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false },
  });

  // Every read pages past the API's 1000-row limit (fetchAll), which otherwise drops rows silently:
  // a cut-off read would write a wrong carry-over for good.
  // shortcut: one pass over every set-up user each hour; split into batches past ~10k users.
  const { data: people, error } = await fetchAll(() =>
    db
      .from("user_settings")
      .select(
        "user_id, currency, timezone, onboarded_at, take_home_pay, savings_pct, savings_amount, month_start_day, plan_changes(field, from_value, to_value, to_text, applies, effective_from, superseded_at, created_at)",
      )
      .not("onboarded_at", "is", null)
      .order("user_id"),
  );
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const now = new Date();
  let applied = 0,
    failed = 0;
  for (const s of people) {
    try {
      const done = await db
        .from("cycle_rollovers")
        .select("cycle_end")
        .eq("user_id", s.user_id)
        .order("cycle_end", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (done.error) throw done.error;
      const today = localParts(now, s.timezone).date;
      const period = endedCycle(s, today, done.data?.cycle_end, localParts(new Date(s.onboarded_at), s.timezone).date);
      if (!period) continue;

      // Early pay (counts_from) and carry are dated up to 6 days before a cycle. The cycle before
      // this one is read too, with its payday snapshot: what changed in it since moves this leftover.
      const earlier = cycleBefore(period, s);
      const [cats, items, cards, txs, trips, tripTx, reviews, goals, contribs, earlierPayday] = await Promise.all([
        db.from("categories").select("*").eq("user_id", s.user_id),
        db.from("recurring_items").select("*").eq("user_id", s.user_id),
        db.from("credit_cards").select("*").eq("user_id", s.user_id),
        fetchAll(() =>
          db
            .from("transactions")
            .select("*")
            .eq("user_id", s.user_id)
            .or(`date.gte.${addDays(earlier.startStr, -6)},counts_from.gte.${earlier.startStr},card_id.not.is.null`)
            .lte("date", period.endStr)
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
        db.from("cycle_reviews").select("cycle_end, rule, limits, allocation_chosen").eq("user_id", s.user_id),
        db
          .from("savings_goals")
          .select("id, target_amount, saved_before, parent_id, original_currency, fx_rate, fx_date")
          .eq("user_id", s.user_id),
        fetchAll(() => db.from("goal_contributions").select("goal_id, amount").eq("user_id", s.user_id).order("id")),
        db
          .from("cycle_rollovers")
          .select("entries")
          .eq("user_id", s.user_id)
          .eq("cycle_end", earlier.endStr)
          .maybeSingle(),
      ]);
      const failedRead = [cats, items, cards, txs, trips, tripTx, reviews, goals, contribs, earlierPayday].find(
        (r) => r.error,
      );
      if (failedRead) throw failedRead.error;

      // Entries from before a base switch, in today's base.
      const priced = [...(cats.data ?? []), ...(items.data ?? []), ...(goals.data ?? [])];
      const snapshot = earlierPayday.data?.entries;
      const entries = withTripEntries(txs.data ?? [], tripTx.data ?? []);
      const resolveRates = cycleRates(db, s.currency, cycleOf(s, today).startStr, s.plan_changes);
      const rates = await resolveRates([...entries, ...(snapshot ?? [])], priced);
      const plan = planRollover({
        settings: s,
        period,
        categories: cats.data ?? [],
        recurringItems: items.data ?? [],
        cards: cards.data ?? [],
        transactions: inTodaysBase(entries, s.currency, rates),
        trips: trips.data ?? [],
        earlierAtPayday: snapshot ? inTodaysBase(snapshot, s.currency, rates) : null,
        reviews: reviews.data ?? [],
        goals: goals.data ?? [],
        contributions: contribs.data ?? [],
      });
      const { error: rpcError } =
        plan.source === "pending"
          ? await db.rpc("hold_cycle_leftover", {
              p_user: s.user_id,
              p_cycle_end: plan.cycleEnd,
              p_leftover: plan.leftover,
              p_currency: s.currency,
              p_limits: plan.limits,
            })
          : await db.rpc("apply_cycle_rollover", {
              p_user: s.user_id,
              p_cycle_end: plan.cycleEnd,
              p_leftover: plan.leftover,
              p_carried: plan.carried,
              p_saved: plan.saved,
              p_goals: plan.goals,
              p_rule_source: plan.source,
              p_limits: plan.limits,
              p_note: "Leftover from last cycle",
            });
      if (rpcError) throw rpcError;
      applied++;
    } catch (e) {
      // One user's failure doesn't stop the rest; it's retried next hour. No personal data in the log.
      failed++;
      console.error(JSON.stringify({ level: "error", event: "rollover_failed", message: String(e).slice(0, 200) }));
    }
  }
  return Response.json({ applied, failed });
});
