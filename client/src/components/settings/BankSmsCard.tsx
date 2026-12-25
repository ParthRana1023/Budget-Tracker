"use client";

// Settings › Notifications › Bank messages (v10 handoff §2): the switch that makes (and revokes) the
// token an iPhone Shortcut sends with each bank text, the last 4 digits that tie card texts to a
// card, and the link to the setup guide. The token is shown once, when made. Only its hash is kept, and no
// part of it is stored anywhere else: afterwards the box shows when it was made and last used.

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, ChevronRight, Copy } from "lucide-react";
import { BANK_SMS_GUIDE } from "@/components/site/docLinks";
import { createClient } from "@/utils/supabase/client";
import type { CreditCard } from "../dashboard/types";
import { shortDate } from "@/lib/cycle.mjs";
import { Switch } from "../dashboard/popups/parts";
import { SAVE_ERROR, SaveState, useSave } from "./parts";

const NOTICE_VERSION = "bank-sms-v1";

const day = (iso: string) => `${shortDate(iso.slice(0, 10))} ${iso.slice(0, 4)}`;
const ROW = "flex flex-col gap-3 px-6 py-[18px] max-[480px]:px-[18px]";

type Token = { created_at: string; last_used_at: string | null } | null;
/** Which note sits beside Make new token. */
type Note = "default" | "first" | "replaced";

