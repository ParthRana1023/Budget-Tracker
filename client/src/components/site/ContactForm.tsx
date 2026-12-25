"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Bug, Check, CircleAlert, CircleHelp, Lightbulb, Shield, type LucideIcon } from "lucide-react";
import { MAX_MESSAGE, MIN_MESSAGE, validateFeedback } from "@/lib/feedback.mjs";
import { deviceName } from "@/lib/settings.mjs";
import { LINE_BUTTON } from "./DocPage";

type Topic = "feedback" | "bug" | "question" | "privacy";

// [key, label, icon, message label, placeholder, note]. App-faithful: no reply-time promise
// except the 30 days the Privacy policy gives for data requests.
const TOPICS: Array<[Topic, string, LucideIcon, string, string, string]> = [
  [
    "feedback",
    "Feedback or an idea",
    Lightbulb,
    "What would make SaveFirst better?",
    "Tell us what’s working, what isn’t, or what you wish it did.",
    "",
  ],
  [
    "bug",
    "Something’s broken",
    Bug,
    "What happened?",
    "What you tapped, what you expected, and what happened instead.",
    "",
  ],
  [
    "question",
    "A question",
    CircleHelp,
    "Your question",
    "Ask about anything in the app.",
    "Many answers are already in Help and the FAQ.",
  ],
  [
    "privacy",
    "My data or account",
    Shield,
    "What do you need?",
    "For example, a copy of your data, or a correction.",
    "We reply within 30 days.",
  ],
];
const RATINGS = ["Not great", "Okay", "Good", "Great", "Love it"];

export const FEEDBACK_ERRORS: Record<string, string> = {
  short: `Add a little more detail so we can help. At least ${MIN_MESSAGE} characters.`,
  long: `That’s over ${MAX_MESSAGE} characters. Please shorten it a little.`,
  email: "Enter an email address so we can reply.",
  too_many: "You’ve sent a few messages in the last hour. Please try again later.",
  browser_verification:
    "We couldn’t verify this browser. Keep a copy of your message before refreshing and trying again.",
  failed: "We couldn’t send that. Check your connection and try again. Your message is still here.",
};

export const EYEBROW_LABEL = "text-[12px] font-semibold tracking-[.09em] text-muted uppercase";
export const FIELD =
  "w-full rounded-[12px] border bg-bg px-4 text-[15px] text-ink outline-none transition-[border-color,box-shadow] duration-200 placeholder:text-muted focus:border-lime focus:shadow-[0_0_0_3px_var(--lime-soft)]";

export function deviceLine() {
  return `${deviceName(navigator.userAgent)} · ${window.innerWidth} px wide`;
}

