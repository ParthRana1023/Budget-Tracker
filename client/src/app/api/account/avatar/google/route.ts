import { type NextRequest, NextResponse } from "next/server";
import { log } from "@/lib/log.mjs";
import { uploadAvatar } from "@/lib/settings.mjs";
import { appUrl } from "@/utils/email";
import { fetchGoogleAvatar, GOOGLE_AVATAR_OFFER, googleAvatarUrl } from "@/utils/googleAvatar";
import { createClient } from "@/utils/supabase/server";

const path = "/api/account/avatar/google";
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest) {
  const reply = (body: { error: string } | { url?: string }, status = 200) =>
    NextResponse.json(body, { status, headers });
  if (request.headers.get("origin") !== new URL(appUrl(request)).origin) {
    return reply({ error: "Open your profile again and try again." }, 403);
  }

  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return reply({ error: "Sign in to use your Google photo." }, 401);
  const { action } = (await request.json().catch(() => null)) ?? {};
  const complete = (url?: string) => {
    const response = reply(url ? { url } : {});
    if (request.cookies.get(GOOGLE_AVATAR_OFFER)?.value === user.id) {
      response.cookies.set(GOOGLE_AVATAR_OFFER, "", { path: "/", maxAge: 0 });
    }
    return response;
  };
  if (action === "dismiss") return complete();
  if (action !== "import" && action !== "use_offer") return reply({ error: "Choose an avatar action." }, 400);

  const photoUrl = googleAvatarUrl(user.identities);
  if (!photoUrl)
    return reply(
      {
        error:
          "Google hasn’t shared a profile photo for this account. Try signing in with Google again or upload a photo.",
      },
      404,
    );
  const photo = await fetchGoogleAvatar(photoUrl).catch(() => null);
  if (!photo) return reply({ error: "We couldn’t load your Google photo. Try again or upload a photo." }, 502);

  const { url, error } = await uploadAvatar(db, user.id, photo, { onlyIfEmpty: action === "use_offer" });
  if (error || !url) {
    log.warn("google_avatar_save_failed", { route: path, code: error?.code });
    return reply({ error: "We couldn’t save your profile photo. Try again." }, 503);
  }
  return complete(url);
}
