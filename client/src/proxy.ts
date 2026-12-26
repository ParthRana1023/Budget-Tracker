import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/utils/supabase/middleware";

/**
 * MAINTENANCE=1 (set in Vercel, then redeploy) serves /maintenance in place of every page with a
 * 503, and a 503 JSON error from every API route, without touching Supabase. Off, /maintenance
 * itself goes home.
 */
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (process.env.MAINTENANCE === "1") {
    const headers = { "retry-after": "300", "cache-control": "no-store" };
    if (path.startsWith("/api/")) {
      return NextResponse.json({ error: { code: "maintenance" } }, { status: 503, headers });
    }
    return NextResponse.rewrite(new URL("/maintenance", request.url), { status: 503, headers });
  }
  if (path === "/maintenance") return NextResponse.redirect(new URL("/", request.url));
  if (path === "/pwa-launch.html") return NextResponse.next();
  return await updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public files (the service worker and manifest must never redirect to /login,
     *   or the browser refuses to register the worker)
     */
    "/((?!_next/static|_next/image|favicon.ico|sw\\.js|startup\\.js|manifest\\.json|robots\\.txt|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
