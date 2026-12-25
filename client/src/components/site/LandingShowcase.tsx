import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import Reveal from "../ui/Reveal";

export default function LandingShowcase({
  id,
  label,
  title,
  description,
  appHref,
  children,
}: {
  id: string;
  label: string;
  title: string;
  description: string;
  appHref?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-16 border-t border-line">
      <Reveal landing className="mx-auto flex min-w-0 max-w-[1200px] flex-col gap-6 px-6 py-[clamp(3rem,7vw,5.5rem)]">
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
          <div className="flex min-w-0 max-w-[620px] flex-[1_1_420px] flex-col gap-2">
            <span className="eyebrow">{label} · Example</span>
            <h2
              id={`${id}-title`}
              className="m-0 font-serif text-[clamp(34px,4vw,48px)] leading-[1.05] font-normal text-balance"
            >
              {title}
            </h2>
          </div>
          <div className="flex min-w-0 max-w-[360px] flex-[1_1_260px] flex-col items-start gap-2">
            <p className="m-0 text-pretty text-ink-2">{description}</p>
            {appHref && (
              <Link href={appHref} className="inline-flex items-center gap-1.5 text-sm font-semibold text-lime-text">
                Open {label}
                <ArrowRight size={14} aria-hidden />
              </Link>
            )}
          </div>
        </div>
        <div className="min-w-0">{children}</div>
      </Reveal>
    </section>
  );
}
