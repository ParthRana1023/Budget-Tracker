"use client";

// Settings › Data › Import CSV (handoff v5 §7, Settings.dc.html, screenshots 06–09): Choose file →
// Check rows → Cards (only when the file has credit-card rows) → Done. Every credit-card entry goes
// on a card; new cards are added in the same call as the entries (all or nothing).

import { useState } from "react";
import { Check, CreditCard, FileUp, Plus, TriangleAlert } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { cardGroups, checkImport, needsCard, withCards } from "@/lib/csvImport.mjs";
import { shortDate } from "@/lib/cycle.mjs";
import { inr } from "@/lib/money.mjs";
import { DEFAULT_PAYMENT_METHOD, methodLabel } from "@/lib/paymentMethods.mjs";
import { fetchAllTransactions, importEntries } from "@/lib/settings.mjs";
import { errorFields, reportClientError } from "@/lib/log.mjs";
import Dialog from "../ui/Dialog";
import type { Category, CreditCard as Card } from "../dashboard/types";

const FAILED = "Couldn’t reach SaveFirst. Check your connection and try again.";
const SAMPLE = [
  "Date,Amount,Category,Note,Payment method,Card",
  "2026-11-12,1850,Groceries,BigBasket,UPI,",
  "2026-11-11,4200,Shopping,Croma,Credit card,HDFC Regalia",
  "2026-11-09,2300,Dining out,Toit,Credit card,HDFC Regalia",
  "2026-11-08,6400,Travel,IndiGo,Credit card,Axis Ace",
  "2026-11-06,999,Subscriptions,Netflix,Credit card,",
  "2026-11-05,640,Fuel,Indian Oil,Cash,",
  "2026-11-03,1250,Pets,Supertails,Credit card,Axis Ace",
  "not a date,500,Groceries,Bad row,UPI,",
].join("\n");
const DAYS = [
  ...Array.from({ length: 28 }, (_, i) => ({ v: String(i + 1), l: String(i + 1) })),
  { v: "31", l: "31 (or last day)" },
];
const FIELD =
  "h-12 w-full min-w-0 rounded-xl border border-line-2 bg-tile-2 px-3.5 text-[15px] text-ink outline-none focus:border-lime focus:shadow-[0_0_0_3px_var(--lime-soft)]";

type Step = "file" | "review" | "cards" | "done";
type Pick = { v: string; auto: boolean; name: string; stmt: string; due: string };
type Checked = ReturnType<typeof checkImport> & { file: string };

