"use client";

// Recap story viewer (handoff v10 §5.1, Recap.dc.html): 10 full-screen cards. Tap the right two-thirds
// for next and the left third for back, swipe over 40px, or use the arrow keys; Escape or Close goes
// back to /recap. The fade turns off with reduced motion (globals.css data-motion). Share opens the
// image sheet (v11); the page link itself only works signed in, so it is never shared.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Share, X } from "lucide-react";
import type { RecapCard, Theme } from "./recapCards";
import RecapShareSheet from "./RecapShareSheet";
import type { ShareContent } from "@/lib/recapShare.mjs";
import { reducedMotion } from "@/lib/a11y";
import { easeOut } from "@/lib/motion";

const THEME: Record<Theme, { bg: string; fg: string; btn: string; track: string }> = {
  lime: {
    bg: "var(--lime)",
    fg: "var(--lime-ink)",
    btn: "color-mix(in srgb, var(--lime-ink) 12%, transparent)",
    track: "color-mix(in srgb, var(--lime-ink) 18%, transparent)",
  },
  dark: { bg: "#1a1a1d", fg: "#f2f2ee", btn: "rgba(242,242,238,.1)", track: "rgba(242,242,238,.16)" },
  paper: { bg: "#f2f2ee", fg: "#0b0b0c", btn: "rgba(11,11,12,.08)", track: "rgba(11,11,12,.12)" },
};

