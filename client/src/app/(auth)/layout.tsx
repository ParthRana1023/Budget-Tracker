import SiteHeader from "@/components/SiteHeader";
import DemoSplit from "@/components/DemoSplit";
import Reveal from "@/components/ui/Reveal";
import CountUp from "@/components/ui/CountUp";

/** Sign in / sign up / verify / forgot / reset: form on the left, demo panel on wide screens. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-layout flex min-h-svh w-full flex-col overflow-x-clip">
      <SiteHeader compact />
      <div className="mx-auto grid w-full max-w-[1200px] flex-1 gap-5 px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-6 min-[880px]:grid-cols-2 sm:[@media(min-height:641px)]:pt-3">
        <main className="flex min-w-0 items-center justify-center sm:[@media(min-height:641px)]:py-2">
          <div className="flex w-full max-w-[440px] flex-col gap-1.5 sm:[@media(min-height:641px)]:gap-4">
            {children}
          </div>
        </main>
        <aside className="hidden items-center justify-center rounded-3xl border border-line bg-tile p-[clamp(1.5rem,5svh,3rem)] min-[880px]:flex">
          <Reveal immediate className="flex w-full max-w-[420px] flex-col gap-[clamp(0.75rem,2.5svh,1.375rem)]">
            <span className="eyebrow">What your dashboard opens with</span>
            <span className="tabular font-serif text-[clamp(3.75rem,12svh,6rem)] leading-[.86] tracking-[-0.025em]">
              <CountUp value={16800} />
            </span>
            <span className="font-serif text-[22px] text-pretty text-ink-2">
              That’s{" "}
              <em className="text-ink">
                <CountUp value={1120} /> a day
              </em>
              , after savings, bills and ₹12,900 already spent.
            </span>
            <DemoSplit />
            <p className="m-0 border-t border-line pt-[18px] text-[15px] text-pretty text-ink-2">
              Savings and bills come out first. Everything you spend comes from what’s left.
            </p>
          </Reveal>
        </aside>
      </div>
    </div>
  );
}
