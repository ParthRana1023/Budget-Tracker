import SiteHeader from "@/components/SiteHeader";
import SafeToSpendExample from "@/components/SafeToSpendExample";
import { ExampleMoneyProvider } from "@/components/site/ExampleMoney";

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
        <aside className="hidden min-w-0 items-center min-[880px]:flex">
          <ExampleMoneyProvider>
            <SafeToSpendExample compact />
          </ExampleMoneyProvider>
        </aside>
      </div>
    </div>
  );
}
