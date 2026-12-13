"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight } from "lucide-react";
import ThemeToggle from "./ThemeToggle";
import { HomeLogo } from "./StatusPage";

/**
 * Sticky header for the landing, sign-in and doc pages (design handoff, Landing and Auth; v11
 * Site Header). Signed in, only "Open dashboard" shows.
 */
export default function SiteHeader({ nav = false, signedIn = false }: { nav?: boolean; signedIn?: boolean }) {
  const path = usePathname();
  const hideSignIn = path === "/login" || path === "/verify";
  const hideGetStarted = path === "/signup";

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg">
      {/* 1fr | auto | 1fr keeps the nav centred whatever the widths on either side. */}
      <div className="mx-auto grid h-16 max-w-[1200px] grid-cols-[1fr_auto_1fr] items-center gap-4 px-6 max-[480px]:px-4">
        <div className="justify-self-start">
          <HomeLogo />
        </div>
        {nav && (
          <nav className="flex gap-0.5 rounded-full border border-line p-[3px] text-[13px] font-medium max-[820px]:hidden">
            {[
              ["#how", "How it works"],
              ["#features", "Features"],
              ["#faq", "FAQ"],
            ].map(([href, label]) => (
              <a
                key={href}
                href={href}
                className="flex h-[30px] items-center rounded-full px-3.5 text-ink-2 transition-colors duration-200 hover:bg-tile-2 hover:text-ink"
              >
                {label}
              </a>
            ))}
          </nav>
        )}
        <div className="col-start-3 flex items-center gap-2 justify-self-end">
          <ThemeToggle />
          {signedIn && (
            <Link
              href="/dashboard"
              className="flex h-[38px] items-center gap-2 rounded-full bg-lime px-4 text-[13px] font-bold whitespace-nowrap text-lime-ink transition-[transform,box-shadow] duration-200 hover:-translate-y-px hover:text-lime-ink hover:shadow-[0_8px_24px_-10px_var(--lime)] active:scale-[.96]"
            >
              Open dashboard
              <ArrowRight size={15} aria-hidden />
            </Link>
          )}
          {!signedIn && !hideSignIn && (
            <Link
              href="/login"
              className="flex h-[38px] items-center rounded-full border border-line px-[15px] text-[13px] font-semibold text-ink transition-colors hover:border-ink-2 hover:text-ink max-[480px]:hidden"
            >
              Sign in
            </Link>
          )}
          {!signedIn && !hideGetStarted && (
            <Link
              href="/signup"
              className="flex h-[38px] items-center rounded-full bg-lime px-4 text-[13px] font-bold text-lime-ink transition-[transform,box-shadow] duration-200 hover:-translate-y-px hover:text-lime-ink hover:shadow-[0_8px_24px_-10px_var(--lime)] active:scale-[.96]"
            >
              Get started
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
