"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { createClient } from "@/utils/supabase/client";
import { toMajor, toMinor } from "@/lib/money.mjs";
import { allowanceOccurrence } from "@/lib/familyAllowance.mjs";
import type { Family } from "./FamilyClient";

type Payment = { id: string; date: string; amount: number; canEdit: boolean; scheduledFor: string | null };
export type Supervision = {
  id: string;
  name: string;
  familyId: string;
  status: "invited" | "supervised";
  smsApproved: boolean;
  schedule: { amount: number; cadence: "weekly" | "monthly"; start: string } | null;
  payments: Payment[];
  categories: { name: string; amount: number }[];
};
export type GuardianRequest = { id: string; familyName: string };

const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const rupees = (amount: number) => money.format(toMajor(amount, "INR"));
const box = "rounded-2xl border border-line bg-tile p-5 sm:p-6";
const input = "min-h-11 w-full rounded-xl border border-line-2 bg-bg px-3 text-base";
const button =
  "min-h-11 rounded-full border border-line-2 px-4 text-sm font-semibold hover:bg-tile-2 disabled:opacity-50";

export default function FamilySupervision({
  families,
  teens,
  requests,
  month,
  today,
  testEnabled,
}: {
  families: Family[];
  teens: Supervision[];
  requests: GuardianRequest[];
  month: string;
  today: string;
  testEnabled: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [editing, setEditing] = useState<Payment | null>(null);
  const [withdraw, setWithdraw] = useState<string | null>(null);
  const paymentIds = useRef<Record<string, string>>({});
  const [removePayment, setRemovePayment] = useState<string | null>(null);

  async function run(action: () => Promise<void>, success: string) {
    setBusy(true);
    setStatus("");
    try {
      await action();
      setStatus(success);
      router.refresh();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  async function rpc(name: string, args: Record<string, unknown>) {
    const { error } = await createClient().rpc(name, args);
    if (error) {
      if (error.message === "allowance_requires_inr") throw new Error("Allowance payments require an INR budget.");
      if (error.code === "23505") throw new Error("This allowance occurrence is already paid.");
      throw new Error("Could not save. Check the details and refresh before trying again.");
    }
  }

  function submit(fn: (data: FormData) => Promise<void>, success: string, reset = false) {
    return (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = event.currentTarget;
      const fields = new FormData(form);
      void run(async () => {
        await fn(fields);
        if (reset) form.reset();
      }, success);
    };
  }

  async function localEnrollment(data: Record<string, unknown>) {
    const response = await fetch("/api/family/supervised", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
  }

  return (
    <div className="mt-8 space-y-4">
      <h2 className="font-serif text-3xl">Supervised teens</h2>
      {!testEnabled && teens.length === 0 && (
        <p className="text-sm text-ink-2">Teen enrollment is closed pending guardian verification.</p>
      )}
      {testEnabled && families.length > 0 && (
        <form
          className={box + " grid gap-3"}
          onSubmit={submit(
            (data) =>
              localEnrollment({
                ...Object.fromEntries(data),
                consent: data.has("consent"),
              }),
            "Test invitation sent.",
            true,
          )}
        >
          <h3 className="text-lg font-semibold">Invite a test teen</h3>
          <p className="text-sm text-ink-2">Use synthetic details on this local stack.</p>
          <label className="text-sm">
            Family{" "}
            <select name="family" className={input} required>
              {families.map((family) => (
                <option value={family.id} key={family.id}>
                  {family.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Display name <input name="name" className={input} maxLength={60} required />
          </label>
          <label className="text-sm">
            Email <input name="email" className={input} type="email" maxLength={254} required />
          </label>
          <label className="text-sm">
            Date of birth <input name="birthDate" className={input} type="date" required />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input name="consent" type="checkbox" required />
            Record synthetic guardian consent
          </label>
          <button type="submit" className={button + " justify-self-start"} disabled={busy}>
            Send test invitation
          </button>
        </form>
      )}
      {testEnabled &&
        requests.map((request) => (
          <section key={request.id} className={box}>
            <h3 className="font-semibold">Supervision invitation · {request.familyName}</h3>
            <form
              onSubmit={submit(() => localEnrollment({ request: request.id, consent: true }), "Supervision accepted.")}
              className="mt-3 flex flex-wrap gap-3"
            >
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" required />
                Record synthetic guardian consent
              </label>
              <button type="submit" className={button} disabled={busy}>
                Accept supervision
              </button>
            </form>
          </section>
        ))}
      {teens.length > 0 && (
        <form className="flex flex-wrap items-end gap-2" action="/family">
          <label className="text-sm">
            Month{" "}
            <input
              name="month"
              aria-label="Report month"
              type="month"
              defaultValue={month}
              max={today.slice(0, 7)}
              className={input}
              required
            />
          </label>
          <button type="submit" className={button}>
            View month
          </button>
        </form>
      )}
      <div aria-live="polite" className="text-sm text-ink-2">
        {status}
      </div>
      {teens.map((teen) => {
        const members =
          families.find((family) => family.id === teen.familyId)?.members.filter((member) => !member.isYou) ?? [];
        const currentEdit = teen.payments.find((payment) => payment.id === editing?.id);
        const occurrence = teen.schedule ? allowanceOccurrence(teen.schedule, today) : null;
        const paidOccurrence = Boolean(
          occurrence && teen.payments.some((payment) => payment.scheduledFor === occurrence),
        );
        return (
          <section key={teen.id} className={box + " space-y-5"}>
            <header>
              <h3 className="font-serif text-3xl">{teen.name}</h3>
              <p className="text-sm text-ink-2">
                {teen.status === "invited" ? "Invitation pending" : "Supervised account"}
              </p>
            </header>
            {occurrence && (
              <p className="text-sm text-ink-2">
                Allowance scheduled for {occurrence}
                {paidOccurrence ? " · Paid" : ""}.
              </p>
            )}
            {teen.categories.length > 0 && (
              <div>
                <h4 className="font-semibold">Spending by category</h4>
                <ul className="divide-y divide-line">
                  {teen.categories.map((category) => (
                    <li key={category.name} className="flex justify-between gap-3 py-2 text-sm">
                      <span>{category.name}</span>
                      <span>{rupees(category.amount)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <form
              key={teen.schedule?.start + ":" + teen.schedule?.amount + ":" + teen.schedule?.cadence}
              className="grid gap-2 border-t border-line pt-4 sm:grid-cols-3"
              onSubmit={submit(
                (data) =>
                  rpc("save_family_allowance_schedule", {
                    p_teen: teen.id,
                    p_amount: toMinor(Number(data.get("amount")), "INR"),
                    p_cadence: data.get("cadence"),
                    p_start: data.get("start"),
                  }),
                "Allowance schedule saved.",
              )}
            >
              <h4 className="font-semibold sm:col-span-3">Allowance schedule</h4>
              <label className="text-sm">
                Amount (₹)
                <input
                  className={input}
                  name="amount"
                  type="number"
                  required
                  step=".01"
                  min=".01"
                  max="1000000"
                  defaultValue={teen.schedule ? toMajor(teen.schedule.amount, "INR") : undefined}
                />
              </label>
              <label className="text-sm">
                Frequency
                <select className={input} name="cadence" defaultValue={teen.schedule?.cadence}>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </label>
              <label className="text-sm">
                Starts on
                <input
                  className={input}
                  name="start"
                  type="date"
                  required
                  defaultValue={teen.schedule?.start ?? today}
                />
              </label>
              <div className="flex flex-wrap gap-2 sm:col-span-3">
                <button className={button} type="submit" disabled={busy}>
                  Save schedule
                </button>
                {teen.schedule && (
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () =>
                          rpc("save_family_allowance_schedule", {
                            p_teen: teen.id,
                            p_amount: null,
                            p_cadence: null,
                            p_start: null,
                          }),
                        "Schedule ended.",
                      )
                    }
                  >
                    End schedule
                  </button>
                )}
              </div>
            </form>
            {teen.status === "supervised" && (
              <form
                key={currentEdit?.id ?? "new"}
                className="grid gap-2 border-t border-line pt-4 sm:grid-cols-3"
                onSubmit={submit(
                  async (data) => {
                    const id = currentEdit?.id ?? (paymentIds.current[teen.id] ??= crypto.randomUUID());
                    await rpc("save_family_allowance_payment", {
                      p_id: id,
                      p_teen: teen.id,
                      p_amount: toMinor(Number(data.get("amount")), "INR"),
                      p_day: data.get("paid"),
                      p_scheduled: currentEdit ? currentEdit.scheduledFor : data.get("due") || null,
                      p_edit: Boolean(currentEdit),
                    });
                    setEditing(null);
                    delete paymentIds.current[teen.id];
                  },
                  currentEdit ? "Payment corrected in both ledgers." : "Allowance recorded in both ledgers.",
                  !currentEdit,
                )}
              >
                <h4 className="font-semibold sm:col-span-3">
                  {currentEdit ? "Correct allowance payment" : "Record paid allowance"}
                </h4>
                <label className="text-sm">
                  Amount (₹)
                  <input
                    className={input}
                    name="amount"
                    type="number"
                    step=".01"
                    min=".01"
                    max="1000000"
                    required
                    defaultValue={
                      currentEdit
                        ? toMajor(currentEdit.amount, "INR")
                        : teen.schedule
                          ? toMajor(teen.schedule.amount, "INR")
                          : undefined
                    }
                  />
                </label>
                <label className="text-sm">
                  Paid on
                  <input
                    className={input}
                    name="paid"
                    type="date"
                    required
                    max={today}
                    defaultValue={currentEdit?.date ?? today}
                  />
                </label>
                {!currentEdit && teen.schedule && (
                  <label className="text-sm">
                    Scheduled for (optional)
                    <input
                      className={input}
                      name="due"
                      type="date"
                      min={teen.schedule.start}
                      max={today}
                      defaultValue={
                        occurrence && occurrence <= today && !paidOccurrence && occurrence.startsWith(month)
                          ? occurrence
                          : undefined
                      }
                    />
                  </label>
                )}
                <div className="flex gap-2 sm:col-span-3">
                  <button className={button} type="submit" disabled={busy}>
                    {currentEdit ? "Save correction" : "Record payment"}
                  </button>
                  {currentEdit && (
                    <button className={button} type="button" disabled={busy} onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            )}
            <div>
              <h4 className="font-semibold">Allowance history</h4>
              {teen.payments.length === 0 ? (
                <p className="text-sm text-ink-2">No payments this month.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {teen.payments.map((payment) => (
                    <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                      <span>
                        {payment.date} · {rupees(payment.amount)}
                      </span>
                      {payment.canEdit && (
                        <span className="flex flex-wrap gap-2">
                          <button type="button" className={button} disabled={busy} onClick={() => setEditing(payment)}>
                            Correct
                          </button>
                          {removePayment === payment.id && (
                            <button
                              type="button"
                              className={button}
                              disabled={busy}
                              onClick={() => setRemovePayment(null)}
                            >
                              Cancel
                            </button>
                          )}
                          <button
                            type="button"
                            className={button}
                            disabled={busy}
                            onClick={() => {
                              if (removePayment !== payment.id) {
                                setRemovePayment(payment.id);
                                return;
                              }
                              void run(async () => {
                                await rpc("save_family_allowance_payment", {
                                  p_id: payment.id,
                                  p_teen: teen.id,
                                  p_amount: null,
                                  p_day: null,
                                  p_remove: true,
                                });
                                setRemovePayment(null);
                              }, "Payment removed from both ledgers.");
                            }}
                          >
                            {removePayment === payment.id ? "Remove both entries" : "Remove payment"}
                          </button>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {testEnabled && members.length > 0 && (
              <form
                className="grid gap-2 border-t border-line pt-4 sm:grid-cols-[1fr_auto]"
                onSubmit={submit(
                  (data) => rpc("request_supervised_guardian", { p_teen: teen.id, p_guardian: data.get("member") }),
                  "Supervision invitation created.",
                )}
              >
                <label className="text-sm">
                  Invite a second guardian
                  <select className={input} name="member" required>
                    {members.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button className={button + " self-end"} type="submit" disabled={busy}>
                  Invite guardian
                </button>
              </form>
            )}
            <div className="flex flex-wrap gap-2 border-t border-line pt-4">
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() =>
                  void run(
                    () => rpc("set_teen_sms_approval", { p_teen: teen.id, p_enabled: !teen.smsApproved }),
                    teen.smsApproved
                      ? "Bank SMS permission withdrawn."
                      : "Bank SMS approved. The teen can now choose to enable it.",
                  )
                }
              >
                {teen.smsApproved ? "Turn off bank SMS" : "Approve bank SMS"}
              </button>
              {withdraw === teen.id && (
                <button type="button" className={button} disabled={busy} onClick={() => setWithdraw(null)}>
                  Cancel
                </button>
              )}
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => {
                  if (withdraw !== teen.id) {
                    setWithdraw(teen.id);
                    return;
                  }
                  void run(
                    () => rpc("withdraw_supervised_consent", { p_teen: teen.id }),
                    "Your supervision has ended.",
                  );
                }}
              >
                {withdraw === teen.id ? "Confirm withdrawal" : "Withdraw consent"}
              </button>
            </div>
            <p className="text-sm text-ink-2">
              The Shortcut sends matching text to SaveFirst for parsing. The teen reviews the resulting draft. Guardians
              see category totals, not bank messages or individual purchases.
            </p>
          </section>
        );
      })}
    </div>
  );
}
