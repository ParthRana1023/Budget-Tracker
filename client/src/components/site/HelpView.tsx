"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import { searchHelp } from "@/lib/helpSearch.mjs";
import AccordionRow from "./Accordion";
import DocPage, { DocSection, StillStuck } from "./DocPage";
import { HELP_TOPICS } from "./helpTopics";
import { BANK_SMS_GUIDE } from "./docLinks";

function Steps({ steps }: { steps: string[] }) {
  return (
    <ol className="m-0 flex list-decimal flex-col gap-1.5 pr-12 pb-5 pl-[22px] text-ink-2">
      {steps.map((s) => (
        <li key={s} className="text-pretty">
          {s}
        </li>
      ))}
    </ol>
  );
}

/** Help (design handoff v11): browse 7 topics, or search every guide as you type. */
export default function HelpView() {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState("");
  const results = searchHelp(HELP_TOPICS, q);
  const searching = q.trim() !== "";
  const toggle = (k: string) => setOpen(open === k ? "" : k);

  return (
    <DocPage
      eyebrow="Help"
      title={
        <>
          How can we <em>help?</em>
        </>
      }
      hero={
        <div className="relative w-full max-w-[560px]">
          <Search
            size={18}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-5 -translate-y-1/2 text-muted"
          />
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setOpen("");
            }}
            placeholder="Search, for example bank messages"
            aria-label="Search help"
            className="h-14 w-full rounded-full border border-line-2 bg-tile pr-5 pl-[52px] text-[16px] text-ink transition-[border-color,box-shadow] duration-200 outline-none focus:border-lime focus:shadow-[0_0_0_3px_var(--lime-soft)] [&::-webkit-search-cancel-button]:appearance-none"
          />
        </div>
      }
      toc={searching ? [] : HELP_TOPICS.map(({ id, title }) => ({ id, title }))}
    >
      {searching ? (
        <section className="flex flex-col border-t border-line pt-6" aria-live="polite">
          <span className="border-b border-line-2 pb-1.5 text-[13px] text-muted">
            {results.length === 1 ? "1 guide" : `${results.length} guides`}
          </span>
          {results.length ? (
            results.map((r) => {
              const k = `${r.topic}/${r.title}`;
              return (
                <AccordionRow key={k} title={r.title} sub={r.topic} open={open === k} onToggle={() => toggle(k)}>
                  <Steps steps={r.steps} />
                </AccordionRow>
              );
            })
          ) : (
            <p className="!py-5">
              Nothing matches that. Try other words, or browse the <Link href="/faq">FAQ</Link>.
            </p>
          )}
        </section>
      ) : (
        HELP_TOPICS.map((t, ti) => (
          <DocSection key={t.id} id={t.id} n={ti + 1} title={t.title}>
            {t.id === "h-bank" && (
              <Link href={BANK_SMS_GUIDE} className="inline-flex items-center gap-1 self-start">
                <span className="underline underline-offset-4">iPhone Shortcut setup guide</span>
                <ChevronRight size={16} className="shrink-0" aria-hidden />
              </Link>
            )}
            <div className="flex flex-col">
              {t.guides.map(([title, steps]) => {
                const k = `${t.title}/${title}`;
                return (
                  <AccordionRow key={k} title={title} open={open === k} onToggle={() => toggle(k)}>
                    <Steps steps={steps} />
                  </AccordionRow>
                );
              })}
            </div>
          </DocSection>
        ))
      )}
      <StillStuck />
    </DocPage>
  );
}
