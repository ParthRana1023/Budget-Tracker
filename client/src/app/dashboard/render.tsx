import { createClient } from "@/utils/supabase/server";
import { errorFields, log } from "@/lib/log.mjs";
import { fetchAllTransactions, SETTINGS_SELECT } from "@/lib/settings.mjs";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import DashboardClient, { type View } from "@/components/DashboardClient";
import { viewParam } from "@/components/shellView";
import { GOOGLE_AVATAR_OFFER, googleAvatarUrl } from "@/utils/googleAvatar";
import { localSupervisedEnrollment } from "@/lib/localSupervision";
import type { User } from "@supabase/supabase-js";

export type DashboardPageProps = { searchParams: Promise<{ [key: string]: string | string[] | undefined }> };

/**
 * Loads everything the Dashboard shows. /dashboard, the shell views and the phone pages (/ledger,
 * /more, /bills, /budgets, /goals) all render it; `page` picks which one opens.
 */
export async function renderDashboard(
  { searchParams }: DashboardPageProps,
  page?: View,
  account?: { supabase: Awaited<ReturnType<typeof createClient>>; user: User },
) {
  const { view, add } = await searchParams;
  const supabase = account?.supabase ?? (await createClient());
  const user = account?.user ?? (await supabase.auth.getUser()).data.user;

  if (!user) {
    redirect("/login");
  }

  // Fetch user settings
  const { data: settings, error: settingsError } = await supabase
    .from("user_settings")
    .select(SETTINGS_SELECT)
    .eq("user_id", user.id)
    .maybeSingle();
  if (settingsError) throw new Error(`Could not load your settings: ${settingsError.message}`);

  // New accounts set up their salary, savings, bills and categories first.
  if (settings && !settings.onboarded_at) redirect("/onboarding");

  // Every read at once. Transactions come page by page: the ledger shows the whole history and the
  // API returns at most 1000 rows a request. No starter goal: the dashboard shows what the user set up.
  const [
    cats,
    txns,
    goals,
    contribs,
    recurring,
    cardRows,
    inv,
    interest,
    trips,
    values,
    people,
    debts,
    payments,
    nwMonths,
    cycleLimits,
    dismissals,
  ] = await Promise.all([
    supabase.from("categories").select("*").eq("user_id", user.id).order("name", { ascending: true }),
    fetchAllTransactions(supabase),
    supabase.from("savings_goals").select("*").eq("user_id", user.id),
    supabase.from("goal_contributions").select("id, goal_id, amount, date, transaction_id").eq("user_id", user.id),
    supabase.from("recurring_items").select("*").eq("user_id", user.id),
    supabase.from("credit_cards").select("*").eq("user_id", user.id).order("created_at"),
    supabase.from("investments").select("*").eq("user_id", user.id).order("start_date"),
    supabase.from("investment_interest").select("id, investment_id, amount, date, kept").eq("user_id", user.id),
    supabase.from("trips").select("*").eq("user_id", user.id).order("start_date"),
    supabase.from("investment_values").select("id, investment_id, date, value").eq("user_id", user.id),
    supabase.from("people").select("id, name, note, kept_apart").eq("user_id", user.id).order("name"),
    supabase.from("debts").select("*").eq("user_id", user.id).order("start_date"),
    supabase.from("debt_payments").select("*").eq("user_id", user.id).order("date"),
    supabase.from("net_worth_months").select("*").eq("user_id", user.id).order("month"),
    supabase.from("category_cycle_limits").select("category_id, cycle_start, monthly_limit").eq("user_id", user.id),
    supabase.from("forecast_dismissals").select("kind, ref, dismissed_on, score").eq("user_id", user.id),
  ]);
  if (cats.error) throw new Error(`Could not load your categories: ${cats.error.message}`);
  if (txns.error) throw new Error(`Could not load your transactions: ${txns.error.message}`);
  if (goals.error) throw new Error(`Could not load your savings goals: ${goals.error.message}`);
  if (contribs.error) throw new Error(`Could not load your savings contributions: ${contribs.error.message}`);
  if (recurring.error) throw new Error(`Could not load your recurring items: ${recurring.error.message}`);
  if (cardRows.error) throw new Error(`Could not load your cards: ${cardRows.error.message}`);
  if (inv.error) throw new Error(`Could not load your investments: ${inv.error.message}`);
  if (interest.error) throw new Error(`Could not load your investment interest: ${interest.error.message}`);
  if (trips.error) throw new Error(`Could not load your trips: ${trips.error.message}`);
  if (values.error) throw new Error(`Could not load your investment values: ${values.error.message}`);
  if (people.error) throw new Error(`Could not load your people: ${people.error.message}`);
  if (debts.error) throw new Error(`Could not load your loans: ${debts.error.message}`);
  if (payments.error) throw new Error(`Could not load your loan payments: ${payments.error.message}`);
  if (nwMonths.error) throw new Error(`Could not load your net worth months: ${nwMonths.error.message}`);
  if (cycleLimits.error) throw new Error(`Could not load your one-cycle limits: ${cycleLimits.error.message}`);
  if (dismissals.error) throw new Error(`Could not load your forecast dismissals: ${dismissals.error.message}`);
  let categories = cats.data;
  const transactions = txns.data,
    savingsGoals = goals.data,
    contributions = contribs.data,
    recurringItems = recurring.data,
    cards = cardRows.data;

  // A user with no categories at all gets the starter set from ensure_starter_categories()
  // (in the full setup SQL). Limits start at 0 = "no limit set".
  if (!categories || categories.length === 0) {
    const { error: rpcError } = await supabase.rpc("ensure_starter_categories");
    if (rpcError) throw new Error(`Could not create starter categories: ${rpcError.message}`);
    const { data: seeded, error: seededError } = await supabase
      .from("categories")
      .select("*")
      .eq("user_id", user.id)
      .order("name", { ascending: true });
    if (seededError) throw new Error(`Could not load starter categories: ${seededError.message}`);
    if (seeded) categories = seeded;
  }

  return (
    <DashboardClient
      initialUser={{ id: user.id, email: user.email, verified: !!user.email_confirmed_at }}
      initialSettings={settings}
      initialCategories={(categories || []) as any}
      initialTransactions={(transactions || []) as any}
      initialSavingsGoals={savingsGoals || []}
      initialContributions={contributions || []}
      initialRecurringItems={recurringItems || []}
      initialCards={cards || []}
      initialInvestments={(inv.data || []) as any}
      initialInterest={(interest.data || []) as any}
      initialTrips={(trips.data || []) as any}
      initialValues={(values.data || []) as any}
      initialPeople={(people.data || []) as any}
      initialDebts={(debts.data || []) as any}
      initialDebtPayments={(payments.data || []) as any}
      initialNetWorthMonths={(nwMonths.data || []) as any}
      initialCycleLimits={cycleLimits.data ?? []}
      initialForecastDismissals={dismissals.data ?? []}
      initialView={page ?? viewParam(view)}
      initialAdd={add === "expense"}
      teenInvitesEnabled={localSupervisedEnrollment()}
      googleAvatarOffer={
        !settings?.avatar_url &&
        (await cookies()).get(GOOGLE_AVATAR_OFFER)?.value === user.id &&
        Boolean(googleAvatarUrl(user.identities))
      }
    />
  );
}
