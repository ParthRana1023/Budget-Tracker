import type { HeaderAccount } from "@/components/AppHeader";
import { createClient } from "@/utils/supabase/server";

/** The signed-in account for AppHeader on server-rendered pages (landing, doc pages), or null. */
export async function getHeaderAccount(): Promise<HeaderAccount | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const settings = await supabase
    .from("user_settings")
    .select("display_name, avatar_url, color_palette")
    .eq("user_id", user.id)
    .maybeSingle();
  const s =
    settings.error?.code === "42703"
      ? (await supabase.from("user_settings").select("display_name, avatar_url").eq("user_id", user.id).maybeSingle())
          .data
      : settings.data;
  return {
    name: s?.display_name ?? null,
    email: user.email ?? "",
    avatarUrl: s?.avatar_url ?? null,
    verified: !!user.email_confirmed_at,
    palette: s && "color_palette" in s ? s.color_palette : undefined,
  };
}
