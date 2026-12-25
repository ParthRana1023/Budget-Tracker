import { createClient } from "@/utils/supabase/server";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const imageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

export async function GET() {
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return new Response(null, { status: 401, headers });

  const { data, error } = await db.from("user_settings").select("avatar_url").eq("user_id", user.id).maybeSingle();
  if (error) return new Response(null, { status: 503, headers });

  // Accept the old reference during the rollout without making a request to that URL.
  const legacyPrefix = `${process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "")}/storage/v1/object/public/avatars/`;
  const ref = data?.avatar_url as string | null | undefined;
  const path = ref?.startsWith(legacyPrefix) ? ref.slice(legacyPrefix.length) : ref;
  const [owner, file, extra] = path?.split("/") ?? [];
  if (!path || owner !== user.id || extra !== undefined || !/^[\w-]+\.(png|jpg|jpeg|webp)$/i.test(file ?? "")) {
    return new Response(null, { status: 404, headers });
  }

  const { data: photo } = await db.storage.from("avatars").download(path);
  if (!photo || !imageTypes.has(photo.type)) return new Response(null, { status: 404, headers });
  return new Response(photo, { headers: { ...headers, "Content-Type": photo.type } });
}
