import { redirect } from "next/navigation";
import { createClient } from "@/utils/supabase/server";
import { fetchAllTransactions, SETTINGS_SELECT } from "@/lib/settings.mjs";
import { baseOn, inTodaysBase, ratesFromRows } from "@/lib/baseSwitch.mjs";
import { formatMoney } from "@/lib/money.mjs";

/**
 * What the recap pages need: settings, today in the user's timezone, and entries, goal savings,
 * categories, goals and trips, with amounts from an older base in today's base (as Reports).
 */
export async function loadRecapData() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [settingsRes, cats, items, goals, contributions, trips, txs] = await Promise.all([
    supabase.from("user_settings").select(SETTINGS_SELECT).eq("user_id", user.id).maybeSingle(),
    supabase.from("categories").select("*").eq("user_id", user.id),
    supabase.from("recurring_items").select("*").eq("user_id", user.id),
    supabase.from("savings_goals").select("*").eq("user_id", user.id),
    supabase.from("goal_contributions").select("goal_id, amount, date").eq("user_id", user.id),
    supabase.from("trips").select("id, name, start_date").eq("user_id", user.id),
    fetchAllTransactions(supabase),
  ]);
  const failed = [settingsRes, cats, items, goals, contributions, trips, txs].find((r) => r.error);
  if (failed?.error) throw new Error(`Could not load your recaps: ${failed.error.message}`);

  const settings: any = settingsRes.data;
  const base = settings?.currency ?? "INR";
  const rates = ratesFromRows([...(items.data ?? []), ...(cats.data ?? []), ...(goals.data ?? [])]);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: settings?.timezone || "Asia/Kolkata" }).format(new Date());
  return {
    settings,
    today,
    categories: cats.data ?? [],
    goals: goals.data ?? [],
    trips: trips.data ?? [],
    transactions: inTodaysBase(txs.data ?? [], (t: any) => t.base_currency, rates, base),
    contributions: inTodaysBase(contributions.data ?? [], (c: any) => baseOn(settings, c.date ?? today), rates, base),
    money: (minor: number) => formatMoney(minor, settings?.number_format ?? null, base),
  };
}
