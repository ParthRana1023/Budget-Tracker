import { redirect } from "next/navigation";
import TeenClient, { type TeenData, type TeenProfile } from "@/components/family/TeenClient";
import { createClient } from "@/utils/supabase/server";

export default async function TeenPage() {
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data, error } = await db.rpc("get_my_supervision");
  if (error) throw new Error("Could not load the supervised account.");
  const profile = data as TeenProfile | null;
  if (!profile || profile.status === "adult") redirect("/dashboard");

  let budget: TeenData | undefined;
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata", dateStyle: "short" }).format(new Date());
  if (profile.status === "supervised") {
    const [entries, categories, goals, contributions, investments, drafts, totals] = await Promise.all([
      db
        .from("transactions")
        .select("id,type,amount,date,category_id,payment_method,note,source,payee")
        .eq("user_id", user.id)
        .order("date", { ascending: false })
        .limit(100),
      db.from("categories").select("id,name,monthly_limit").eq("user_id", user.id).eq("is_active", true).order("name"),
      db.from("savings_goals").select("id,name,target_amount").eq("user_id", user.id).order("name"),
      db.from("goal_contributions").select("goal_id,amount").eq("user_id", user.id),
      db.from("investments").select("id,kind,name,amount").eq("user_id", user.id).order("name"),
      db
        .from("bank_drafts")
        .select("id,kind,amount,currency,payee,sms_date")
        .eq("user_id", user.id)
        .eq("status", "new")
        .order("sms_date", { ascending: false }),
      db.rpc("my_supervised_month_totals"),
    ]);
    if ([entries, categories, goals, contributions, investments, drafts, totals].some((result) => result.error))
      throw new Error("Could not load the teen budget.");
    budget = {
      entries: entries.data ?? [],
      categories: categories.data ?? [],
      goals: goals.data ?? [],
      contributions: contributions.data ?? [],
      investments: investments.data ?? [],
      drafts: drafts.data ?? [],
      totals: totals.data ?? [],
    };
  }
  return <TeenClient profile={profile} today={today} budget={budget} userId={user.id} />;
}
