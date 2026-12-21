"use client";

import { useRef, useState } from "react";
import { SELECT } from "@/components/settings/parts";
import { BANK_SHORTCUT_PROFILES } from "./bankShortcutProfiles";
import { LINE_BUTTON } from "./DocPage";

const FIELD = "w-full rounded-xl border border-line-2 bg-bg px-3.5 py-2.5 text-base text-ink";

export default function BankShortcutPrompt() {
  const [bank, setBank] = useState("");
  const [debit, setDebit] = useState("");
  const [credit, setCredit] = useState("");
  const [origin, setOrigin] = useState("");
  const [feedback, setFeedback] = useState("");
  const output = useRef<HTMLTextAreaElement>(null);
  const profile = BANK_SHORTCUT_PROFILES.find((entry) => entry.id === bank);
  const phrases = [...new Set([debit.trim(), credit.trim()].filter(Boolean))];
  const triggerPhrases = phrases.length ? phrases : ["YOUR_BANK_KEYWORD"];
  const prompt = profile
    ? [
        `Create an iPhone shortcut named ${profile.id === "other" ? "SaveFirst Bank SMS" : `SaveFirst ${profile.name} SMS`}.`,
        `Add a separate incoming Message automation for each of these Message Contains phrases: ${triggerPhrases.map((phrase) => JSON.stringify(phrase)).join(", ")}. Set each to Run Immediately. Filter by message content only and run this same shortcut for each trigger.`,
        "Read the incoming message’s Content from Shortcut Input as text. Stop if the input is empty or contains a one-time password or verification code.",
        `Use Get Contents of URL to POST to ${origin}/api/ingest/sms. Set the Authorization header to Bearer REPLACE_WITH_SAVEFIRST_TOKEN. Use a JSON request body with one Text field named text, whose value is the original message content.`,
        "Keep the token placeholder literal so I can replace it after the shortcut is generated.",
      ].join("\n\n")
    : "";

  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      setFeedback("Prompt copied.");
    } catch {
      output.current?.focus();
      output.current?.select();
      setFeedback("Copy the selected prompt from the text field.");
    }
  }

  return (
    <div className="flex flex-col gap-4 rounded-[18px] border border-line bg-tile p-4 sm:p-6">
      <label className="flex flex-col gap-1.5 font-semibold">
        Bank
        <select
          className={`${SELECT} w-full font-normal`}
          value={bank}
          onChange={(event) => {
            const next = BANK_SHORTCUT_PROFILES.find((entry) => entry.id === event.target.value);
            setBank(next?.id ?? "");
            setDebit(next && next.id !== "other" ? next.debit : "");
            setCredit(next && next.id !== "other" ? next.credit : "");
            setOrigin(window.location.origin);
            setFeedback("");
          }}
        >
          <option value="">Choose your bank</option>
          {BANK_SHORTCUT_PROFILES.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {profile && (
        <>
          <p>
            {profile.id === "other"
              ? "Open a transaction alert in Messages and type a keyword or short phrase exactly as it appears. Enter at least one to replace the placeholder and copy the prompt."
              : "Use phrases from your own bank alerts. Leave a phrase empty to skip that automation."}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 font-semibold">
              Outgoing payment phrase
              <input
                className={FIELD}
                value={debit}
                onChange={(event) => {
                  setDebit(event.target.value);
                  setFeedback("");
                }}
              />
            </label>
            <label className="flex flex-col gap-1.5 font-semibold">
              Incoming credit phrase
              <input
                className={FIELD}
                value={credit}
                onChange={(event) => {
                  setCredit(event.target.value);
                  setFeedback("");
                }}
              />
            </label>
          </div>
          {prompt && (
            <>
              <label className="flex flex-col gap-1.5 font-semibold">
                Shortcuts prompt
                <textarea
                  ref={output}
                  className={`${FIELD} min-h-48 resize-y font-mono text-sm font-normal`}
                  value={prompt}
                  readOnly
                  rows={8}
                />
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className={`${LINE_BUTTON} cursor-pointer bg-transparent disabled:cursor-default disabled:opacity-50`}
                  disabled={!phrases.length}
                  onClick={() => void copy()}
                >
                  Copy prompt
                </button>
                <span role="status" className="text-sm text-muted">
                  {feedback}
                </span>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
