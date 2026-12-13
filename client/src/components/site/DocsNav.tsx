"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { DOC_GROUPS } from "./docLinks";

export type TocItem = { id: string; title: string };

/**
 * Doc page nav (design handoff v11, Site Nav). From 920px: sticky side nav with the two groups and
 * an "On this page" list that follows the scroll. Narrower: one scrolling row of pills.
 */
export default function DocsNav({ toc = [] }: { toc?: TocItem[] }) {
  const path = usePathname();
  const [active, setActive] = useState("");

  useEffect(() => {
    if (!toc.length) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        let a = "";
        for (const t of toc) {
          const el = document.getElementById(t.id);
          if (el && el.getBoundingClientRect().top < 140) a = t.id;
        }
        setActive(a);
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [toc]);

  return (
    <>
      <aside className="sticky top-24 hidden w-[220px] flex-none flex-col gap-6 min-[920px]:flex">
        {DOC_GROUPS.map(([group, links]) => (
          <nav key={group} aria-label={group} className="flex flex-col gap-0.5">
            <span className="eyebrow px-3 pb-2">{group}</span>
            {links.map(([href, label]) => {
              const on = href === path;
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={on ? "page" : undefined}
                  className={`flex min-h-10 items-center gap-2.5 rounded-[10px] px-3 text-[14px] no-underline transition-colors duration-200 hover:bg-tile-2 hover:text-ink ${
                    on ? "bg-tile-2 font-semibold text-ink" : "font-medium text-ink-2"
                  }`}
                >
                  <span
                    aria-hidden
                    className="size-1.5 flex-none rounded-full bg-lime"
                    style={{ opacity: on ? 1 : 0 }}
                  />
                  {label}
                </Link>
              );
            })}
          </nav>
        ))}
        {toc.length > 0 && (
          <nav aria-label="On this page" className="flex flex-col gap-0.5 border-t border-line pt-5">
            <span className="eyebrow px-3 pb-2">On this page</span>
            {toc.map((t, i) => (
              <a
                key={t.id}
                href={`#${t.id}`}
                className="flex gap-2.5 px-3 py-[5px] text-[13px] leading-[1.4] no-underline transition-colors duration-200 hover:text-ink"
                style={{ color: t.id === active ? "var(--ink)" : "var(--muted)" }}
              >
                <span className="min-w-4 font-serif text-[15px] italic">{i + 1}</span>
                {t.title}
              </a>
            ))}
          </nav>
        )}
      </aside>
      <nav
        aria-label="Site pages"
        className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] min-[920px]:hidden"
      >
        {DOC_GROUPS.flatMap(([, links]) => links).map(([href, label]) => {
          const on = href === path;
          return (
            <Link
              key={href}
              href={href}
              aria-current={on ? "page" : undefined}
              className={`flex h-[38px] flex-none items-center rounded-full border px-[15px] text-[13px] font-semibold whitespace-nowrap no-underline ${
                on ? "border-ink bg-ink text-bg hover:text-bg" : "border-line text-ink-2 hover:text-ink"
              }`}
            >
              {label}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
