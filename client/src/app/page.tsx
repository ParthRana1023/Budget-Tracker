import Landing from "@/components/Landing";
import type { HeaderAccount } from "@/components/AppHeader";
import { createClient } from "@/utils/supabase/server";

// Signed in, the landing page shows the app's navbar and "Open dashboard" (handoff v7).
export default async function Home() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  let account: HeaderAccount | null = null;
  if (user) {
    const { data: s } = await supabase
      .from("user_settings")
      .select("display_name, avatar_url")
      .eq("user_id", user.id)
      .maybeSingle();
    account = {
      name: s?.display_name ?? null,
      email: user.email ?? "",
      avatarUrl: s?.avatar_url ?? null,
      verified: !!user.email_confirmed_at,
    };
  }
  return <Landing account={account} />;
}
