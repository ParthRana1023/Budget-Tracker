"use client";

// Dashboard notice card: policy updates, account setup and what's new
// (lib/appNotices.mjs picks). Bottom right on wide screens, above the tab bar on phones. Waits
// for the cookie banner to be answered so the two never stack. Reading or dismissing the policy
// notice records acceptance (accept_policy): the notice says continuing means agreeing.

import { useEffect, useState } from "react";
import Link from "next/link";
import { clsx } from "clsx";
import { ShieldCheck, Sparkles, UserRound, X } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { CONSENT_EVENT, parseConsent, prefsAllowed, setPref } from "@/lib/consent.mjs";
import { RELEASES } from "@/lib/changelog.mjs";
import { POLICY_VERSION, VERSION_SEEN_KEY, longDate, pickNotice, shortDate } from "@/lib/appNotices.mjs";
import { POLICY_POINTS } from "@/lib/policy.mjs";
import { toLocalDateString } from "@/lib/periods.mjs";
import { errorFields, log } from "@/lib/log.mjs";
import { googleAvatarAction } from "@/lib/settings.mjs";
import { useSessionNoticePush } from "./useSessionNoticePush";

type Which = "policy" | "news" | "google-avatar";

const latest = RELEASES[0];
const NOTICES: Record<
  Which,
  { eyebrow: string; title: string; points: string[]; foot?: string; cta: string; href?: string; secondary: string }
> = {
  policy: {
    eyebrow: `Policy update · ${shortDate(POLICY_VERSION)}`,
    title: "We’ve updated our Privacy policy",
    points: POLICY_POINTS,
    foot: `Applies from ${longDate(POLICY_VERSION)}. If you don’t agree, you can download your data and delete your account in Settings.`,
    cta: "Read the policy",
    href: "/privacy",
    secondary: "Got it",
  },
  news: {
    eyebrow: `What’s new · ${shortDate(latest.date)}`,
    title: latest.headline,
    points: latest.highlights ?? latest.items.slice(0, 3).map(([, text]) => text),
    cta: "See what’s new",
    href: "/whats-new",
    secondary: "Dismiss",
  },
  "google-avatar": {
    eyebrow: "Your profile",
    title: "Add your Google photo?",
    points: ["Save a private copy of your Google profile photo as your SaveFirst avatar."],
    cta: "Use Google photo",
    secondary: "Skip",
  },
};