export default function ContactForm() {
  const [topic, setTopic] = useState<Topic>("feedback");
  const [rating, setRating] = useState<number | null>(null);
  const [msg, setMsg] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [incDevice, setIncDevice] = useState(true);
  const [device, setDevice] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ ref: string; first: string; email: string; topic: Topic } | null>(null);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("topic");
    if (TOPICS.some(([k]) => k === t)) setTopic(t as Topic);
    setDevice(deviceLine());
  }, []);

  const [, , , msgLabel, placeholder, note] = TOPICS.find(([k]) => k === topic)!;
  const len = msg.trim().length;
  const msgErr = err === "short" || err === "long";
  const emailErr = err === "email";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const input = {
      topic,
      rating: topic === "feedback" ? rating : null,
      message: msg,
      name,
      email,
      device: topic === "bug" && incDevice ? device : null,
      page: "/contact",
      source: "contact",
    };
    const checked = validateFeedback(input);
    if (checked.error) return setErr(checked.error);
    setErr(null);
    setBusy(true);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ref) return setErr(body?.error?.code in FEEDBACK_ERRORS ? body.error.code : "failed");
      setSent({ ref: body.ref, first: name.trim().split(/\s+/)[0] ?? "", email: email.trim(), topic });
    } catch {
      setErr("failed");
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    const who = sent.first ? `, ${sent.first}` : "";
    return (
      <div role="status" className="flex flex-col items-start gap-4 py-3">
        <span className="flex size-12 items-center justify-center rounded-full bg-lime text-lime-ink">
          <Check size={20} aria-hidden />
        </span>
        <h2 className="m-0 font-serif text-[clamp(32px,5vw,44px)] leading-[1.02] font-normal tracking-[-0.01em]">
          {sent.topic === "feedback" ? `Thanks${who}. That helps.` : `Got it${who}.`}
        </h2>
        <p className="max-w-[520px]">
          {sent.topic === "feedback"
            ? `Every piece of feedback is read. If we have a question, we’ll write to ${sent.email}.`
            : sent.topic === "privacy"
              ? `We’ll reply to ${sent.email} within 30 days.`
              : `We’ll reply to ${sent.email}.`}
        </p>
        <span className="text-[13px] text-muted tabular-nums">Reference {sent.ref}</span>
        <div className="flex flex-wrap gap-2.5 pt-1">
          <button
            type="button"
            className={`${LINE_BUTTON} !h-[46px] !px-5 !text-[14px]`}
            onClick={() => {
              setSent(null);
              setMsg("");
              setRating(null);
            }}
          >
            Send another
          </button>
          <Link
            href="/help"
            className="flex h-[46px] items-center rounded-full px-5 text-[14px] font-semibold text-ink hover:text-lime-text"
          >
            Browse Help
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-[22px]">
      <div className="flex flex-col gap-2.5">
        <span id="c-topic-l" className={EYEBROW_LABEL}>
          What’s it about?
        </span>
        <div
          role="radiogroup"
          aria-labelledby="c-topic-l"
          className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,150px),1fr))] gap-2"
        >
          {TOPICS.map(([k, label, Icon]) => {
            const on = k === topic;
            return (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setTopic(k)}
                className={`flex min-h-[76px] flex-col items-start justify-between gap-2 rounded-[14px] border px-3.5 py-3 text-left transition-colors duration-200 hover:border-ink-2 ${on ? "border-lime bg-lime-soft" : "border-line-2"}`}
              >
                <Icon size={18} aria-hidden className={on ? "text-lime-text" : "text-muted"} />
                <span className="text-[14px] leading-[1.3] font-semibold">{label}</span>
              </button>
            );
          })}
        </div>
        {note && <span className="text-[14px] text-pretty text-ink-2">{note}</span>}
      </div>

      {topic === "feedback" && (
        <div className="flex flex-col gap-2.5">
          <span id="c-rate-l" className={EYEBROW_LABEL}>
            How’s SaveFirst working for you? <span className="font-medium tracking-normal normal-case">(optional)</span>
          </span>
          <div
            role="radiogroup"
            aria-labelledby="c-rate-l"
            className="flex max-w-[520px] gap-0.5 rounded-full border border-line-2 p-[3px]"
          >
            {RATINGS.map((label, i) => {
              const on = rating === i + 1;
              return (
                <button
                  key={label}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setRating(on ? null : i + 1)}
                  className={`h-10 min-w-0 flex-1 rounded-full text-[13px] font-semibold whitespace-nowrap transition-colors duration-200 ${on ? "bg-lime text-lime-ink" : "text-ink-2 hover:text-ink"}`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <label htmlFor="c-msg" className={EYEBROW_LABEL}>
          {msgLabel}
        </label>
        <textarea
          id="c-msg"
          rows={6}
          value={msg}
          onChange={(e) => setMsg(e.target.value)}
          placeholder={placeholder}
          aria-invalid={msgErr}
          className={`${FIELD} min-h-[150px] resize-y py-3.5 leading-[1.55] ${msgErr ? "border-danger" : "border-line-2"}`}
        />
        <div className="flex justify-between gap-3 text-[12px] text-muted">
          <span className={len > 0 && len < MIN_MESSAGE ? "text-warn" : ""}>
            {len > 0 && len < MIN_MESSAGE ? "A few more words, please" : "Please leave out card numbers and passwords."}
          </span>
          <span className={`tabular-nums ${len > MAX_MESSAGE ? "text-danger" : ""}`}>
            {len} / {MAX_MESSAGE}
          </span>
        </div>
      </div>

      {topic === "bug" && (
        <label className="flex cursor-pointer items-start gap-3 rounded-[14px] bg-tile-2 p-4">
          <input
            type="checkbox"
            checked={incDevice}
            onChange={() => setIncDevice((v) => !v)}
            className="mt-[3px] size-[18px] flex-none accent-[var(--lime)]"
          />
          <span className="flex flex-col gap-0.5">
            <span className="text-[14px] font-semibold">Include device details</span>
            <span className="text-[13px] [overflow-wrap:anywhere] text-muted">
              {incDevice ? device : "Not included"}
            </span>
          </span>
        </label>
      )}

      <div className="flex flex-wrap gap-4">
        <div className="flex min-w-0 flex-[1_1_200px] flex-col gap-1.5">
          <label htmlFor="c-name" className={EYEBROW_LABEL}>
            Name <span className="font-medium tracking-normal normal-case">(optional)</span>
          </label>
          <input
            id="c-name"
            autoComplete="name"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            placeholder="What should we call you?"
            className={`${FIELD} h-[50px] border-line-2`}
          />
        </div>
        <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-1.5">
          <label htmlFor="c-email" className={EYEBROW_LABEL}>
            Email for the reply
          </label>
          <input
            id="c-email"
            type="email"
            autoComplete="email"
            value={email}
            maxLength={254}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            aria-invalid={emailErr}
            className={`${FIELD} h-[50px] ${emailErr ? "border-danger" : "border-line-2"}`}
          />
        </div>
      </div>

      {err && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[12px] bg-danger-soft px-4 py-3 text-[14px] font-medium text-danger"
        >
          <CircleAlert size={14} aria-hidden className="mt-[3px] flex-none" />
          {FEEDBACK_ERRORS[err] ?? FEEDBACK_ERRORS.failed}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <button
          type="submit"
          disabled={busy}
          className="flex h-[52px] items-center gap-2.5 rounded-full bg-lime px-[26px] text-[15px] font-bold text-lime-ink transition-[transform,opacity] duration-150 hover:-translate-y-px active:scale-[.98] disabled:opacity-70"
        >
          {busy && (
            <span
              aria-hidden
              className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent"
            />
          )}
          {busy ? "Sending…" : topic === "feedback" ? "Send feedback" : "Send message"}
        </button>
        <p className="flex-[1_1_220px] !text-[13px] !text-muted">
          We use what you send only to reply. See the <Link href="/privacy">Privacy policy</Link>.
        </p>
      </div>
    </form>
  );
}
