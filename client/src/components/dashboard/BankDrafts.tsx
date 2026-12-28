"use client";

// Bank message drafts (v10 handoff §1): texts an iPhone Shortcut forwarded to /api/ingest/sms. A
// notice says how many are waiting; the review sheet logs each through Log expense / Record income
// (prefilled, category guessed from past entries for the same payee, or picked on the chip),
// marks it already logged, or dismisses it, with Undo. Nothing counts until logged.

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";
import { Check, ChevronDown, CreditCard as CardIcon, MessageSquareText, Smartphone, X } from "lucide-react";
import Link from "next/link";
import { createClient } from "@/utils/supabase/client";
import { formatExact } from "@/lib/money.mjs";
import { guessCategory } from "@/lib/bankSms.mjs";
import { addDaysStr, shortDate } from "@/lib/cycle.mjs";
import { useModalBehavior, useScrimClose } from "../ui/useModalBehavior";
import type { PopupContext } from "./popups/context";

export type BankDraft = {
  id: string;
  kind: "debit" | "card" | "credit";
  amount: number;
  currency: string;
  payee: string | null;
  last4: string | null;
  card_id: string | null;
  upi_ref: string | null;
  sms_date: string;
  dedupe_key: string;
  created_at: string;
};

const ACT =
  "flex h-9 flex-none cursor-pointer items-center rounded-full px-3.5 text-[13px] font-semibold whitespace-nowrap";

