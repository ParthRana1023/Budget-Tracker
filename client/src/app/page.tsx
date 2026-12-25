import { headers } from "next/headers";
import Landing from "@/components/Landing";
import ConsentedAnalytics from "@/components/ConsentedAnalytics";
import { getHeaderAccount } from "@/utils/headerAccount";

// Signed in, the landing page shows the app's navbar and "Open dashboard" (handoff v7).
export default async function Home() {
  const account = await getHeaderAccount();
  const measure = !account && process.env.VERCEL_ENV === "production" && (await headers()).get("sec-gpc") !== "1";
  return (
    <>
      <Landing account={account} />
      {measure && <ConsentedAnalytics />}
    </>
  );
}
