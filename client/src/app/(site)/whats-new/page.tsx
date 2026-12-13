import type { Metadata } from "next";
import DocPage from "@/components/site/DocPage";
import { RELEASES } from "@/lib/changelog.mjs";

export const metadata: Metadata = { title: "What’s new · SaveFirst" };

const TAG_COLOR = { New: "var(--lime-text)", Improved: "var(--flex)", Fixed: "var(--warn)" } as const;

// Releases are labelled by date only (decision D6): "13 Dec" big, the year under it.
export default function WhatsNewPage() {
  return (
    <DocPage
      eyebrow="What’s new"
      title={
        <>
          Everything that’s <em>changed.</em>
        </>
      }
      lede="New features, improvements and fixes, newest first. The app updates on its own; reopen it to get the latest."
      toc={RELEASES.map((r) => ({ id: r.id, title: r.label }))}
    >
      {RELEASES.map((r, i) => {
        const [day, month, year] = r.label.split(" ");
        return (
          <section key={r.id} className="flex flex-wrap gap-x-8 gap-y-3 border-t border-line py-8">
            <div className="flex flex-[0_0_140px] flex-col gap-1">
              <h2 id={r.id} className="m-0 scroll-mt-[88px] font-serif text-[32px] leading-none font-normal">
                {day} {month}
              </h2>
              <span className="text-[13px] text-muted">{year}</span>
              {i === 0 && (
                <span className="mt-1.5 self-start rounded-full bg-lime-soft px-2 py-0.5 text-[11px] font-bold text-lime-text">
                  Latest
                </span>
              )}
            </div>
            <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-3.5">
              <span className="font-serif text-[24px] leading-[1.2] text-balance">{r.headline}</span>
              <ul className="!m-0 !list-none !gap-2.5 !p-0">
                {r.items.map(([tag, text]) => (
                  <li key={text} className="flex items-baseline gap-3">
                    <span
                      className="flex-[0_0_76px] text-[11px] font-bold tracking-[.06em] uppercase"
                      style={{ color: TAG_COLOR[tag] }}
                    >
                      {tag}
                    </span>
                    <span className="min-w-0 flex-1 text-pretty text-ink-2">{text}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        );
      })}
    </DocPage>
  );
}
