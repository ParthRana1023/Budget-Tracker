"use client";

import { useState } from "react";
import AccordionRow from "./Accordion";

export type FaqGroup = { id: string; title: string; qs: Array<[q: string, a: string]> };

/** FAQ groups (design handoff v11): one question open at a time, the first open to start. */
export default function FaqList({ groups }: { groups: FaqGroup[] }) {
  const [open, setOpen] = useState("0-0");
  return (
    <>
      {groups.map((g, gi) => (
        <section key={g.id} className="flex flex-col border-t border-line pt-8 pb-2">
          <h2
            id={g.id}
            className="m-0 flex scroll-mt-[88px] items-baseline gap-3 pb-1.5 font-serif text-[clamp(26px,4vw,32px)] leading-[1.1] font-normal tracking-[-0.01em]"
          >
            <span aria-hidden className="min-w-6 text-[.8em] text-muted italic">
              {gi + 1}
            </span>
            {g.title}
          </h2>
          {g.qs.map(([q, a], qi) => {
            const k = `${gi}-${qi}`;
            return (
              <AccordionRow key={k} title={q} open={open === k} onToggle={() => setOpen(open === k ? "" : k)}>
                <p className="!pr-12 !pb-5">{a}</p>
              </AccordionRow>
            );
          })}
        </section>
      ))}
    </>
  );
}
