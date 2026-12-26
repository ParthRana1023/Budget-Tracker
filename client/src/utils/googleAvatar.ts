import "server-only";
import { AVATAR_MAX_BYTES, AVATAR_TYPES } from "@/lib/settings.mjs";

export const GOOGLE_AVATAR_OFFER = "sf-google-avatar-offer";

type Identity = { provider: string; identity_data?: Record<string, unknown> };

export function googleAvatarUrl(identities: Identity[] = []) {
  for (const identity of identities) {
    if (identity.provider !== "google") continue;
    for (const candidate of [identity.identity_data?.picture, identity.identity_data?.avatar_url]) {
      if (typeof candidate !== "string") continue;
      try {
        const url = new URL(candidate);
        if (
          url.protocol === "https:" &&
          /^lh[3-6]\.googleusercontent\.com$/.test(url.hostname) &&
          !url.port &&
          !url.username &&
          !url.password
        ) {
          return url;
        }
      } catch {
        // Older identities may lack a valid photo URL.
      }
    }
  }
  return null;
}

export async function fetchGoogleAvatar(url: URL) {
  const response = await fetch(url, {
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
    headers: { Accept: AVATAR_TYPES.join(", ") },
  });
  const type = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
  if (!response.body) return null;
  if (
    !response.ok ||
    !AVATAR_TYPES.includes(type) ||
    Number(response.headers.get("content-length")) > AVATAR_MAX_BYTES
  ) {
    await response.body.cancel();
    return null;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > AVATAR_MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(new Uint8Array(value));
    }
  } finally {
    reader.releaseLock();
  }

  const photo = Buffer.concat(chunks);
  const matchesType =
    (type === "image/png" && photo.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") ||
    (type === "image/jpeg" && photo.subarray(0, 3).toString("hex") === "ffd8ff") ||
    (type === "image/webp" && photo.toString("ascii", 0, 4) === "RIFF" && photo.toString("ascii", 8, 12) === "WEBP");
  return matchesType ? new File(chunks, "google-avatar", { type }) : null;
}
