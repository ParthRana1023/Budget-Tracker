import { redirect } from "next/navigation";
import AppHeader from "@/components/AppHeader";
import BottomNav from "@/components/BottomNav";
import FamilyClient, { type Family } from "@/components/family/FamilyClient";
import FamilySupervision, { type GuardianRequest, type Supervision } from "@/components/family/FamilySupervision";
import { localSupervisedEnrollment } from "@/lib/localSupervision";
import { createClient } from "@/utils/supabase/server";

export default async function FamilyPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata", dateStyle: "short" }).format(new Date());
  const requested = (await searchParams).month;
  const month =
    requested && /^20\d\d-(0[1-9]|1[0-2])$/.test(requested) && requested <= today.slice(0, 7)
      ? requested
      : today.slice(0, 7);
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
  const [families, settings, supervision, requests] = await Promise.all([
    supabase.rpc("get_my_families"),
    supabase.from("user_settings").select("display_name,avatar_url,color_palette").eq("user_id", user.id).maybeSingle(),
    supabase.rpc("get_family_supervision", { p_from: `${month}-01`, p_to: end }),
    supabase.rpc("get_my_guardian_requests"),
  ]);
  const account = {
    name: settings.data?.display_name ?? null,
    email: user.email ?? "",
    avatarUrl: settings.data?.avatar_url ? "/api/account/avatar" : null,
    verified: Boolean(user.email_confirmed_at),
    palette: settings.data?.color_palette,
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-[1440px] flex-col px-4 sm:px-6">
      <AppHeader account={account} current="family" />
      <main className="mx-auto w-full max-w-3xl flex-1 py-6 sm:py-10">
        <h1 className="font-serif text-5xl font-normal">Family</h1>
        <p className="mt-2 text-sm text-ink-2">Invite family members. Everyone’s budget stays private.</p>
        {families.error ? (
          <p role="alert" className="mt-6 rounded-2xl border border-line bg-tile p-5 text-sm text-ink-2">
            Could not load Family. Try refreshing the page.
          </p>
        ) : (
          <>
            <FamilyClient families={(families.data ?? []) as Family[]} />
            {supervision.error || requests.error ? (
              <p role="alert" className="mt-6 text-sm text-ink-2">
                Could not load supervision details.
              </p>
            ) : (
              <FamilySupervision
                families={(families.data ?? []) as Family[]}
                teens={(supervision.data ?? []) as Supervision[]}
                requests={(requests.data ?? []) as GuardianRequest[]}
                month={month}
                today={today}
                testEnabled={localSupervisedEnrollment()}
              />
            )}
          </>
        )}
      </main>
      <BottomNav current="more" />
    </div>
  );
}
