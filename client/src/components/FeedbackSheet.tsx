"use client";

// In-app feedback (v11 Feedback Sheet). Opens whenever the URL hash becomes #feedback (the account
// menu and the More page link there); closing removes the hash. Sends to /api/feedback as in-app,
// so the reply goes to the signed-in account's email.

import { useEffect, useState, type FormEvent } from "react";
import { clsx } from "clsx";
import { MIN_MESSAGE, validateFeedback } from "@/lib/feedback.mjs";
import Dialog from "./ui/Dialog";
import { EYEBROW_LABEL, FEEDBACK_ERRORS, FIELD, deviceLine } from "./site/ContactForm";

type Kind = "idea" | "bug" | "other";
const KINDS: Array<[Kind, string, string, string]> = [
  [
    "idea",
    "Idea or feedback",
    "What would make SaveFirst better?",
    "What’s working, what isn’t, what you wish it did.",
  ],
  ["bug", "Something’s broken", "What happened?", "What you tapped, what you expected, and what happened instead."],
  ["other", "Other", "Your message", "Anything else on your mind."],
];
const RATINGS = ["Not great", "Okay", "Good", "Great", "Love it"];
const SEGMENT =
  "h-9 min-w-0 flex-1 rounded-full px-2 text-[13px] font-semibold whitespace-nowrap transition-colors duration-200";

export default function FeedbackSheet({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>("idea");
  const [rating, setRating] = useState<number | null>(null);
  const [msg, setMsg] = useState("");
  const [inc, setInc] = useState(true);
  const [device, setDevice] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    const onHash = () => {
      if (window.location.hash !== "#feedback") return;
      setDevice(`${window.location.pathname} · ${deviceLine()}`);
      setSent(false);
      setErr(null);
      setOpen(true);
    };
    onHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const close = () => {
    if (window.location.hash === "#feedback")
      history.replaceState(history.state, "", window.location.pathname + window.location.search);
    setOpen(false);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (sent) return close();
    const input = {
      topic: kind,
      rating: kind === "idea" ? rating : null,
      message: msg,
      device: inc ? device : null,
      page: inc ? window.location.pathname : null,
      source: "in-app",
    };
    const checked = validateFeedback(input);
    if (checked.error) return setErr(checked.error === "short" ? "sheet_short" : checked.error);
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
      setSent(true);
      setMsg("");
      setRating(null);
    } catch {
      setErr("failed");
    } finally {
      setBusy(false);
    }
  }

  const [, , msgLabel, placeholder] = KINDS.find(([k]) => k === kind)!;
  const msgErr = err === "sheet_short" || err === "long";
  const errText =
    err === "sheet_short"
      ? `Add a little more detail. At least ${MIN_MESSAGE} characters.`
      : err && (FEEDBACK_ERRORS[err] ?? FEEDBACK_ERRORS.failed);

  return (
    <Dialog
      open={open}
      onClose={close}
      eyebrow="Feedback"
      title={sent ? "Thanks. Got it." : "Send feedback"}
      dirty={!sent && msg.trim().length > 0}
      error={msgErr ? null : errText}
      onSubmit={submit}
      submitLabel={sent ? "Close" : busy ? "Sending…" : "Send"}
      busy={busy}
      showCancel={false}
      hint={sent ? "" : `If we have a question, we’ll reply to ${email}.`}
    >
      {sent ? (
        <div role="status" className="flex flex-col gap-2 text-[15px] text-ink-2">
          <p className="m-0">Your message is on its way.</p>
          <p className="m-0">Every message is read by a person.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-[18px]">
          <p className="m-0 text-[14px] text-ink-2">Goes straight to the people who build SaveFirst.</p>
          <div
            role="radiogroup"
            aria-label="Kind of feedback"
            className="flex gap-0.5 rounded-full border border-line-2 p-[3px]"
          >
            {KINDS.map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={k === kind}
                onClick={() => setKind(k)}
                className={clsx(SEGMENT, k === kind ? "bg-ink text-bg" : "text-ink-2 hover:text-ink")}
              >
                {label}
              </button>
            ))}
          </div>
          {kind === "idea" && (
            <div className="flex flex-col gap-2">
              <span id="fb-rate" className={EYEBROW_LABEL}>
                How’s it going so far?
              </span>
              <div role="radiogroup" aria-labelledby="fb-rate" className="grid grid-cols-5 gap-1.5">
                {RATINGS.map((label, i) => {
                  const on = rating === i + 1;
                  return (
                    <button
                      key={label}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setRating(on ? null : i + 1)}
                      className={clsx(
                        "min-h-10 rounded-[10px] border px-1 text-[12px] leading-tight font-semibold transition-colors duration-200",
                        on ? "border-lime bg-lime text-lime-ink" : "border-line-2 text-ink-2 hover:border-ink-2",
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="fb-msg" className={EYEBROW_LABEL}>
              {msgLabel}
            </label>
            <textarea
              id="fb-msg"
              data-autofocus
              rows={5}
              value={msg}
              onChange={(e) => setMsg(e.target.value)}
              placeholder={placeholder}
              aria-invalid={msgErr}
              aria-describedby={msgErr ? "fb-err" : undefined}
              className={clsx(
                FIELD,
                "min-h-[120px] resize-y py-3 leading-[1.55]",
                msgErr ? "border-danger" : "border-line-2",
              )}
            />
            {msgErr && (
              <span id="fb-err" role="alert" className="text-[13px] font-medium text-danger">
                {errText}
              </span>
            )}
          </div>
          <label className="flex cursor-pointer items-start gap-3 rounded-[14px] bg-tile-2 p-3.5">
            <input
              type="checkbox"
              checked={inc}
              onChange={() => setInc((v) => !v)}
              className="mt-[3px] size-[18px] flex-none accent-[var(--lime)]"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-[14px] font-semibold">Include this page and device</span>
              <span className="text-[13px] [overflow-wrap:anywhere] text-muted">{inc ? device : "Not included"}</span>
            </span>
          </label>
        </div>
      )}
    </Dialog>
  );
}
