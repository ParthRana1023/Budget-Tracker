import type { buildCycleModel } from "@/lib/cycleModel.mjs";
import type { PayDayEntry } from "@/lib/periods.mjs";
import type { Category, CreditCard, Goal, RecurringItem, Tx } from "../types";

/** What every dashboard popup needs from the dashboard. */
export type PopupContext = {
  userId: string;
  today: string;
  period: { startStr: string; endStr: string; daysRemaining: number; totalDays: number; daysElapsed: number };
  /** Pay-day schedule (onboarding pay day + changes), for the cycle of a back-dated entry. */
  schedule: PayDayEntry[];
  ledgerCurrencyOn?: (date: string) => string;
  /** First day an entry may be dated: last cycle's first day (v5 Phase 0b). */
  earliest: string;
  model: ReturnType<typeof buildCycleModel>;
  categories: Category[];
  transactions: Tx[];
  people?: { name: string }[];
  recurringItems: RecurringItem[];
  /** Credit cards, archived ones included (their entries keep pointing at them). */
  cards: CreditCard[];
  goals: Goal[];
  /** Cash in hand now and its low reminder, when tracked (lib/cash.mjs): Record income offers
   * "Received in cash"; Log expense with Cash shows the wallet (v6 §5). */
  cash?: { now: number; low: number } | null;
  /** The tracked account balance with `extra` entries added; null before a starting balance (v6 §5). */
  bankBalance?: (extra?: Partial<Tx>[]) => number | null;
  /** Safe to spend if `extra` were added and `removeId` (an entry being edited) taken out. */
  previewSafe: (extra: Partial<Tx>[], removeId?: string) => number;
  /** Reload the cards (and the rest) without closing the open popup: Add a card (v5). */
  refreshCards: () => Promise<void>;
  /** After a successful save: refresh, close-safe toast with optional Undo. */
  saved: (message: string, undo?: () => PromiseLike<{ error: unknown }>) => Promise<void>;
};