export default function BankDrafts({
  ctx,
  offline,
  onLog,
}: {
  ctx: PopupContext;
  /** Hidden offline (handoff §1.1): nothing here works without the server. */
  offline: boolean;
  /** Open Log expense or Record income for this draft, with its category. */
  onLog: (draft: BankDraft, categoryId: string | null, reimburse?: boolean) => void;
}) {
  const [drafts, setDrafts] = useState<BankDraft[]>([]);
  const [open, setOpen] = useState(false);
  // Category picked on the chip, per draft: changes the draft on this screen only.
  const [picked, setPicked] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const { data, error } = await createClient()
      .from("bank_drafts")
      .select("id, kind, amount, currency, payee, last4, card_id, upi_ref, sms_date, dedupe_key, created_at")
      .eq("status", "new")
      .order("sms_date", { ascending: false })
      .order("created_at", { ascending: false });
    if (error) return;
    setDrafts((data ?? []).map((d) => ({ ...d, amount: Number(d.amount) })) as BankDraft[]);
    const url = new URL(window.location.href);
    if (url.searchParams.get("bankMessages") === "1") {
      url.searchParams.delete("bankMessages");
      window.history.replaceState(window.history.state, "", url);
      if (data?.length) setOpen(true);
    }
  }, []);
  // Reloads whenever the ledger changes (a draft was logged, or an Undo put one back).
  useEffect(() => void load(), [load, ctx.transactions]);

  const close = () => setOpen(false);
  const { ref, mounted, shown } = useModalBehavior<HTMLDivElement>(open, close);
  const scrim = useScrimClose(close);

  const flexible = ctx.categories.filter((c) => c.type === "flexible" && c.is_active !== false);
  // Only a flexible category can be a guess: the chip lists those.
  const guesses = new Map(
    drafts.map((d) => {
      const g = guessCategory(d.payee, ctx.transactions, ctx.today);
      return [d.id, flexible.some((c) => c.id === g) ? g : null];
    }),
  );

  // Already logged and Dismiss both take the draft off the list; Undo puts it back where it was.
  const remove = async (d: BankDraft, already: boolean) => {
    const supabase = createClient();
    setDrafts((list) => list.filter((x) => x.id !== d.id));
    const { error } = await supabase.rpc("dismiss_bank_draft", { p_draft: d.id });
    if (error) return void load();
    const name = d.payee ?? "Bank message";
    await ctx.saved(already ? `${name} marked as already logged` : `${name} draft dismissed`, async () => {
      const r = await supabase.rpc("dismiss_bank_draft", { p_draft: d.id, p_dismiss: false });
      await load();
      return r;
    });
  };

  const when = (d: BankDraft) => {
    const day =
      d.sms_date === ctx.today
        ? "Today"
        : d.sms_date === addDaysStr(ctx.today, -1)
          ? "Yesterday"
          : shortDate(d.sms_date);
    // The text's time: when it arrived, if that was the same day.
    const at = new Date(d.created_at);
    const sameDay = at.toLocaleDateString("en-CA") === d.sms_date;
    return sameDay ? `${day}, ${at.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit" })}` : day;
  };
  const via = (d: BankDraft) => {
    if (d.kind === "credit") return "Received";
    if (d.kind === "debit") return "UPI";
    const card = d.card_id ? ctx.cards.find((c) => c.id === d.card_id) : undefined;
    return `${card?.name ?? "Card"}${d.last4 ? ` ••${d.last4}` : ""}`;
  };

  return (
    <>
      {!offline && drafts.length > 0 && (
        <div
          data-testid="bank-drafts"
          className="flex items-center gap-3 rounded-[14px] border border-lime bg-tile py-2.5 pr-2.5 pl-3.5"
        >
          <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-lime-soft text-lime-text">
            <MessageSquareText size={17} aria-hidden />
          </span>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-[15px] font-bold">
              {drafts.length} bank {drafts.length === 1 ? "message" : "messages"} to review
            </span>
            <span className="text-[13px] text-pretty text-muted">
              Drafts from your bank texts. Nothing is logged until you say so.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="h-10 flex-none cursor-pointer rounded-full border-0 bg-lime px-4 text-[13px] font-bold text-lime-ink transition-transform active:scale-[.97]"
          >
            Review
          </button>
        </div>
      )}

      {mounted &&
        createPortal(
          <div
            {...scrim}
            className={clsx(
              "fixed inset-0 z-60 flex items-center justify-center bg-scrim p-6 transition-opacity duration-200 max-[640px]:items-end max-[640px]:p-0",
              shown ? "opacity-100" : "opacity-0",
            )}
          >
            <div
              ref={ref}
              role="dialog"
              aria-modal="true"
              aria-labelledby="bank-drafts-title"
              className={clsx(
                "flex max-h-[calc(100vh-48px)] w-full max-w-[580px] flex-col overflow-x-hidden overflow-y-auto overscroll-contain rounded-[22px] border border-line-2 bg-tile shadow-[0_30px_80px_-30px_rgba(0,0,0,.8)] transition-transform duration-[340ms] ease-spring max-[640px]:h-[88vh] max-[640px]:max-h-[88vh] max-[640px]:rounded-b-none",
                !shown && "translate-y-4 scale-[.93] max-[640px]:translate-y-[70px] max-[640px]:scale-100",
              )}
            >
              <div className="sticky top-0 z-1 flex items-start gap-3 border-b border-line bg-tile px-[22px] pt-5 pb-4">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <h2 id="bank-drafts-title" className="m-0 font-serif text-[32px] leading-[1.1] font-normal">
                    Bank messages
                  </h2>
                  <span className="text-sm text-muted">
                    {drafts.length
                      ? `${drafts.length} ${drafts.length === 1 ? "draft" : "drafts"} from your bank texts`
                      : "Nothing waiting"}
                  </span>
                </div>
                <button
                  type="button"
                  data-autofocus
                  onClick={close}
                  aria-label="Close"
                  className="flex h-11 w-11 flex-none cursor-pointer items-center justify-center rounded-full border border-line bg-transparent text-ink-2 hover:text-ink"
                >
                  <X size={16} />
                </button>
              </div>

              {drafts.length ? (
                <ul className="m-0 flex list-none flex-col p-0">
                  {drafts.map((d, i) => {
                    const credit = d.kind === "credit";
                    const guess = guesses.get(d.id) ?? null;
                    const cat = picked[d.id] ?? guess;
                    const label = picked[d.id] ? "Changed" : guess ? "Guessed" : "No guess";
                    const name = flexible.find((c) => c.id === cat)?.name;
                    return (
                      <li
                        key={d.id}
                        data-testid="bank-draft"
                        className={clsx("flex flex-col gap-2.5 px-[22px] py-4", i > 0 && "border-t border-line")}
                      >
                        <div className="flex items-center gap-3">
                          <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-tile-2 text-ink-2">
                            {d.kind === "card" ? (
                              <CardIcon size={16} aria-hidden />
                            ) : (
                              <Smartphone size={16} aria-hidden />
                            )}
                          </span>
                          <div className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate font-semibold">
                              {d.payee ?? (credit ? "Bank credit" : "Payment")}
                            </span>
                            <span className="truncate text-[13px] text-muted">
                              {via(d)} · {when(d)}
                            </span>
                          </div>
                          <span className="tabular flex-none font-serif text-[28px] leading-none">
                            {credit ? "+" : ""}
                            {formatExact(d.amount, d.currency)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pl-12">
                          {!credit && (
                            <>
                              <span className="relative flex h-[34px] items-center rounded-full border border-dashed border-line-2 pr-[30px] pl-3 text-[13px] font-semibold whitespace-nowrap">
                                {name ?? "Pick a category"}
                                <ChevronDown size={14} aria-hidden className="absolute right-2.5 text-muted" />
                                <select
                                  aria-label={`Category for ${d.payee ?? "this draft"}`}
                                  value={cat ?? ""}
                                  onChange={(e) => setPicked((p) => ({ ...p, [d.id]: e.target.value }))}
                                  className="absolute inset-0 cursor-pointer opacity-0"
                                >
                                  {!cat && <option value="">Pick a category</option>}
                                  {flexible.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                              </span>
                              <span className="text-xs text-muted">{label}</span>
                            </>
                          )}
                          <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => void remove(d, false)}
                              className={clsx(ACT, "border-0 bg-transparent text-muted hover:text-ink")}
                            >
                              Dismiss
                            </button>
                            <button
                              type="button"
                              onClick={() => void remove(d, true)}
                              className={clsx(ACT, "border border-line-2 bg-transparent hover:border-ink-2")}
                            >
                              Already logged
                            </button>
                            {credit && (
                              <button
                                type="button"
                                onClick={() => {
                                  close();
                                  onLog(d, null, true);
                                }}
                                className={clsx(ACT, "border border-line-2 bg-transparent hover:border-ink-2")}
                              >
                                Link reimbursement
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                close();
                                onLog(d, cat || null);
                              }}
                              className={clsx(ACT, "border-0 bg-lime font-bold text-lime-ink active:scale-[.97]")}
                            >
                              {credit ? "Record income" : "Log"}
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-[22px] py-12 text-center">
                  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-lime-soft text-lime-text">
                    <Check size={20} aria-hidden />
                  </span>
                  <span className="font-serif text-[28px] leading-none">All caught up</span>
                  <span className="max-w-[320px] text-sm text-pretty text-muted">
                    New bank texts show up here as drafts. You decide what gets logged.
                  </span>
                </div>
              )}

              <div className="mt-auto flex flex-col gap-2 border-t border-line px-[22px] pt-3.5 pb-[calc(16px+env(safe-area-inset-bottom))]">
                <span className="text-xs text-pretty text-muted">
                  Review each message before saving it. Already logged and Dismiss remove the draft without adding
                  anything.
                </span>
                <Link href="/settings?s=notif&f=bank-msgs" className="self-start text-[13px] font-semibold">
                  Bank message settings
                </Link>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
