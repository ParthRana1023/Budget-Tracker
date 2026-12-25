export const botProtectionEnabled =
  process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_VERCEL_ENV === "production";

export const protectedBrowserPosts = ["/api/auth/sign-in", "/api/auth/sign-up", "/auth/google-signup", "/api/feedback"];
