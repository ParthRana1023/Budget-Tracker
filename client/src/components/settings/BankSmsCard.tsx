"use client";

// Settings › Notifications › Bank messages (v10): the ingest token an iOS Shortcut sends with each
// bank SMS, the last 4 digits that tie card alerts to a card, and how to set the Shortcut up.
// The token is shown once, when made; only its hash is kept.
// shortcut: plain layout; the designed screen comes from the Claude Design handoff.

import { useEffect, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import type { CreditCard } from "../dashboard/types";
import { shortDate } from "@/lib/cycle.mjs";
import { BTN_LINE, BTN_LINK, Card, INPUT, Row, SAVE_ERROR } from "./parts";

const day = (iso: string) => shortDate(iso.slice(0, 10));

type Token = { created_at: string; last_used_at: string | null } | null;

export default function BankSmsCard({ cards }: { cards: CreditCard[] }) {
  const [token, setToken] = useState<Token | undefined>(undefined);
  const [shown, setShown] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [last4, setLast4] = useState<Record<string, string>>({});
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

  const make = async () => {
    setBusy(true);
    setError(null);
    const { data, error } = await createClient().rpc("create_ingest_token");
    setBusy(false);
    if (error || typeof data !== "string") return setError(SAVE_ERROR);
    setShown(data);
    setCopied(false);
    setToken({ created_at: new Date().toISOString(), last_used_at: null });
  };
  const revoke = async () => {
    setBusy(true);
    const { error } = await createClient().from("ingest_tokens").delete().not("user_id", "is", null);
    setBusy(false);
    if (error) return setError(SAVE_ERROR);
    setShown(null);
    setToken(null);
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
      await navigator.clipboard.writeText(shown!);
      setCopied(true);
    } catch {}
  };

  const url = typeof window === "undefined" ? "/api/ingest/sms" : `${window.location.origin}/api/ingest/sms`;
  return (
    <section data-testid="bank-sms-settings" className="flex flex-col gap-3">
      <span className="eyebrow pt-2.5">Bank messages</span>
      <p className="m-0 text-[13px] text-pretty text-muted">
        An iPhone Shortcut can send your bank’s SMS here. Each one waits on the Dashboard for you to log or dismiss;
        nothing counts until you do.
      </p>
      <Card>
        <Row
          label="Shortcut token"
          help={
            token === undefined
              ? "Checking…"
              : token
                ? `Made ${day(token.created_at)}${token.last_used_at ? ` · last used ${day(token.last_used_at)}` : " · not used yet"}`
                : "No token yet. Make one, then paste it into the Shortcut."
          }
        >
          <div className="flex items-center gap-3">
            <button
              type="button"
              className={BTN_LINE}
              disabled={busy || token === undefined}
              onClick={() => void make()}
            >
              {token ? "Make a new token" : "Make a token"}
            </button>
            {token && (
              <button type="button" className={BTN_LINK} disabled={busy} onClick={() => void revoke()}>
                Turn off
              </button>
            )}
          </div>
        </Row>
        {shown && (
          <div className="flex flex-col gap-2 px-6 py-5">
            <span className="text-sm font-semibold">Copy it now. It won’t be shown again.</span>
            <div className="flex flex-wrap items-center gap-3">
              <code
                data-testid="ingest-token"
                className="min-w-0 flex-1 rounded-xl bg-tile-2 px-3 py-2 text-[13px] break-all"
              >
                {shown}
              </code>
              <button type="button" className={BTN_LINE} onClick={() => void copy()}>
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <span className="text-[13px] text-muted">
              Anyone with it can add messages to your list (never to your ledger). Make a new one if it leaks.
            </span>
          </div>
        )}
        {live.map((c) => (
          <Row key={c.id} label={`${c.name}: last 4 digits`} help="Ties this card’s SMS to it." htmlFor={`l4-${c.id}`}>
            <input
              id={`l4-${c.id}`}
              className={`${INPUT} w-28`}
              inputMode="numeric"
              maxLength={4}
              value={last4[c.id] ?? ""}
              onChange={(e) => setLast4({ ...last4, [c.id]: e.target.value.replace(/\D/g, "") })}
              onBlur={(e) => void saveLast4(c.id, e.target.value)}
            />
          </Row>
        ))}
        <div className="flex flex-col gap-2 px-6 py-5 text-[13px] text-ink-2">
          <span className="text-sm font-semibold text-ink">Set up the Shortcut</span>
          <ol className="m-0 flex flex-col gap-1 pl-5">
            <li>Shortcuts › Automation › New › Message. Message contains “debited”. Choose Run Immediately.</li>
            <li>
              Add Get Contents of URL: <code className="break-all">{url}</code>, method POST.
            </li>
            <li>Header Authorization: Bearer and your token. Request body JSON with text = Shortcut Input.</li>
            <li>Repeat for “spent” and “credited”. Never forward every message: OTPs stay on your phone.</li>
          </ol>
        </div>
        {error && (
          <p role="alert" className="m-0 px-6 py-4 text-[13px] font-semibold text-danger">
            {error}
          </p>
        )}
      </Card>
    </section>
  );
}