export default function BankSmsCard({ cards, onTurnOff }: { cards: CreditCard[]; onTurnOff?: () => void }) {
  const [token, setToken] = useState<Token | undefined>(undefined);
  const [fresh, setFresh] = useState<string | null>(null);
  const [note, setNote] = useState<Note>("default");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cleared, setCleared] = useState(false);
  const [last4, setLast4] = useState<Record<string, string>>({});
  const { status, run } = useSave();
  const live = cards.filter((c) => !c.archived_at);

  useEffect(() => {
    const supabase = createClient();
    void supabase
      .from("ingest_tokens")
      .select("created_at, last_used_at")
      .maybeSingle()
      .then(({ data }) => setToken(data ?? null));
    void supabase
      .from("credit_cards")
      .select("id, last4")
      .is("archived_at", null)
      .then(({ data }) => setLast4(Object.fromEntries((data ?? []).map((c) => [c.id, c.last4 ?? ""]))));
  }, []);

  const make = async (first: boolean) => {
    let made: unknown = null;
    const ok = await run(async () => {
      const r = await createClient().rpc("set_bank_sms_privacy", { p_enabled: true, p_notice_version: NOTICE_VERSION });
      made = r.data;
      return { error: r.error ?? (typeof r.data === "string" ? null : new Error("no token")) };
    });
    if (!ok) return;
    setFresh(made as string);
    setCopied(false);
    setNote(first ? "first" : "replaced");
    setToken({ created_at: new Date().toISOString(), last_used_at: null });
  };
  const turnOff = async () => {
    const ok = await run(async () =>
      createClient().rpc("set_bank_sms_privacy", { p_enabled: false, p_notice_version: NOTICE_VERSION }),
    );
    if (!ok) return;
    setFresh(null);
    setNote("default");
    setToken(null);
    onTurnOff?.();
  };

  const clearPending = async () => {
    setCleared(false);
    const ok = await run(async () => createClient().from("bank_drafts").delete().eq("status", "new"));
    if (ok) setCleared(true);
  };
  const saveLast4 = async (id: string, value: string) => {
    if (value !== "" && !/^\d{4}$/.test(value)) return setError("Enter the card’s last 4 digits, or leave it empty.");
    setError(null);
    const { error } = await createClient()
      .from("credit_cards")
      .update({ last4: value || null })
      .eq("id", id);
    if (error) setError(SAVE_ERROR);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fresh!);
      setCopied(true);
    } catch {}
  };

  const on = !!token;
  return (
    <section id="bank-msgs" tabIndex={-1} data-testid="bank-sms-settings" className="flex scroll-mt-24 flex-col gap-3">
      <h3 className="m-0 pt-2.5 text-xs font-semibold tracking-[.09em] text-muted uppercase">Bank messages</h3>
      <div className="flex flex-col divide-y divide-line rounded-[18px] border border-line bg-tile">
        <div className="flex items-center gap-3.5 px-6 py-[18px] max-[480px]:px-[18px]">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-semibold">Turn bank texts into drafts</span>
            <span className="text-[13px] text-pretty text-muted">
              Your iPhone sends the full text of matching alerts to SaveFirst. We read it to prepare a draft and store
              the transaction details without storing the message text. Turning this on authorizes forwarding. Turn it
              off any time to stop new drafts.
            </span>
          </div>
          <SaveState status={status} />
          <Switch
            on={on}
            label="Turn bank texts into drafts"
            disabled={token === undefined || status === "saving"}
            onToggle={() => void (on ? turnOff() : make(true))}
          />
        </div>
        <div className={`${ROW} flex-wrap items-center justify-between gap-3`}>
          <p className="m-0 text-[13px] text-muted" role="status">
            {cleared
              ? "Pending bank drafts cleared."
              : "Clearing pending drafts removes them from your review list. Logged entries stay in Ledger."}
          </p>
          <button
            type="button"
            onClick={() => void clearPending()}
            disabled={status === "saving"}
            className="h-10 flex-none cursor-pointer rounded-full border border-line-2 px-4 text-[13px] font-semibold disabled:opacity-60"
          >
            Clear pending drafts
          </button>
        </div>

        {on && (
          <div className={ROW}>
            <span className="text-sm font-semibold">Your token</span>
            {fresh ? (
              <>
                <div className="flex items-center gap-3 rounded-xl border border-warn bg-warn-soft py-2 pr-2 pl-3.5">
                  <code data-testid="ingest-token" className="min-w-0 flex-1 truncate font-mono text-[13px]">
                    {fresh}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copy()}
                    className="flex h-9 flex-none cursor-pointer items-center gap-1.5 rounded-full border-0 bg-ink px-3.5 text-[13px] font-semibold text-bg"
                  >
                    {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
                <span className="text-[13px] font-semibold text-pretty text-warn">
                  Shown once. Copy it into the Shortcut now; you won’t see it again.
                </span>
              </>
            ) : (
              <div
                data-testid="ingest-token-made"
                className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line-2 px-3.5 py-2.5 text-[13px]"
              >
                <span className="font-mono text-muted">sf_••••••••</span>
                <span className="text-ink-2">
                  Made {day(token!.created_at)} · Last used {token!.last_used_at ? day(token!.last_used_at) : "never"}
                </span>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
              <button
                type="button"
                disabled={status === "saving"}
                onClick={() => void make(false)}
                className="flex h-10 flex-none cursor-pointer items-center rounded-full border border-line-2 bg-transparent px-4 text-[13px] font-semibold whitespace-nowrap hover:border-ink-2 disabled:cursor-default disabled:opacity-60"
              >
                Make new token
              </button>
              <span className="flex-[1_1_200px] text-[13px] text-pretty text-muted">
                {note === "first"
                  ? "Paste it into the Shortcut’s Authorization header."
                  : note === "replaced"
                    ? "The old token has stopped working. Replace it in the Shortcut’s Authorization header."
                    : "Lost it? A new token stops the old one working."}
              </span>
            </div>
          </div>
        )}

        <div className={ROW}>
          <div className="flex flex-col">
            <span className="text-sm font-semibold">Credit cards · last 4 digits</span>
            <span className="text-[13px] text-pretty text-muted">
              Matches a text to the right card. Without it, the draft says Card.
            </span>
          </div>
          {live.length ? (
            live.map((c) => (
              <div key={c.id} className="flex items-center gap-3">
                <label htmlFor={`l4-${c.id}`} className="min-w-0 flex-1 truncate text-sm">
                  {c.name}
                </label>
                <input
                  id={`l4-${c.id}`}
                  aria-label={`${c.name}: last 4 digits`}
                  className="h-10 w-[100px] rounded-xl border border-line-2 bg-bg text-center font-mono text-base tracking-[.2em] outline-none focus:border-lime focus:shadow-[0_0_0_3px_var(--lime-soft)]"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="0000"
                  value={last4[c.id] ?? ""}
                  onChange={(e) => setLast4({ ...last4, [c.id]: e.target.value.replace(/\D/g, "") })}
                  onBlur={(e) => void saveLast4(c.id, e.target.value)}
                />
              </div>
            ))
          ) : (
            <a href="/settings?s=card" className="self-start text-[13px] font-semibold">
              Add a card in Credit cards
            </a>
          )}
          {error && (
            <p role="alert" className="m-0 text-[13px] font-semibold text-danger">
              {error}
            </p>
          )}
        </div>

        <div className={ROW}>
          {on && (
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-sm font-semibold">Shortcut URL</span>
              <code className="text-[13px] break-all text-ink-2">{window.location.origin}/api/ingest/sms</code>
            </div>
          )}
          <Link
            href={BANK_SMS_GUIDE}
            target="_blank"
            rel="noopener"
            className="inline-flex items-center gap-1 self-start text-sm font-semibold"
          >
            <span className="underline underline-offset-4">iPhone Shortcut setup guide (opens in a new tab)</span>
            <ChevronRight size={16} className="shrink-0" aria-hidden />
          </Link>
        </div>
      </div>
    </section>
  );
}
