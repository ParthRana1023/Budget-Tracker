"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, CircleHelp } from "lucide-react";
import { CONSENT_EVENT, parseConsent } from "@/lib/consent.mjs";

/**
 * Landing bottom bar on phones (design handoff v11, under 820px): slides in after 90% of a
 * screen of scrolling, hides within 520px of the page end, and waits until the cookie banner
 * has been answered so the two never stack.
 */
export default function LandingCtaBar({ signedIn }: { signedIn: boolean }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    let raf = 0;
    const check = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const y = window.scrollY,
          vh = window.innerHeight;
        const nearEnd = y + vh > document.documentElement.scrollHeight - 520;
        setShow(y > vh * 0.9 && !nearEnd && parseConsent(document.cookie) !== null);
      });
    };
    check();
    window.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    window.addEventListener(CONSENT_EVENT, check);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", check);
      window.removeEventListener("resize", check);
      window.removeEventListener(CONSENT_EVENT, check);
    };
  }, []);

  return (
    <div
      aria-hidden={!show}
      inert={!show}
      data-testid="landing-cta-bar"
      className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t border-line bg-bg px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom,0px))] transition-[transform,visibility] duration-[350ms] ease-soft min-[820px]:hidden"
      style={{ transform: `translateY(${show ? "0" : "110%"})`, visibility: show ? "visible" : "hidden" }}
    >
      <Link
        href="/faq"
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-[14px] font-semibold text-ink-2 hover:text-ink"
      >
        <CircleHelp size={16} aria-hidden />
        Questions?
      </Link>
      <Link
        href={signedIn ? "/dashboard" : "/signup"}
        className="flex h-[46px] flex-none items-center gap-2 rounded-full bg-lime px-5 text-[14px] font-bold text-lime-ink hover:text-lime-ink active:scale-[.97]"
      >
        {signedIn ? "Open dashboard" : "Create free account"}
        <ArrowRight size={15} aria-hidden />
      </Link>
    </div>
  );
}
