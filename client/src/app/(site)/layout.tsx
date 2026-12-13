import CookieBanner from "@/components/CookieBanner";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import { createClient } from "@/utils/supabase/server";

// Doc pages (design handoff v11): About, What's new, FAQ, Help, Contact and the legal pages.
// Open to everyone; a signed-in visitor gets "Open dashboard" in the header.
export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return (
    <div className="flex min-h-screen flex-col bg-bg text-ink">
      <SiteHeader signedIn={!!user} />
      {children}
      <SiteFooter />
      <CookieBanner />
    </div>
  );
}
