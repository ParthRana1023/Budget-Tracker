"use client";

import { useEffect, useRef, useState } from "react";
import { MailX } from "lucide-react";
import Button from "@/components/ui/Button";
import { Switch } from "@/components/dashboard/popups/parts";

type Pref = "bills" | "weekly" | "recaps";
type Prefs = Record<Pref, boolean>;

// The app's three email switches (decision D1); the handoff's news and tips emails don't exist.
const ROWS: [Pref, string, string][] = [
  ["recaps", "Recaps", "A summary when each pay cycle and year ends."],
  ["bills", "Bill reminders", "Before a fixed bill is due, and when a shared bill is still open."],
  ["weekly", "Weekly summary", "Monday morning: what you spent last week."],
];
const NAMES: Record<Pref, string> = {
  recaps: "recap emails",
  bills: "bill reminder emails",
  weekly: "weekly summaries",
};
const OFF: Prefs = { bills: false, weekly: false, recaps: false };

type View = { kind: "prefs" } | { kind: "done"; one: Pref | null; prev: Prefs };

/** Email settings without signing in (design handoff v11, Email Settings), with the email's link token. */
export default function EmailSettings({
  token,
  masked,
  initial,
  unsubscribe,
}: {
  token: string;
  masked: string;
  initial: Prefs;
  /** From the email's "Unsubscribe from …" link: turned off as the page opens. */
  unsubscribe: Pref | null;
}) {
  const [on, setOn] = useState(initial);
  const [view, setView] = useState<View>(
    unsubscribe ? { kind: "done", one: unsubscribe, prev: initial } : { kind: "prefs" },
  );
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const save = async (prefs: Partial<Prefs>) => {
    setStatus("saving");
    try {
      const res = await fetch("/api/email/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ t: token, prefs }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const { prefs: now } = (await res.json()) as { prefs: Prefs };
      setOn(now);
      setStatus("saved");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setStatus("idle"), 2400);
      return true;
    } catch {
      setStatus("error");
      return false;
    }
  };

  const once = useRef(false);
  useEffect(() => {
    if (unsubscribe && !once.current) {
      once.current = true;
      void save({ [unsubscribe]: false });
    }
    return () => clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the page opens
  }, []);

  const error = status === "error" && (
    <p role="alert" className="m-0 text-sm font-semibold text-danger">
      Couldn’t save that. Check your connection and try again.
    </p>
  );

  if (view.kind === "done") {
    const all = !view.one;
    return (
      <main className="mx-auto flex w-full max-w-[680px] flex-1 flex-col gap-7 px-5 pt-[clamp(40px,7vw,80px)] pb-24">
        <div role="status" className="flex flex-col items-start gap-[18px]">
          <span className="flex h-[52px] w-[52px] items-center justify-center rounded-full bg-lime text-lime-ink">
            <MailX size={22} aria-hidden />
          </span>
          <h1 className="m-0 font-serif text-[clamp(40px,7vw,64px)] leading-[.98] font-normal tracking-[-0.02em] text-balance">
            {all ? "You’re unsubscribed" : "No more"}{" "}
            <em className="text-lime-text">{all ? "from everything." : `${NAMES[view.one!]}.`}</em>
          </h1>
          <p className="m-0 max-w-[540px] text-[17px] text-pretty text-ink-2">
            {all
              ? "We won’t send you any more of these emails. Account emails still arrive: sign-in links, password resets, new sign-in alerts and policy changes."
              : `You won’t get ${NAMES[view.one!]} at ${masked}. ${view.one === "recaps" ? "Recaps still appear in the app." : "Everything else stays as it was."}`}
          </p>
          {error}
          <div className="flex flex-wrap gap-2.5">
            <Button
              variant="secondary"
              size="xl"
              disabled={status === "saving"}
              onClick={async () => {
                if (await save(view.prev)) setView({ kind: "prefs" });
              }}
            >
              {all ? "Resubscribe" : "Undo"}
            </Button>
            <Button variant="ghost" size="xl" className="text-lime-text" onClick={() => setView({ kind: "prefs" })}>
              Manage all email settings
            </Button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-[680px] flex-1 flex-col gap-7 px-5 pt-[clamp(40px,7vw,80px)] pb-24">
      <div className="flex flex-col gap-3.5">
        <span className="eyebrow">Email settings</span>
        <h1 className="m-0 font-serif text-[clamp(40px,7vw,64px)] leading-[.98] font-normal tracking-[-0.02em] text-balance">
          Choose what lands in <em className="text-lime-text">your inbox.</em>
        </h1>
        <p className="m-0 text-ink-2">
          For <strong className="font-semibold text-ink">{masked}</strong>. No sign-in needed; this link only changes
          email settings.
        </p>
      </div>
      <div className="flex flex-col rounded-[20px] border border-line bg-tile">
        {ROWS.map(([k, label, desc], i) => (
          <div key={k} className={`flex items-center gap-4 px-[22px] py-[18px] ${i ? "border-t border-line" : ""}`}>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-[15px] font-semibold">{label}</span>
              <span className="text-sm text-pretty text-muted">{desc}</span>
            </span>
            <Switch
              on={on[k]}
              label={label}
              onToggle={() => {
                setOn((p) => ({ ...p, [k]: !p[k] }));
                setStatus("idle");
              }}
            />
          </div>
        ))}
        <div className="flex items-center gap-4 rounded-b-[20px] border-t border-line bg-tile-2 px-[22px] py-[18px]">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-[15px] font-semibold">Account and security</span>
            <span className="text-sm text-pretty text-muted">
              Sign-in links, password resets and new sign-in alerts. These always arrive, because they protect your
              account.
            </span>
          </span>
          <span className="text-[13px] font-semibold whitespace-nowrap text-muted">Always on</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Button size="xl" disabled={status === "saving"} onClick={() => void save(on)}>
          {status === "saving" ? "Saving…" : "Save changes"}
        </Button>
        <button
          type="button"
          disabled={status === "saving"}
          onClick={async () => {
            const prev = on;
            if (await save(OFF)) setView({ kind: "done", one: null, prev });
          }}
          className="cursor-pointer border-0 bg-transparent p-0 text-sm font-semibold text-ink-2 underline decoration-line-2 underline-offset-[3px]"
        >
          Unsubscribe from all
        </button>
        {status === "saved" && (
          <span role="status" className="text-sm font-semibold text-lime-text">
            Saved
          </span>
        )}
      </div>
      {error}
      <p className="m-0 text-sm text-pretty text-muted">
        Push notifications are separate, in the app under Settings › Notifications.
      </p>
    </main>
  );
}
