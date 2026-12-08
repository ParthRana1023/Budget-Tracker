"use client";

// Deleting an expense an extra was recorded from (paid past what was owed, lib/trips.mjs tiedExtras):
// what happens to that extra. Theirs to you: keep it as yours, or still owe it back. Yours to them:
// they still owe it back, or remove it. Cancel keeps the expense.

import { useState } from "react";
import { inr } from "@/lib/money.mjs";
import Dialog from "../ui/Dialog";
import { Segmented } from "./TripReimburse";
import type { Tx } from "./types";

type Choice = Record<string, "owe" | "keep" | "drop">;

function ExtraChoiceDialog({ rows, onDone }: { rows: Tx[]; onDone: (c: Choice | null) => void }) {
  const [pick, setPick] = useState<Choice>(() =>
    Object.fromEntries(rows.map((t) => [t.id, t.type === "settlement" ? "owe" : (t.extra ?? "owe")])),
  );
  return (
    <Dialog
      open
      onClose={() => onDone(null)}
      eyebrow="Before you delete"
      title="The extra money"
      onSubmit={() => onDone(pick)}
      submitLabel="Delete"
    >
      <p className="m-0 text-sm text-pretty text-ink-2">
        Its payments go with it, as if it had never been logged. The extra paid past what was owed wasn’t for it, so
        choose what happens to that.
      </p>
      {rows.map((t) => {
        const them = t.type === "repayment";
        return (
          <div key={t.id} className="flex flex-col gap-2.5">
            <span className="text-sm font-semibold">
              {them ? `${t.payee} paid you ${inr(t.amount)} extra` : `You paid ${t.payee} ${inr(t.amount)} extra`}
            </span>
            <Segmented
              label={them ? `${t.payee}’s extra ${inr(t.amount)}` : `Your extra ${inr(t.amount)} to ${t.payee}`}
              value={pick[t.id]}
              options={
                them
                  ? ([
                      ["keep", "Keep it as mine"],
                      ["owe", `I still owe ${t.payee}`],
                    ] as const)
                  : ([
                      ["owe", `${t.payee} still owes me`],
                      ["drop", "Remove it"],
                    ] as const)
              }
              onChange={(v) => setPick({ ...pick, [t.id]: v })}
            />
          </div>
        );
      })}
    </Dialog>
  );
}

/** Ask before deleting: resolves to the choices (none to ask: {}), or null when cancelled. */
export function useExtraChoice() {
  const [ask, setAsk] = useState<{ rows: Tx[]; resolve: (c: Choice | null) => void } | null>(null);
  const choose = (rows: Tx[]) =>
    rows.length ? new Promise<Choice | null>((resolve) => setAsk({ rows, resolve })) : Promise.resolve<Choice>({});
  const prompt = ask && (
    <ExtraChoiceDialog
      rows={ask.rows}
      onDone={(c) => {
        ask.resolve(c);
        setAsk(null);
      }}
    />
  );
  return { choose, prompt };
}