export default function AppNotices({
  policyVersion,
  policyAcceptedAt,
  googleAvatarOffer,
  onAvatarSaved,
}: {
  policyVersion?: string | null;
  policyAcceptedAt?: string | null;
  googleAvatarOffer?: boolean;
  onAvatarSaved?: (url: string) => void;
}) {
  const [accepted, setAccepted] = useState<string | null>(policyVersion ?? null);
  const [which, setWhich] = useState<Which | null>(null);
  const [shown, setShown] = useState(false);
  const [avatarHandled, setAvatarHandled] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pick = () => {
      // Nothing until the cookie banner is answered: it sits in the same corner on phones.
      if (!parseConsent(document.cookie)) return;
      let seen: string | null = null;
      try {
        seen = localStorage.getItem(VERSION_SEEN_KEY);
      } catch {}
      const generalNotice = pickNotice({
        policyVersion: accepted,
        acceptedOn: policyAcceptedAt ? toLocalDateString(new Date(policyAcceptedAt)) : null,
        seenRelease: seen,
        prefs: prefsAllowed(document.cookie),
      });
      const next = generalNotice !== "policy" && googleAvatarOffer && !avatarHandled ? "google-avatar" : generalNotice;
      setWhich(next);
      clearTimeout(timer);
      if (next) timer = setTimeout(() => setShown(true), 600);
    };
    pick();
    window.addEventListener(CONSENT_EVENT, pick);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(CONSENT_EVENT, pick);
    };
  }, [accepted, policyAcceptedAt, googleAvatarOffer, avatarHandled]);

  useSessionNoticePush(
    shown && which === "news" ? [`release:${latest.id}`] : shown && which === "google-avatar" ? [which] : [],
  );
  if (!which) return null;
  const n = NOTICES[which];
  const finishAvatarOffer = async (action: "use_offer" | "dismiss") => {
    if (avatarBusy) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      const { url } = await googleAvatarAction(action);
      setShown(false);
      setAvatarHandled(true);
      if (url) onAvatarSaved?.(url);
    } catch (error) {
      setAvatarError(error instanceof Error ? error.message : "Try again in a moment.");
    } finally {
      setAvatarBusy(false);
    }
  };

  const markSeen = () => {
    if (which === "news") return setPref(VERSION_SEEN_KEY, latest.id);
    void createClient()
      .rpc("accept_policy", { p_version: POLICY_VERSION })
      .then(({ error }) => {
        if (error) log.warn("accept_policy_failed", { ...errorFields(error), rpc: "accept_policy" });
      });
  };
  const dismiss = () => {
    if (which === "google-avatar") return void finishAvatarOffer("dismiss");
    markSeen();
    setShown(false);
    // After the slide-out, the next notice (what's new after a policy update) gets its turn.
    setTimeout(() => {
      if (which === "policy") setAccepted(POLICY_VERSION);
      else setWhich(null);
    }, 400);
  };

  return (
    <div
      role="dialog"
      aria-labelledby="an-title"
      aria-live="polite"
      className={clsx(
        "fixed right-3 bottom-[calc(84px+env(safe-area-inset-bottom,0px))] left-3 z-[69] flex flex-col gap-3 rounded-[20px] border border-line-2 bg-tile px-[22px] py-5 text-[14px] leading-[1.5] text-ink shadow-[0_30px_80px_-30px_rgba(0,0,0,.7)] transition-[opacity,transform] duration-[350ms,450ms] ease-[ease,cubic-bezier(.2,.7,.2,1)] min-[720px]:right-5 min-[720px]:bottom-5 min-[720px]:left-auto min-[720px]:w-[380px]",
        shown ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-4 opacity-0",
      )}
    >
      <div className="flex items-center gap-2.5">
        <span
          className={clsx(
            "flex size-[30px] flex-none items-center justify-center rounded-full",
            which === "policy" ? "bg-tile-2 text-ink-2" : "bg-lime text-lime-ink",
          )}
        >
          {which === "policy" ? (
            <ShieldCheck size={14} aria-hidden />
          ) : which === "google-avatar" ? (
            <UserRound size={14} aria-hidden />
          ) : (
            <Sparkles size={14} aria-hidden />
          )}
        </span>
        <span className="eyebrow flex-1">{n.eyebrow}</span>
        <button
          type="button"
          onClick={dismiss}
          disabled={avatarBusy}
          aria-label="Dismiss"
          className="flex size-8 flex-none cursor-pointer items-center justify-center rounded-full text-muted hover:bg-tile-2 hover:text-ink"
        >
          <X size={14} aria-hidden />
        </button>
      </div>
      <h2 id="an-title" className="m-0 font-serif text-[26px] leading-[1.1] font-normal">
        {n.title}
      </h2>
      <ul className="m-0 flex list-disc flex-col gap-1 pl-[18px] text-ink-2">
        {n.points.map((p) => (
          <li key={p} className="text-pretty">
            {p}
          </li>
        ))}
      </ul>
      {n.foot && <span className="text-[12px] text-pretty text-muted">{n.foot}</span>}
      {which === "google-avatar" && avatarError && (
        <span role="alert" className="text-[13px] text-danger">
          {avatarError}
        </span>
      )}
      <div className="flex flex-wrap gap-2 pt-0.5">
        {n.href ? (
          <Link
            href={n.href}
            onClick={markSeen}
            className="flex h-10 items-center rounded-full bg-lime px-[18px] text-[13px] font-bold text-lime-ink hover:text-lime-ink"
          >
            {n.cta}
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => void finishAvatarOffer("use_offer")}
            disabled={avatarBusy}
            className="h-10 cursor-pointer rounded-full border-0 bg-lime px-[18px] text-[13px] font-bold text-lime-ink disabled:opacity-60"
          >
            {avatarBusy ? "Saving…" : n.cta}
          </button>
        )}
        <button
          type="button"
          onClick={dismiss}
          disabled={avatarBusy}
          className="h-10 cursor-pointer rounded-full border border-line-2 bg-transparent px-4 text-[13px] font-semibold text-ink hover:border-ink-2"
        >
          {n.secondary}
        </button>
      </div>
    </div>
  );
}
