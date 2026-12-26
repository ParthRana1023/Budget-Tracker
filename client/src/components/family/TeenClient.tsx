"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createClient } from "@/utils/supabase/client";
import { POLICY_VERSION, TERMS_VERSION } from "@/lib/policy.mjs";
import { toMajor, toMinor } from "@/lib/money.mjs";
import { setMeasurementChoice } from "@/lib/siteMeasurement.mjs";
import BankSmsCard from "@/components/settings/BankSmsCard";

export type TeenProfile = {
  status: "adult" | "invited" | "supervised" | "suspended" | "graduation";
  name: string;
  familyName: string | null;
  guardians: string[];
  smsApproved: boolean;
};
type Entry = {
  id: string;
  type: string;
  amount: number;
  date: string;
  category_id: string | null;
  payment_method: string | null;
  note: string | null;
  payee: string | null;
  source: string;
};
export type TeenData = {
  entries: Entry[];
  categories: { id: string; name: string; monthly_limit: number }[];
  goals: { id: string; name: string; target_amount: number }[];
  contributions: { goal_id: string; amount: number }[];
  investments: { id: string; kind: string; name: string; amount: number }[];
  drafts: { id: string; kind: string; amount: number; currency: string; payee: string | null; sms_date: string }[];
  totals: { id: string | null; amount: number }[];
};

const box = "rounded-2xl border border-line bg-tile p-5 sm:p-6";
const input = "min-h-11 w-full rounded-xl border border-line-2 bg-bg px-3 text-base";
const button =
  "min-h-11 rounded-full border border-line-2 px-4 text-sm font-semibold hover:bg-tile-2 disabled:opacity-50";
const heading = "font-serif text-3xl";
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const money = (amount: number) => currency.format(toMajor(amount, "INR"));
const methods = [
  ["other", "Other"],
  ["cash", "Cash"],
  ["upi", "UPI"],
  ["debit_card", "Debit card"],
  ["guardian_card", "Guardian’s card"],
] as const;
const holdingTypes = { fd: "Fixed deposit", mf: "Mutual fund", stock: "Shares" };