export default function RecapStory({
  id,
  title,
  range,
  left,
  cards,
  share,
}: {
  /** The recap key, e.g. 'cycle-2026-10-01'. */
  id: string;
  title: string;
  range: string;
  /** '14 days left' for a period still running, else null. */
  left: string | null;
  cards: RecapCard[];
  /** The share image's words, with amounts hidden and shown. */
  share: { hidden: ShareContent; shown: ShareContent };
}) {
  const router = useRouter();
  const [i, setI] = useState(0);
  const [toast, setToast] = useState("");
  const [sharing, setSharing] = useState(false);
  const region = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const previousCard = useRef(i);
  const x0 = useRef<number | null>(null);
  const swiped = useRef(false);
  const toastT = useRef<ReturnType<typeof setTimeout>>(undefined);

  const close = useCallback(() => router.push("/recap"), [router]);
  const go = useCallback(
    (dir: number) => setI((cur) => Math.max(0, Math.min(cards.length - 1, cur + dir))),
    [cards.length],
  );

  useLayoutEffect(() => {
    const direction = Math.sign(i - previousCard.current);
    previousCard.current = i;
    if (!direction || reducedMotion()) return;
    const entrance = card.current?.animate(
      { opacity: [0.45, 1], transform: [`translateX(${direction * 10}px)`, "none"] },
      { duration: 280, easing: easeOut },
    );
    return () => entrance?.cancel();
  }, [i]);

  useEffect(() => {
    region.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      // The share sheet handles its own keys (Escape closes it, not the story).
      if (sharing) return;
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(toastT.current);
    };
  }, [go, close, sharing]);

  const flash = (t: string) => {
    clearTimeout(toastT.current);
    setToast(t);
    toastT.current = setTimeout(() => setToast(""), 2400);
  };
  // The click that ends a swipe isn't a tap.
  const tap = (dir: number) => () => {
    if (swiped.current) {
      swiped.current = false;
      return;
    }
    go(dir);
  };

  const c = cards[i];
  const t = THEME[c.theme];
  const size = c.v.length > 14 ? "52px" : c.v.length > 9 ? "64px" : "84px";
  const last = i === cards.length - 1;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#050506] min-[560px]:p-6">
      <div
        ref={region}
        tabIndex={-1}
        role="region"
        aria-roledescription="story"
        aria-label={`${title} recap`}
        data-testid="recap"
        onPointerDown={(e) => (x0.current = e.clientX)}
        onPointerUp={(e) => {
          const start = x0.current;
          x0.current = null;
          if (start == null) return;
          const dx = e.clientX - start;
          if (Math.abs(dx) > 40) {
            swiped.current = true;
            setTimeout(() => (swiped.current = false), 300);
            go(dx < 0 ? 1 : -1);
          }
        }}
        className="relative flex h-dvh w-full max-w-[440px] touch-pan-y flex-col overflow-hidden px-[22px] pt-[calc(14px+env(safe-area-inset-top,0px))] pb-[calc(24px+env(safe-area-inset-bottom,0px))] outline-none select-none transition-[background-color,color] duration-300 min-[560px]:h-[min(820px,calc(100dvh-48px))] min-[560px]:rounded-[28px]"
        style={{ background: t.bg, color: t.fg }}
      >
        <div className="flex gap-1" aria-hidden>
          {cards.map((_, j) => (
            <span
              key={j}
              className="h-[3px] flex-1 rounded-full transition-[background-color] duration-300"
              style={{ background: j <= i ? t.fg : t.track }}
            />
          ))}
        </div>
        <div className="relative z-[2] mt-3.5 flex items-center gap-2">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-[14px] font-bold">{title}</span>
            <span className="text-[12px] opacity-75">{range}</span>
          </div>
          {[
            { label: "Share this recap", on: () => setSharing(true), icon: <Share size={17} aria-hidden /> },
            { label: "Close recap", on: close, icon: <X size={17} aria-hidden /> },
          ].map((b) => (
            <button
              key={b.label}
              type="button"
              onClick={b.on}
              aria-label={b.label}
              className="flex h-11 w-11 flex-none cursor-pointer items-center justify-center rounded-full border-0"
              style={{ background: t.btn, color: t.fg }}
            >
              {b.icon}
            </button>
          ))}
        </div>
        {left && (
          <span className="relative z-[2] mt-3 self-start rounded-full border border-current px-2.5 py-0.5 text-[12px] leading-5 font-bold whitespace-nowrap">
            So far · {left}
          </span>
        )}
        <div
          ref={card}
          aria-live="polite"
          data-testid="recap-card"
          className="flex flex-1 flex-col justify-center gap-3"
        >
          <span className="text-[12px] font-bold tracking-[.09em] uppercase opacity-75">{c.k}</span>
          <span
            className="tabular font-serif leading-[.95] tracking-[-.01em] [text-wrap:balance]"
            style={{ fontSize: size }}
          >
            {c.v}
          </span>
          <span className="text-[18px] leading-[1.4] opacity-90 [text-wrap:pretty]">{c.s}</span>
          {c.meter != null && (
            <div className="mt-1.5 h-2 overflow-hidden rounded-full" style={{ background: t.track }}>
              <div className="h-full rounded-full bg-current" style={{ width: `${c.meter}%` }} />
            </div>
          )}
        </div>
        {last && (
          <button
            type="button"
            onClick={close}
            className="relative z-[2] mb-2.5 h-12 cursor-pointer self-center rounded-full border-0 px-[22px] text-[14px] font-bold"
            style={{ background: t.fg, color: t.bg }}
          >
            Back to recaps
          </button>
        )}
        <span className="tabular text-center text-[12px] opacity-60">
          {i + 1} of {cards.length}
        </span>
        <button
          type="button"
          onClick={tap(-1)}
          aria-label="Previous card"
          className="absolute top-[110px] bottom-[90px] left-0 z-[1] w-[34%] cursor-w-resize border-0 bg-transparent"
        />
        <button
          type="button"
          onClick={tap(1)}
          aria-label="Next card"
          className="absolute top-[110px] right-0 bottom-[90px] z-[1] w-[66%] cursor-e-resize border-0 bg-transparent"
        />
      </div>
      <RecapShareSheet
        open={sharing}
        onClose={() => setSharing(false)}
        title={title}
        id={id}
        content={share}
        onToast={flash}
      />
      {toast && (
        <div
          role="status"
          className="fixed bottom-[calc(24px+env(safe-area-inset-bottom,0px))] left-1/2 z-[61] -translate-x-1/2 rounded-full bg-ink px-[18px] py-2.5 text-[14px] font-semibold whitespace-nowrap text-bg shadow-[0_20px_50px_-20px_rgba(0,0,0,.6)]"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
