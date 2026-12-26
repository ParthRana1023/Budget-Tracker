import { redirect } from "next/navigation";
import Link from "next/link";
import { renderDashboard, type DashboardPageProps } from "../dashboard/render";
import type { TeenProfile } from "@/components/family/TeenClient";
import { createClient } from "@/utils/supabase/server";

export default async function FamilyPage(props: DashboardPageProps) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: supervisionProfile, error: supervisionError } = await supabase.rpc("get_my_supervision");
  if (supervisionError) throw new Error("Could not load your Family access.");
  const profile = supervisionProfile as TeenProfile | null;
  if (profile && profile.status !== "adult") {
    if (profile.status !== "supervised") redirect("/teen");
    return (
      <main className="mx-auto w-full max-w-[1240px] space-y-5 px-6 py-7 max-[480px]:px-3.5">
        <Link href="/teen" className="inline-flex min-h-11 items-center text-sm font-semibold text-lime-text underline">
          Back to your budget
        </Link>
        <h1 className="font-serif text-5xl">Family</h1>
        <section className="rounded-2xl border border-line bg-tile p-5">
          {profile.familyName && <h2 className="font-serif text-3xl">{profile.familyName}</h2>}
          <h3 className="mt-3 font-semibold">Your guardians</h3>
          <ul className="mt-2 list-inside list-disc text-sm text-ink-2">
            {profile.guardians.map((guardian, index) => (
              <li key={index}>{guardian}</li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-ink-2">
            Your guardians can see your spending totals by category and your allowance history.
          </p>
        </section>
      </main>
    );
  }

  return renderDashboard(props, "family", { supabase, user });
}