export default function TeenClient({
  profile,
  today,
  budget,
  userId,
}: {
  profile: TeenProfile;
  today: string;
  budget?: TeenData;
  userId: string;
}) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [entry, setEntry] = useState<Entry | null>(null);
  const [entryType, setEntryType] = useState("expense");
  const [deleteEntry, setDeleteEntry] = useState<string | null>(null);
  const holdingRequests = useRef<Record<string, string>>({});

  useEffect(() => {
    setMeasurementChoice(false);
  }, []);

  async function run(task: () => Promise<void>, success: string) {
    setBusy(true);
    setMessage("");
    try {
      await task();
      setMessage(success);
      router.refresh();
    } catch {
      setMessage("Could not save the change. Refresh and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function check(result: PromiseLike<{ error: unknown }>) {
    if ((await result).error) throw new Error("Save failed.");
  }

  function rpc(name: string, args?: Record<string, unknown>) {
    return check(createClient().rpc(name, args));
  }

  function submit(task: (data: FormData) => Promise<void>, message: string, reset = false) {
    return (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = event.currentTarget;
      const fields = new FormData(form);
      void run(async () => {
        await task(fields);
        if (reset) form.reset();
      }, message);
    };
  }

  function amount(data: FormData) {
    return toMinor(Number(data.get("amount")), "INR");
  }

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-7 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-5xl">{profile.name}’s budget</h1>
        {profile.status === "supervised" && (
          <Link
            href="/family"
            className="inline-flex min-h-11 items-center text-sm font-semibold text-lime-text underline"
          >
            Family
          </Link>
        )}
        <button
          type="button"
          className={button}
          disabled={busy}
          onClick={() =>
            void run(async () => {
              setMeasurementChoice(false);
              await check(createClient().auth.signOut());
              router.replace("/login");
            }, "Signed out.")
          }
        >
          Sign out
        </button>
      </header>
      <div role="status" className="sticky top-0 z-10 bg-bg text-sm text-ink-2">
        {message}
      </div>
      {profile.status === "suspended" && (
        <section className={box}>
          <h2 className={heading}>Supervision ended</h2>
          <p className="mt-2 text-sm text-ink-2">
            Your account is paused. You can use the privacy contact for access or deletion requests.
          </p>
          <Link href="/contact" className="mt-3 inline-block text-lime-text underline">
            Contact SaveFirst
          </Link>
        </section>
      )}
      {profile.status === "graduation" && (
        <form
          className={box + " space-y-3"}
          onSubmit={submit(async () => {
            await rpc("graduate_supervised_account", {
              p_terms_version: TERMS_VERSION,
              p_policy_version: POLICY_VERSION,
            });
            router.replace("/dashboard");
          }, "Your account is now independent.")}
        >
          <h2 className={heading}>Take control of your account</h2>
          <p className="text-sm text-ink-2">
            Guardian access has ended. Your ledger, goals and holdings stay with you.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" required />
            <span>
              I accept the{" "}
              <Link href="/terms" className="underline">
                Terms of service
              </Link>{" "}
              and have read the{" "}
              <Link href="/privacy" className="underline">
                Privacy policy
              </Link>
              .
            </span>
          </label>
          <button type="submit" className={button} disabled={busy}>
            Continue with my account
          </button>
        </form>
      )}
      {(profile.status === "invited" || profile.status === "supervised") && (
        <section className={box}>
          {profile.status === "invited" && (
            <>
              <h2 className={heading}>Family invitation</h2>
              <p className="mt-2 text-sm text-ink-2">
                {profile.familyName ? (
                  <>
                    You’re invited to join <strong>{profile.familyName}</strong> with a supervised account.
                  </>
                ) : (
                  "You’re invited to join your family with a supervised account."
                )}
              </p>
            </>
          )}
          {profile.status === "invited" ? (
            <h3 className="mt-4 font-semibold">What your guardians can see</h3>
          ) : (
            <h2 className={heading}>What your guardians can see</h2>
          )}
          <p className="mt-2 text-sm text-ink-2">
            {profile.guardians.join(", ")} can see your spending totals by category and your allowance history.
            Individual purchases, SMS drafts, payees, notes, goals and holdings are private.
          </p>
          {profile.status === "invited" && (
            <button
              type="button"
              className={button + " mt-3"}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await rpc("accept_supervised_account");
                  router.replace("/family");
                }, "Invitation accepted.")
              }
            >
              Accept family invitation
            </button>
          )}
        </section>
      )}
      {budget && (
        <>
          <section className={box}>
            <h2 className={heading}>This month</h2>
            <ul className="mt-2 divide-y divide-line">
              {budget.totals.map((total) => (
                <li key={total.id ?? "uncategorized"} className="flex justify-between gap-2 py-2 text-sm">
                  <span>{budget.categories.find((category) => category.id === total.id)?.name ?? "Uncategorized"}</span>
                  <span>{money(total.amount)}</span>
                </li>
              ))}
              <li className="flex justify-between gap-2 py-2 text-sm font-semibold">
                <span>Spent</span>
                <span>{money(budget.totals.reduce((sum, total) => sum + total.amount, 0))}</span>
              </li>
            </ul>
          </section>
          <form
            key={entry?.id ?? "add"}
            className={box + " grid gap-3 sm:grid-cols-2"}
            onSubmit={submit(
              async (data) => {
                await rpc("save_supervised_entry", {
                  p_id: entry?.id ?? null,
                  p_type: entry?.type ?? entryType,
                  p_amount: amount(data),
                  p_date: data.get("date"),
                  p_category: data.get("category") || null,
                  p_method: data.get("method") || "other",
                  p_note: data.get("note"),
                });
                setEntry(null);
              },
              entry ? "Entry updated." : "Entry recorded.",
              !entry,
            )}
          >
            <h2 className={heading + " sm:col-span-2"}>{entry ? "Edit entry" : "Record money in or out"}</h2>
            {!entry && (
              <label className="text-sm">
                Type
                <select className={input} value={entryType} onChange={(event) => setEntryType(event.target.value)}>
                  <option value="expense">Expense</option>
                  <option value="income">Income</option>
                </select>
              </label>
            )}
            <label className="text-sm">
              Amount (₹)
              <input
                className={input}
                name="amount"
                type="number"
                min=".01"
                max="1000000"
                step=".01"
                required
                defaultValue={entry ? toMajor(entry.amount, "INR") : undefined}
              />
            </label>
            <label className="text-sm">
              Date
              <input
                className={input}
                name="date"
                type="date"
                required
                max={today}
                defaultValue={entry?.date ?? today}
              />
            </label>
            {(entry?.type ?? entryType) === "expense" && (
              <>
                <label className="text-sm">
                  Category
                  <select className={input} name="category" defaultValue={entry?.category_id ?? ""}>
                    <option value="">Uncategorized</option>
                    {budget.categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  Paid with
                  <select className={input} name="method" defaultValue={entry?.payment_method ?? "other"}>
                    {methods.map(([id, name]) => (
                      <option value={id} key={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label className="text-sm sm:col-span-2">
              Private note
              <input className={input} name="note" maxLength={300} defaultValue={entry?.note ?? ""} />
            </label>
            <div className="flex gap-2 sm:col-span-2">
              <button className={button} type="submit" disabled={busy}>
                Save entry
              </button>
              {entry && (
                <button className={button} type="button" disabled={busy} onClick={() => setEntry(null)}>
                  Cancel
                </button>
              )}
            </div>
          </form>
          <section className={box}>
            <h2 className={heading}>Recent ledger entries</h2>
            <ul className="mt-2 divide-y divide-line">
              {budget.entries.map((row) => (
                <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" key={row.id}>
                  <div>
                    <div>
                      {row.note ||
                        row.payee ||
                        (row.type === "income" ? "Income" : row.type === "expense" ? "Expense" : "Savings")}
                    </div>
                    <div className="text-muted">
                      {row.date} · {money(row.amount)}
                      {row.payment_method === "guardian_card" ? " · Guardian’s card" : ""}
                    </div>
                  </div>
                  {["manual", "sms"].includes(row.source) && ["expense", "income"].includes(row.type) && (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={button} disabled={busy} onClick={() => setEntry(row)}>
                        Edit
                      </button>
                      {deleteEntry === row.id && (
                        <button type="button" className={button} onClick={() => setDeleteEntry(null)}>
                          Cancel
                        </button>
                      )}
                      <button
                        type="button"
                        className={button}
                        disabled={busy}
                        onClick={() => {
                          if (deleteEntry !== row.id) {
                            setDeleteEntry(row.id);
                            return;
                          }
                          void run(async () => {
                            await check(createClient().from("transactions").delete().eq("id", row.id));
                            setDeleteEntry(null);
                          }, "Entry deleted.");
                        }}
                      >
                        {deleteEntry === row.id ? "Confirm delete" : "Delete"}
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
          <section className={box}>
            <h2 className={heading}>Monthly category budgets</h2>
            {budget.categories.map((category) => (
              <form
                key={category.id}
                className="mt-2 flex items-end gap-2"
                onSubmit={submit(
                  (data) =>
                    check(
                      createClient()
                        .from("categories")
                        .update({ monthly_limit: amount(data) })
                        .eq("id", category.id),
                    ),
                  "Budget updated.",
                )}
              >
                <label className="flex-1 text-sm">
                  {category.name}{" "}
                  <input
                    className={input}
                    name="amount"
                    type="number"
                    step=".01"
                    min="0"
                    max="1000000"
                    defaultValue={toMajor(category.monthly_limit, "INR")}
                    required
                  />
                </label>
                <button className={button} type="submit" disabled={busy}>
                  Update
                </button>
              </form>
            ))}
            <form
              className="mt-3 grid gap-2 sm:grid-cols-2"
              onSubmit={submit(
                (data) =>
                  check(
                    createClient()
                      .from("categories")
                      .insert({
                        user_id: userId,
                        name: String(data.get("name")).trim(),
                        type: "flexible",
                        monthly_limit: amount(data),
                      }),
                  ),
                "Budget created.",
                true,
              )}
            >
              <label className="text-sm">
                New category
                <input className={input} name="name" maxLength={60} required />
              </label>
              <label className="text-sm">
                Monthly limit (₹)
                <input className={input} name="amount" type="number" step=".01" min="0" max="1000000" required />
              </label>
              <button className={button + " justify-self-start"} type="submit" disabled={busy}>
                Add budget
              </button>
            </form>
          </section>
          <section className={box}>
            <h2 className={heading}>Savings goals</h2>
            {budget.goals.map((goal) => (
              <form
                key={goal.id}
                className="mt-2 flex flex-wrap items-end gap-2"
                onSubmit={submit(
                  (data) =>
                    rpc("record_goal_contribution", {
                      p_goal_id: goal.id,
                      p_amount: amount(data),
                      p_date: today,
                      p_note: null,
                    }),
                  "Contribution recorded.",
                  true,
                )}
              >
                <label className="flex-1 text-sm">
                  {goal.name} ·{" "}
                  {money(
                    budget.contributions
                      .filter((row) => row.goal_id === goal.id)
                      .reduce((sum, row) => sum + row.amount, 0),
                  )}{" "}
                  of {money(goal.target_amount)}
                  <input
                    className={input}
                    name="amount"
                    aria-label={"Contribution to " + goal.name}
                    type="number"
                    min=".01"
                    max="1000000"
                    step=".01"
                    required
                  />
                </label>
                <button className={button} type="submit" disabled={busy}>
                  Record contribution
                </button>
              </form>
            ))}
            <form
              className="mt-3 grid gap-2 sm:grid-cols-2"
              onSubmit={submit(
                (data) =>
                  check(
                    createClient()
                      .from("savings_goals")
                      .insert({ user_id: userId, name: String(data.get("name")).trim(), target_amount: amount(data) }),
                  ),
                "Goal created.",
                true,
              )}
            >
              <label className="text-sm">
                New goal
                <input className={input} name="name" maxLength={60} required />
              </label>
              <label className="text-sm">
                Target (₹)
                <input className={input} name="amount" type="number" min=".01" max="1000000" step=".01" required />
              </label>
              <button className={button + " justify-self-start"} type="submit" disabled={busy}>
                Add goal
              </button>
            </form>
          </section>
          <section className={box}>
            <h2 className={heading}>Investment holdings</h2>
            {budget.investments.map((holding) => (
              <form
                key={holding.id}
                className="mt-2 flex flex-wrap items-end gap-2"
                onSubmit={submit(
                  async (data) => {
                    const id = (holdingRequests.current[holding.id] ??= crypto.randomUUID());
                    await rpc("add_supervised_holding_contribution", {
                      p_id: id,
                      p_holding: holding.id,
                      p_amount: amount(data),
                    });
                    delete holdingRequests.current[holding.id];
                  },
                  "Investment contribution recorded.",
                  true,
                )}
              >
                <label className="flex-1 text-sm">
                  {holding.name} · {money(holding.amount)} contributed
                  <input
                    aria-label={"Contribution to " + holding.name}
                    className={input}
                    name="amount"
                    type="number"
                    min=".01"
                    max="1000000"
                    step=".01"
                    required
                  />
                </label>
                <button className={button} type="submit" disabled={busy}>
                  Add contribution
                </button>
              </form>
            ))}
            <form
              className="mt-3 grid gap-2 sm:grid-cols-2"
              onSubmit={submit(
                (data) =>
                  check(
                    createClient()
                      .from("investments")
                      .insert({
                        user_id: userId,
                        name: String(data.get("name")).trim(),
                        kind: data.get("kind"),
                        amount: amount(data),
                        start_date: data.get("start"),
                      }),
                  ),
                "Holding recorded.",
                true,
              )}
            >
              <label className="text-sm">
                Holding
                <input className={input} name="name" maxLength={80} required />
              </label>
              <label className="text-sm">
                Type
                <select className={input} name="kind">
                  {Object.entries(holdingTypes).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                Amount contributed (₹)
                <input className={input} name="amount" type="number" min=".01" max="1000000" step=".01" required />
              </label>
              <label className="text-sm">
                Started on
                <input className={input} name="start" type="date" defaultValue={today} max={today} required />
              </label>
              <button className={button + " justify-self-start"} type="submit" disabled={busy}>
                Record holding
              </button>
            </form>
          </section>
          {profile.smsApproved && <BankSmsCard cards={[]} onTurnOff={() => router.refresh()} />}
          {budget.drafts.length > 0 && (
            <section className={box}>
              <h2 className={heading}>Review bank messages</h2>
              {budget.drafts.map((draft) => (
                <form
                  key={draft.id}
                  className="mt-3 grid gap-2 border-t border-line pt-3"
                  onSubmit={submit(
                    (data) =>
                      rpc("review_supervised_bank_draft", {
                        p_draft: draft.id,
                        p_log: true,
                        p_category: data.get("category") || null,
                      }),
                    "Draft recorded.",
                  )}
                >
                  <div className="text-sm">
                    {draft.payee || "Bank message"} · {money(draft.amount)} · {draft.sms_date} ·{" "}
                    {draft.kind === "credit" ? "Income" : "Expense"}
                  </div>
                  {draft.kind !== "credit" && (
                    <label className="text-sm">
                      Category
                      <select className={input} name="category">
                        <option value="">Uncategorized</option>
                        {budget.categories.map((category) => (
                          <option key={category.id} value={category.id}>
                            {category.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="flex gap-2">
                    <button type="submit" className={button} disabled={busy}>
                      Record draft
                    </button>
                    <button
                      type="button"
                      className={button}
                      disabled={busy}
                      onClick={() =>
                        void run(
                          () => rpc("review_supervised_bank_draft", { p_draft: draft.id, p_log: false }),
                          "Draft dismissed.",
                        )
                      }
                    >
                      Dismiss
                    </button>
                  </div>
                </form>
              ))}
            </section>
          )}
        </>
      )}
    </main>
  );
}
