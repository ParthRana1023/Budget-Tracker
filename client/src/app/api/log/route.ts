import { log } from "@/lib/log.mjs";
import { overLimit } from "@/lib/rateLimit.mjs";

// Browser error reports (lib/log.mjs reportClientError), logged as "browser:<event>". Anyone can
// post here: log.error keeps only allow-listed, scrubbed fields, and the event must be a short name.
const MAX_BYTES = 8_000;
const PER_MINUTE = 30;
const hits = new Map<string, { n: number; at: number }>();

export async function POST(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (overLimit(hits, ip, PER_MINUTE)) return new Response(null, { status: 429 });

  const text = await request.text().catch(() => "");
  if (!text || text.length > MAX_BYTES) return new Response(null, { status: 400 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return new Response(null, { status: 400 });
  const { event, ...fields } = body as Record<string, unknown>;
  const name = typeof event === "string" && /^[\w:.-]{1,64}$/.test(event) ? event : "error";
  log.error(`browser:${name}`, { ...fields, source: "browser" });
  return new Response(null, { status: 204 });
}
