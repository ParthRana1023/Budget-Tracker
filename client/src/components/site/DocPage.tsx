import type { ReactNode } from "react";
import Link from "next/link";
import { longDate, POLICY_VERSION } from "@/lib/appNotices.mjs";
import { TERMS_VERSION } from "@/lib/policy.mjs";
import DocsNav, { type TocItem } from "./DocsNav";

/** The effective dates shown on the legal pages. */
export const POLICY_DATE = longDate(POLICY_VERSION);
export const TERMS_DATE = longDate(TERMS_VERSION);

/**
 * Doc page body (design handoff v11): hero, then the side nav and the article.
 * `updated` shows the legal "Last updated" line instead of a lede.
 */
export default function DocPage({
  eyebrow,
  title,
  lede,
  updated,
  hero,
  toc,
  children,
}: {
  eyebrow: string;
  title: ReactNode;
  lede?: ReactNode;
  updated?: string;
  /** Extra hero content under the lede (Help's search box). */
  hero?: ReactNode;
  toc: TocItem[];
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-[clamp(32px,5vw,56px)] px-6 pt-[clamp(40px,7vw,80px)] pb-24 text-[16px] leading-[1.65] max-[480px]:px-4">
      <div className="flex max-w-[780px] flex-col gap-[18px]">
        <span className="eyebrow">{eyebrow}</span>
        <h1 className="m-0 font-serif text-[clamp(44px,6vw,76px)] leading-[.98] font-normal tracking-[-0.02em] text-balance [&_em]:text-lime-text">
          {title}
        </h1>
        {lede && <p className="m-0 max-w-[620px] text-[18px] text-pretty text-ink-2">{lede}</p>}
        {updated && (
          <span className="text-[13px] text-muted">
            Last updated {updated} · Applies from {updated}
          </span>
        )}
        {hero}
      </div>
      <div className="flex flex-col items-start gap-x-16 gap-y-7 min-[920px]:flex-row">
        <DocsNav toc={toc} />
        <main className="w-full max-w-[720px] min-w-0 flex-1">
          <article className="doc flex flex-col">{children}</article>
        </main>
      </div>
    </div>
  );
}

/** Numbered section; `aside` sits right of the heading (Cookies page status). */
export function DocSection({
  id,
  n,
  title,
  aside,
  children,
}: {
  id: string;
  n: number;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const h2 = (
    <h2
      id={id}
      className="m-0 flex scroll-mt-[88px] items-baseline gap-3 font-serif text-[clamp(26px,4vw,32px)] leading-[1.1] font-normal tracking-[-0.01em]"
    >
      <span aria-hidden className="min-w-6 text-[.8em] text-muted italic">
        {n}
      </span>
      {title}
    </h2>
  );
  return (
    <section className="flex flex-col gap-3.5 border-t border-line py-8">
      {aside ? (
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          {h2}
          {aside}
        </div>
      ) : (
        h2
      )}
      {children}
    </section>
  );
}

/** Label/description rows used instead of tables. `strong` bolds the label. */
export function DocRows({ rows, strong = true }: { rows: Array<[ReactNode, ReactNode]>; strong?: boolean }) {
  return (
    <div className="flex flex-col">
      {rows.map(([label, text], i) => (
        <div key={i} className="flex flex-wrap gap-x-6 gap-y-1 border-b border-line py-4">
          <span className={`flex-[1_1_200px] text-ink ${strong ? "font-semibold" : ""}`}>{label}</span>
          <span className="flex-[2_1_300px] text-pretty text-ink-2">{text}</span>
        </div>
      ))}
    </div>
  );
}

/** "Still stuck?" card closing the FAQ and Help pages. */
export function StillStuck() {
  return (
    <div className="mt-10 flex flex-wrap items-center justify-between gap-4 rounded-[20px] border border-line bg-tile px-[26px] py-6">
      <div className="flex flex-[1_1_280px] flex-col gap-1">
        <span className="font-serif text-[28px] leading-[1.1]">Still stuck?</span>
        <span className="text-[15px] text-pretty text-ink-2">Write to us and a person will reply.</span>
      </div>
      <Link href="/contact" className={LIME_BUTTON}>
        Contact us
      </Link>
    </div>
  );
}

const BUTTON = "flex h-[46px] items-center gap-2.5 rounded-full px-[22px] text-[14px] no-underline";
export const LIME_BUTTON = `${BUTTON} bg-lime font-bold text-lime-ink transition-transform duration-150 hover:-translate-y-px hover:text-lime-ink`;
export const LINE_BUTTON = `${BUTTON} border border-line-2 font-semibold text-ink transition-colors hover:border-ink-2 hover:text-ink`;
