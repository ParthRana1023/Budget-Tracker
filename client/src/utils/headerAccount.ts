import type { HeaderAccount } from "@/components/AppHeader";
import { createClient } from "@/utils/supabase/server";

/** The signed-in account for AppHeader on server-rendered pages (landing, doc pages), or null. */
export async function getHeaderAccount(): Promise<HeaderAccount | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: s } = await supabase
    .from("user_settings")
    .select("display_name, avatar_url")
    .eq("user_id", user.id)
    .maybeSingle();
  return {
    name: s?.display_name ?? null,
    email: user.email ?? "",
    avatarUrl: s?.avatar_url ?? null,
    verified: !!user.email_confirmed_at,
  };
}
