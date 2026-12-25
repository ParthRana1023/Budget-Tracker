import "server-only";
import { checkBotId } from "botid/server";
import { botProtectionEnabled } from "@/lib/botProtection";

/** A blocked challenge gets 403. Verification outages get a retryable 503. */
export async function botRejectionStatus(): Promise<403 | 503 | null> {
  if (!botProtectionEnabled) return null;
  try {
    return (await checkBotId({ advancedOptions: { checkLevel: "basic" } })).isBot ? 403 : null;
  } catch {
    return 503;
  }
}

export const botRejectionMessage = "We couldn’t verify this browser. Refresh the page and try again.";
