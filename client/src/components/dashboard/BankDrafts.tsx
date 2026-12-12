"use client";

// Bank SMS drafts (v10): messages an iOS Shortcut forwarded to /api/ingest/sms. A notice says how
// many are waiting; the list logs each through Log expense / Record income (prefilled, category
// guessed from past entries for the same payee) or dismisses it. Nothing counts until logged.
// shortcut: plain layout; the designed badge and list come from the Claude Design handoff.

import { useCallback, useEffect, useState } from "react";
import { MessageSquareText } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { formatExact } from "@/lib/money.mjs";
import { guessCategory } from "@/lib/bankSms.mjs";
import { shortDate } from "@/lib/cycle.mjs";
import Dialog from "../ui/Dialog";
import { BTN_LINE, BTN_LINK } from "../settings/parts";
import type { PopupContext } from "./popups/context";

export type BankDraft = {
  id: string;
  kind: "debit" | "card" | "credit";
  amount: number;
  currency: string;
  payee: string | null;
  card_id: string | null;
  upi_ref: string | null;
  sms_date: string;
  dedupe_key: string;
};

const DAY = 86_400_000;
/** An entry of the same amount within a day either side: probably logged by hand already. */
const loggedAlready = (d: BankDraft, txs: PopupContext["transactions"]) =>
  txs.some(
    (t) =>
      t.type === (d.kind === "credit" ? "income" : "expense") &&
      Number(t.amount) === d.amount &&
      Math.abs(Date.parse(t.date) - Date.parse(d.sms_date)) <= DAY,
  );

export default function BankDrafts({
  ctx,
  onLog,
}: {
  ctx: PopupContext;
  /** Open Log expense or Record income for this draft, with its guessed category. */
  onLog: (draft: BankDraft, categoryId: string | null) => void;
}) {
  const [drafts, setDrafts] = useState<BankDraft[]>([]);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const { data } = await createClient()
      .from("bank_drafts")
      .select("id, kind, amount, currency, payee, card_id, upi_ref, sms_date, dedupe_key")
      .eq("status", "new")
      .order("sms_date", { ascending: false })
      .order("created_at", { ascending: false });
    setDrafts((data ?? []).map((d) => ({ ...d, amount: Number(d.amount) })) as BankDraft[]);
  }, []);
  // Reloads whenever the ledger changes (a draft was logged, or an Undo put one back).
  useEffect(() => void load(), [load, ctx.transactions]);
  useEffect(() => {
    if (open && drafts.length === 0) setOpen(false);
  }, [open, drafts.length]);

  if (drafts.length === 0) return null;

  const dismiss = async (d: BankDraft, already: boolean) => {
    const supabase = createClient();
    const { error } = await supabase.rpc("dismiss_bank_draft", { p_draft: d.id });
    if (error) return;
    await load();
    await ctx.saved(already ? "Marked as already logged" : "Bank message dismissed", async () => {
      const r = await supabase.rpc("dismiss_bank_draft", { p_draft: d.id, p_dismiss: false });
      await load();
      return r;
    });
  };

  return (
    <>
      <button
        type="button"
        data-testid="bank-drafts"
        onClick={() => setOpen(true)}
        className="flex w-full cursor-pointer items-center gap-3 rounded-[18px] border border-line bg-tile px-5 py-4 text-left"
      >
        <MessageSquareText size={18} aria-hidden className="flex-none text-ink-2" />
        <span className="flex-1 text-sm font-semibold">
          {drafts.length} bank {drafts.length === 1 ? "message" : "messages"} to review
        </span>
        <span className="text-[13px] font-semibold text-lime-text">Review</span>
      </button>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        eyebrow="From your bank SMS"
        title="Bank messages"
        showCancel={false}
        hint=""
      >
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
          {drafts.map((d) => {
            const already = loggedAlready(d, ctx.transactions);
            const card = d.card_id ? ctx.cards.find((c) => c.id === d.card_id) : undefined;
            const what = d.kind === "credit" ? "Received" : card ? `Card · ${card.name}` : d.upi_ref ? "UPI" : "Bank";
            return (
              <li
                key={d.id}
                data-testid="bank-draft"
                className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[14px] border border-line px-4 py-3"
              >
                <div className="flex min-w-0 flex-[1_1_180px] flex-col">
                  <span className="text-[15px] font-bold">
                    {d.kind === "credit" ? "+" : ""}
                    {formatExact(d.amount, d.currency)}
                    {d.payee ? ` · ${d.payee}` : ""}
                  </span>
                  <span className="text-[13px] text-muted">
                    {shortDate(d.sms_date)} · {what}
                    {already ? " · looks logged already" : ""}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    className={BTN_LINE}
                    onClick={() => {
                      setOpen(false);
                      onLog(d, guessCategory(d.payee, ctx.transactions, ctx.today));
                    }}
                  >
                    Log
                  </button>
                  <button type="button" className={BTN_LINK} onClick={() => void dismiss(d, already)}>
                    {already ? "Already logged" : "Dismiss"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </Dialog>
    </>
  );
}
