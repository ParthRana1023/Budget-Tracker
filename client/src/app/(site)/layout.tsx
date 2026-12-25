import { headers } from "next/headers";
import CookieBanner from "@/components/CookieBanner";
import ConsentedAnalytics from "@/components/ConsentedAnalytics";
import AppHeader from "@/components/AppHeader";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import { getHeaderAccount } from "@/utils/headerAccount";

// Doc pages (design handoff v11): About, What's new, FAQ, Help, Contact and the legal pages.
// Open to everyone; signed in, they get the app's navbar (the five pills and the account menu),
// wrapped the way the signed-in landing page wraps it.
export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const account = await getHeaderAccount();
  const measure = !account && process.env.VERCEL_ENV === "production" && (await headers()).get("sec-gpc") !== "1";
  return (
    <div className="flex min-h-screen flex-col bg-bg text-ink">
      {account ? (
        <div className="sticky top-0 z-50 bg-bg">
          <div className="mx-auto w-full max-w-[1200px] px-6 pt-[18px] max-[480px]:px-4">
            <AppHeader account={account} inAccount />
          </div>
        </div>
      ) : (
        <SiteHeader />
      )}
      {children}
      <SiteFooter />
      <CookieBanner />
      {measure && <ConsentedAnalytics />}
    </div>
  );
}
