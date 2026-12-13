"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import Logo from "../Logo";
import { DOC_GROUPS } from "./docLinks";

/** Footer for the doc pages (design handoff v11, Site Footer). */
export default function SiteFooter() {
  const path = usePathname();
  return (
    <footer className="border-t border-line bg-bg">
      <div className="mx-auto flex max-w-[1200px] flex-wrap gap-x-16 gap-y-8 px-6 pt-10 pb-7 max-[480px]:px-4">
        <div className="flex flex-[1_1_260px] flex-col gap-3">
          <Link href="/" className="flex text-ink no-underline hover:text-ink">
            <Logo size={24} />
          </Link>
          <span className="text-[14px] text-muted">Savings-first budgeting for a monthly salary.</span>
        </div>
        {DOC_GROUPS.map(([group, links]) => (
          <nav key={group} aria-label={group} className="flex flex-[0_1_160px] flex-col gap-2 text-[14px]">
            <span className="eyebrow">{group}</span>
            {links.map(([href, label]) => (
              <Link
                key={href}
                href={href}
                className={`no-underline hover:text-ink ${href === path ? "text-ink" : "text-ink-2"}`}
              >
                {label}
              </Link>
            ))}
          </nav>
        ))}
      </div>
      <div className="mx-auto max-w-[1200px] px-6 pb-7 text-[13px] text-muted max-[480px]:px-4">© 2026 SaveFirst</div>
    </footer>
  );
}
