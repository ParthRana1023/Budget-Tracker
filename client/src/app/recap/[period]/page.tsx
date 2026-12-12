import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/utils/supabase/server";
import { StatusShell } from "@/components/StatusPage";
import { fetchAllTransactions, SETTINGS_SELECT } from "@/lib/settings.mjs";
import { baseOn, inTodaysBase, ratesFromRows } from "@/lib/baseSwitch.mjs";
import { formatMoney } from "@/lib/money.mjs";
import { recap, recapPeriod } from "@/lib/recap.mjs";

export const metadata: Metadata = { title: "Recap · SaveFirst" };

const day = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

// Recaps (v10): a finished pay cycle ('cycle-YYYY-MM-DD') or year ('year-YYYY'). The recap push
// and email open this page; Reports lists past ones. Plain cards until the Claude Design pass.
export default async function RecapPage({ params }: { params: Promise<{ period: string }> }) {
  const { period: key } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: settings, error: settingsError } = await supabase
    .from("user_settings")
    .select(SETTINGS_SELECT)
    .eq("user_id", user.id)
    .maybeSingle();
  if (settingsError) throw new Error(`Could not load your settings: ${settingsError.message}`);
  const period = recapPeriod(key, settings);
  if (!period) notFound();

  const [cats, items, goals, contributions, trips, txs] = await Promise.all([
    supabase.from("categories").select("*").eq("user_id", user.id),
    supabase.from("recurring_items").select("*").eq("user_id", user.id),
    supabase.from("savings_goals").select("*").eq("user_id", user.id),
    supabase.from("goal_contributions").select("goal_id, amount, date").eq("user_id", user.id),
    supabase.from("trips").select("id, name, start_date").eq("user_id", user.id),
    fetchAllTransactions(supabase),
  ]);
  const failed = [cats, items, goals, contributions, trips, txs].find((r) => r.error);
  if (failed?.error) throw new Error(`Could not load your recap: ${failed.error.message}`);

  // Entries and goal savings from an older base, in today's base (as Reports).
  const base = settings?.currency ?? "INR";
  const rates = ratesFromRows([...(items.data ?? []), ...(cats.data ?? []), ...(goals.data ?? [])]);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: settings?.timezone || "Asia/Kolkata" }).format(new Date());
  const r = recap({
    period,
    transactions: inTodaysBase(txs.data ?? [], (t: any) => t.base_currency, rates, base),
    categories: cats.data ?? [],
    settings,
    today,
    goals: goals.data ?? [],
    contributions: inTodaysBase(contributions.data ?? [], (c: any) => baseOn(settings, c.date ?? today), rates, base),
    trips: trips.data ?? [],
  });
  const money = (minor: number) => formatMoney(minor, settings?.number_format ?? null, base);

  const cards: [string, string, string?][] = [
    [
      "Saved",
      money(r.saved),
      r.savingsRate != null ? `${r.savingsRate}% of ${money(r.income)} income` : "No income logged",
    ],
  ];
  if (r.vsPrevious != null)
    cards.push([
      r.kind === "year" ? "Against the year before" : "Against the cycle before",
      `${r.vsPrevious.diff >= 0 ? "+" : "−"}${money(Math.abs(r.vsPrevious.diff))}`,
      `${r.vsPrevious.diff >= 0 ? "more" : "less"} ${r.vsPrevious.field}`,
    ]);
  cards.push(["Spent", money(r.spent), "bills, everyday and trips"]);
  if (r.bestWeek) cards.push(["Best week", money(r.bestWeek.spent), `week of ${day(r.bestWeek.start)}`]);
  if (r.topCategoryChange)
    cards.push([
      "Biggest change",
      r.topCategoryChange.name,
      `${r.topCategoryChange.deltaPct >= 0 ? "+" : ""}${r.topCategoryChange.deltaPct}%: ${money(r.topCategoryChange.amount)} against a usual ${money(r.topCategoryChange.usual)}`,
    ]);
  cards.push([
    "No-spend days",
    String(r.noSpendDays),
    `best streak ${r.bestStreak} ${r.bestStreak === 1 ? "day" : "days"}`,
  ]);
  if (r.biggestDay) cards.push(["Biggest day", money(r.biggestDay.spent), day(r.biggestDay.date)]);
  if (r.topPayee)
    cards.push([
      "Top payee",
      r.topPayee.name,
      `${money(r.topPayee.amount)} over ${r.topPayee.count} ${r.topPayee.count === 1 ? "entry" : "entries"}`,
    ]);
  if (r.closestGoal) cards.push(["Closest goal", r.closestGoal.name, `${r.closestGoal.pct}% of the way`]);
  if (r.trips) cards.push(["Trips", r.trips.name, `Your share: ${money(r.trips.share)} of ${money(r.trips.total)}`]);

  return (
    <StatusShell>
      <div data-testid="recap" className="flex w-full max-w-[900px] flex-col gap-6">
        <div className="flex flex-col gap-2">
          <span className="eyebrow">{r.kind === "year" ? "Your year" : "Your cycle"}</span>
          <h1 className="m-0 font-serif text-[clamp(40px,6vw,64px)] leading-[.95] font-normal">{r.label}</h1>
          <span className="text-[14px] text-muted">
            {day(r.start)} – {day(r.end)}
            {r.partial ? " · so far" : ""}
          </span>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-3">
          {cards.map(([label, value, note]) => (
            <div
              key={label}
              data-testid="recap-card"
              className="flex flex-col gap-1 rounded-2xl border border-line p-4"
            >
              <span className="text-[13px] font-semibold text-muted">{label}</span>
              <span className="tabular font-serif text-[28px] leading-tight">{value}</span>
              {note && <span className="text-[13px] text-ink-2">{note}</span>}
            </div>
          ))}
        </div>
        <Link href="/reports" className="text-[14px] font-semibold">
          Back to Reports
        </Link>
      </div>
    </StatusShell>
  );
}