export default function ImportDialog({
  open,
  onClose,
  categories,
  cards,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  categories: Category[];
  cards: Card[];
  onImported: () => void;
}) {
  const [step, setStep] = useState<Step>("file");
  const [checked, setChecked] = useState<Checked | null>(null);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [gErr, setGErr] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState({ added: 0, cards: 0, duplicates: 0 });
  const live = cards.filter((c) => !c.archived_at);

  const close = () => {
    setStep("file");
    setChecked(null);
    setPicks({});
    setGErr({});
    setErr(null);
    onClose();
  };

  const load = async (text: string, name: string) => {
    setBusy(true);
    const existing = await fetchAllTransactions(createClient());
    setBusy(false);
    if (existing.error) return setErr(FAILED);
    const c = checkImport(text, { categories, existing: existing.data });
    if (c.error) return setErr(c.error);
    if (!c.rows.length && c.duplicates) return setErr("Everything in this file is already saved.");
    if (!c.rows.length)
      return setErr(
        "No rows could be read. Dates should look like 2026-11-14 or 14/11/2026, and amounts should be numbers.",
      );
    setErr(null);
    setChecked({ ...c, file: name });
    setPicks(
      Object.fromEntries(
        cardGroups(c.rows, live).map((g) => [
          g.key,
          { v: g.cardId ?? "", auto: g.matched, name: g.name, stmt: "", due: "" },
        ]),
      ),
    );
    setStep("review");
  };
  const pickFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) return setErr("That file is over 2 MB. Split it and import the parts.");
    await load(await f.text(), f.name);
  };

  const rows = checked?.rows ?? [];
  const credit = rows.filter((r) => r.type === "card_payment" || r.payment_method === "credit_card");
  const withCardStep = needsCard(rows);
  const groups = checked ? cardGroups(rows, live) : [];
  const newCount = Object.values(picks).filter((p) => p.v === "new").length;
  const total = rows.reduce((s, r) => s + r.amount, 0);

  const commit = async () => {
    if (!checked) return;
    if (!navigator.onLine) return setErr(FAILED);
    const newCards = groups
      .filter((g) => picks[g.key]?.v === "new")
      .map((g, i) => ({
        key: `new${i}`,
        group: g.key,
        name: picks[g.key].name.trim(),
        statement_day: +picks[g.key].stmt,
        due_day: +picks[g.key].due,
      }));
    const byGroup = Object.fromEntries(
      groups.map((g) => {
        const n = newCards.find((c) => c.group === g.key);
        return [g.key, n ? { newKey: n.key } : { cardId: picks[g.key]?.v || null }];
      }),
    );
    setBusy(true);
    const r = await importEntries(
      createClient(),
      withCards(rows, byGroup),
      newCards.map(({ key, name, statement_day, due_day }) => ({ key, name, statement_day, due_day })),
    );
    setBusy(false);
    if (r.error) {
      reportClientError("import_entries_failed", { ...errorFields(r.error), rowsCount: rows.length });
      return setErr(`Nothing was imported. ${r.error.message ?? FAILED}`);
    }
    setResult({ added: r.added, cards: r.cards, duplicates: r.duplicates });
    setErr(null);
    setStep("done");
    onImported();
  };

  const next = () => {
    if (step === "review") return withCardStep ? setStep("cards") : void commit();
    if (step === "cards") {
      const errs: Record<string, string> = {};
      const names = new Set(live.map((c) => c.name.trim().toLowerCase()));
      for (const g of groups) {
        const p = picks[g.key];
        if (!p?.v) errs[g.key] = "Choose a card or add a new one.";
        else if (p.v === "new") {
          const nm = p.name.trim().toLowerCase();
          if (!nm) errs[g.key] = "Give the new card a name.";
          else if (names.has(nm)) errs[g.key] = "You already have a card with that name. Pick it from the list.";
          else if (!p.stmt || !p.due) errs[g.key] = "Pick the statement and due days.";
          else names.add(nm);
        }
      }
      setGErr(errs);
      if (Object.keys(errs).length) return setErr("Every credit card entry needs a card.");
      setErr(null);
      return void commit();
    }
    if (step === "done") close();
  };

  const steps: Array<[Step, string]> = [
    ["file", "Choose file"],
    ["review", "Check rows"],
    ...(withCardStep || step === "cards" ? [["cards", "Cards"] as [Step, string]] : []),
    ["done", "Done"],
  ];
  const ix = steps.findIndex(([k]) => k === step);
  const catName = (n: string) => categories.find((c) => c.name.toLowerCase() === n.toLowerCase())?.name;
  const unknown = checked?.unknownCategories ?? 0;
  const skipped = checked?.skipped ?? [];
  const notes = [
    skipped.length
      ? `${skipped.length} ${skipped.length === 1 ? "row" : "rows"} skipped (row ${skipped
          .slice(0, 4)
          .map((s) => s.line)
          .join(", ")}${skipped.length > 4 ? "…" : ""}): ${skipped
          .map((s) => s.reason)
          .filter((r, i, a) => a.indexOf(r) === i)
          .join("; ")}.`
      : "",
    unknown
      ? `${unknown} ${unknown === 1 ? "entry uses a category" : "entries use categories"} you don’t have. ${unknown === 1 ? "It goes" : "They go"} to Uncategorised; you can change ${unknown === 1 ? "it" : "them"} later.`
      : "",
    checked?.duplicates
      ? `${checked.duplicates} ${checked.duplicates === 1 ? "entry is" : "entries are"} already saved, so ${checked.duplicates === 1 ? "it’s" : "they’re"} skipped.`
      : "",
  ].filter(Boolean);
  const submitLabel =
    step === "file"
      ? "Choose a file"
      : step === "review"
        ? withCardStep
          ? "Next: cards"
          : `Import ${rows.length}`
        : step === "cards"
          ? newCount
            ? `Add ${newCount} ${newCount === 1 ? "card" : "cards"} and import`
            : `Import ${rows.length}`
          : "Done";

  return (
    <Dialog
      open={open}
      onClose={close}
      eyebrow="Data · CSV"
      title="Import entries"
      size="lg"
      error={err}
      busy={busy}
      hint="All entries go in together, or none do"
      submitLabel={submitLabel}
      onSubmit={() => (step === "file" ? document.getElementById("imp-file")?.click() : next())}
      showCancel={step === "review" || step === "cards"}
      cancelLabel="Back"
      onCancel={() => {
        setErr(null);
        setStep(step === "cards" ? "review" : "file");
      }}
    >
      <ol aria-label="Import steps" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
        {steps.map(([k, l], i) => (
          <li
            key={k}
            aria-current={i === ix ? "step" : undefined}
            className="flex h-[30px] items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold"
            style={{
              borderColor: i === ix ? "var(--ink)" : "var(--line)",
              background: i < ix ? "var(--lime-soft)" : i === ix ? "var(--ink)" : "transparent",
              color: i === ix ? "var(--bg)" : i < ix ? "var(--ink)" : "var(--muted)",
            }}
          >
            <span className="tabular">{i + 1}</span>
            {l}
          </li>
        ))}
      </ol>

      {step === "file" && (
        <>
          <p className="m-0 text-sm text-pretty text-ink-2">
            Columns: Date, Amount, Category, Note, Payment method and an optional Card column. Nothing is added until
            you confirm.
          </p>
          <label
            htmlFor="imp-file"
            className="relative flex min-h-[150px] cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-line-2 bg-tile-2 p-5 text-center hover:border-ink-2"
          >
            <FileUp size={26} aria-hidden className="text-ink-2" />
            <span className="font-semibold">{busy ? "Checking…" : "Choose a CSV file"}</span>
            <span className="text-[13px] text-muted">Exported from SaveFirst, your bank or a spreadsheet</span>
            <input
              id="imp-file"
              type="file"
              accept=".csv,text/csv"
              aria-label="CSV file to import"
              className="absolute h-px w-px opacity-0"
              onChange={(e) => {
                void pickFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => void load(SAMPLE, "sample-statement.csv")}
            className="min-h-11 cursor-pointer self-start border-0 bg-transparent p-0 text-sm font-semibold text-lime-text"
          >
            Try it with a sample file
          </button>
        </>
      )}

      {step === "review" && checked && (
        <>
          <div className="flex flex-col gap-0.5">
            <span className="font-semibold">{checked.file}</span>
            <span className="tabular text-sm text-ink-2">
              {rows.length} {rows.length === 1 ? "entry" : "entries"} ready · {inr(total)}
              {credit.length ? ` · ${credit.length} on credit cards` : ""}
            </span>
          </div>
          {notes.map((t) => (
            <div
              key={t}
              className="flex items-start gap-2 rounded-xl bg-warn-soft px-3 py-2.5 text-[13px] text-pretty text-ink"
            >
              <TriangleAlert size={14} aria-hidden className="mt-[3px] flex-none text-warn" />
              {t}
            </div>
          ))}
          <div className="flex flex-col overflow-hidden rounded-[14px] border border-line">
            {rows.slice(0, 5).map((r, i) => (
              <div
                key={i}
                className="flex items-center gap-3 border-t border-line px-3.5 py-2.5 text-sm first:border-t-0"
              >
                <span className="tabular w-[52px] flex-none text-muted">{shortDate(r.date)}</span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-semibold">{r.note || "Imported"}</span>
                  <span className="text-xs text-muted">
                    {[
                      r.type === "income"
                        ? "Income"
                        : r.type === "card_payment"
                          ? "Card bill paid"
                          : (catName(r.category) ?? "Uncategorised"),
                      r.type === "expense" ? methodLabel(r.payment_method ?? DEFAULT_PAYMENT_METHOD) : "",
                      r.card ?? "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <span className="tabular flex-none font-semibold">{inr(r.amount)}</span>
              </div>
            ))}
            {rows.length > 5 && (
              <span className="border-t border-line px-3.5 py-2.5 text-[13px] text-muted">
                and {rows.length - 5} more
              </span>
            )}
          </div>
        </>
      )}

      {step === "cards" && (
        <>
          <p className="m-0 text-sm text-pretty text-ink-2">
            {credit.length} {credit.length === 1 ? "entry was" : "entries were"} paid by credit card. Choose which card
            each goes on so its bill is right. Names that match a card you have are picked for you.
          </p>
          {groups.map((g, i) => {
            const p = picks[g.key] ?? { v: "", auto: false, name: g.name, stmt: "", due: "" };
            const ge = gErr[g.key] ?? "";
            const up = (q: Partial<Pick>) => {
              setPicks({ ...picks, [g.key]: { ...p, ...q } });
              setGErr({ ...gErr, [g.key]: "" });
              setErr(null);
            };
            const opts = [...live.map((c) => ({ id: c.id, l: c.name })), { id: "new", l: "New card" }];
            return (
              <div
                key={g.key}
                role="group"
                aria-labelledby={`ig-h${i}`}
                className="flex flex-col gap-3 rounded-[14px] border bg-tile-2 px-4 py-3.5"
                style={{ borderColor: ge ? "var(--danger)" : "var(--line)" }}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span id={`ig-h${i}`} className="font-semibold">
                    {g.name ? `“${g.name}” in your file` : "No card named in your file"}
                  </span>
                  <span className="tabular text-[13px] text-muted">
                    {g.count} {g.count === 1 ? "entry" : "entries"} · {inr(g.total)}
                  </span>
                </div>
                <div className="flex flex-col gap-2">
                  <span id={`ig-s${i}`} className="eyebrow">
                    Goes on card
                  </span>
                  <div
                    role="radiogroup"
                    aria-labelledby={`ig-s${i}`}
                    aria-invalid={ge ? true : undefined}
                    className="flex flex-wrap gap-1.5"
                  >
                    {opts.map((o) => {
                      const on = p.v === o.id;
                      return (
                        <button
                          key={o.id}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => up({ v: o.id, auto: false })}
                          className="flex h-11 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-semibold text-ink"
                          style={{
                            borderColor: on ? "var(--lime)" : "var(--line-2)",
                            background: on ? "var(--lime-soft)" : "transparent",
                          }}
                        >
                          {o.id === "new" ? (
                            <Plus size={15} aria-hidden className="flex-none" />
                          ) : (
                            <CreditCard size={15} aria-hidden className="flex-none" />
                          )}
                          {o.l}
                        </button>
                      );
                    })}
                  </div>
                  {p.auto && p.v && p.v !== "new" && (
                    <span className="text-xs text-muted">Matched by name. Pick another if that’s wrong.</span>
                  )}
                </div>
                {p.v === "new" && (
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,140px),1fr))] gap-3 pt-1">
                    <div className="col-span-full flex flex-col gap-2">
                      <label htmlFor={`ig-n${i}`} className="eyebrow">
                        Card name
                      </label>
                      <input
                        id={`ig-n${i}`}
                        type="text"
                        maxLength={40}
                        value={p.name}
                        onChange={(e) => up({ name: e.target.value })}
                        className={FIELD}
                      />
                    </div>
                    {(
                      [
                        ["stmt", "Statement closes", `ig-st${i}`],
                        ["due", "Bill due", `ig-d${i}`],
                      ] as const
                    ).map(([k, label, id]) => (
                      <div key={k} className="flex flex-col gap-2">
                        <label htmlFor={id} className="eyebrow">
                          {label}
                        </label>
                        <select
                          id={id}
                          value={p[k]}
                          onChange={(e) => up({ [k]: e.target.value })}
                          className={`${FIELD} cursor-pointer px-3`}
                        >
                          <option value="">Day…</option>
                          {DAYS.map((d) => (
                            <option key={d.v} value={d.v}>
                              {d.l}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                )}
                {ge && (
                  <span role="alert" className="text-[13px] font-semibold text-danger">
                    {ge}
                  </span>
                )}
              </div>
            );
          })}
        </>
      )}

      {step === "done" && (
        <div className="flex flex-col items-start gap-2.5 py-2">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-lime">
            <Check size={20} aria-hidden className="text-lime-ink" />
          </span>
          <span className="font-serif text-[30px] leading-[1.05]">
            Imported {result.added} {result.added === 1 ? "entry" : "entries"}
          </span>
          <span className="text-sm text-pretty text-ink-2">
            {result.cards ? `Added ${result.cards} new ${result.cards === 1 ? "card" : "cards"} to Credit cards. ` : ""}
            Entries from earlier cycles are read-only. Anything in this or last cycle can still be edited.
          </span>
        </div>
      )}
    </Dialog>
  );
}
