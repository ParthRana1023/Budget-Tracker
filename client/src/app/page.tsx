import Landing from "@/components/Landing";
import { getHeaderAccount } from "@/utils/headerAccount";

// Signed in, the landing page shows the app's navbar and "Open dashboard" (handoff v7).
export default async function Home() {
  return <Landing account={await getHeaderAccount()} />;
}
