import "server-only";

/** Synthetic verification is available only against a loopback stack. */
export function localSupervisedEnrollment() {
  if (process.env.SAVEFIRST_TEST_SUPERVISION !== "1") return false;
  try {
    const { hostname } = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
  } catch {
    return false;
  }
}
