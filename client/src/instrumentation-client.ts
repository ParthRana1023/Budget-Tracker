import { initBotId } from "botid/client/core";
import { botProtectionEnabled, protectedBrowserPosts } from "@/lib/botProtection";

if (botProtectionEnabled) {
  initBotId({
    protect: protectedBrowserPosts.map((path) => ({ path, method: "POST", advancedOptions: { checkLevel: "basic" } })),
  });
}
