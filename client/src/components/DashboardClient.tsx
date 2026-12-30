"use client";

// Dashboard (design handoff, Dashboard). Numbers come from lib/cycleModel.mjs; this file
// loads and refreshes the rows, runs the one-tap actions and lays out the cards.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, Plus } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { cycleFor, msUntilNextLocalMidnight, paySchedule, toLocalDateString } from "@/lib/periods.mjs";
import { cycleKey, cycleKeyFor, cycleLabel, dayLabel, dueDateInCycle, monthLabel, shortDate } from "@/lib/cycle.mjs";
import { detectRecurring, hiddenKeys, seasonNotes } from "@/lib/forecast.mjs";
import { categoryChartColors } from "@/lib/chartColors.mjs";
import { payoff, payoffPlan } from "@/lib/debts.mjs";
import { changeSince, netWorth, netWorthHistory } from "@/lib/netWorth.mjs";
import { fetchAllTransactions, ordinal, payDayLabel, payDayStatus } from "@/lib/settings.mjs";
import { buildCycleModel } from "@/lib/cycleModel.mjs";
import { cardDebtCarry, cycleBefore, lastCycleChange, lastCycleChanges } from "@/lib/rollover.mjs";
import { debtBreakdown } from "@/lib/debtBreakdown.mjs";
import { recurringStatus } from "@/lib/recurringStatus.mjs";
import { setSelfName, splitFor, splitLive } from "@/lib/people.mjs";
import { budgetWarnings, expectsSalary, salaryAlreadyRecorded, weeklyCheckDue } from "@/lib/notices.mjs";
import {
  baseCurrency,
  currencySymbol,
  formatExact,
  formatTrimmed,
  inr,
  setCurrency,
  setNumberFormat,
  toMajor,
  toMinor,
} from "@/lib/money.mjs";
import { fetchRate, repricePatches, staleCurrencies } from "@/lib/fx.mjs";
import { baseOn, inTodaysBase, lastSwitch, otherBases, ratesFromRows } from "@/lib/baseSwitch.mjs";
import { transactionsToCsv } from "@/lib/csvExport.mjs";
import { syncSavedTheme } from "@/lib/theme";
import { errorFields, reportClientError } from "@/lib/log.mjs";
import { bounce, enterPage, firstVisit, useFromServer } from "@/lib/motion";
import AppHeader, { TABS, type Tab } from "./AppHeader";
import { usePageNavigation } from "./ui/MotionProvider";
import BottomNav, { type NavTab } from "./BottomNav";
import More, { type MoreView } from "./dashboard/More";
import InstallCard from "./dashboard/InstallCard";
import { OfflineBanner, OfflineShell } from "./dashboard/Offline";
import { useOnline } from "./ui/useOnline";
import { useToast } from "./ui/Toast";
import AccountBalance from "./dashboard/AccountBalance";
import CashInHand from "./dashboard/CashInHand";
import { bankEntries, cashInHand, cashTracked } from "@/lib/cash.mjs";
import { bankGap, seenBy, trackedBalance, whenSaid } from "@/lib/accountBalance.mjs";
import Investments, { InvestmentsCard } from "./dashboard/Investments";
import Trips, { TripsCard } from "./dashboard/Trips";
import { GroupExpenseSheet } from "./dashboard/GroupTrip";
import { bookable, goalHeld, openTrips, statusOf, summarize } from "@/lib/trips.mjs";
import { canLinkTripReceipt, isSharedTripReceipt } from "@/lib/tripSettlement.mjs";
import { LegacyTripReceiptDialog } from "./dashboard/TripBookingPicker";
import { bankMoves, valueOf } from "@/lib/investments.mjs";
import { savingsPool } from "@/lib/savings.mjs";
import SafeToSpend from "./dashboard/SafeToSpend";
import UntilPayday from "./dashboard/UntilPayday";
import Notices, { type Note } from "./dashboard/Notices";
import { rateText } from "./dashboard/popups/currency";
import Budgets from "./dashboard/Budgets";
import Goals from "./dashboard/Goals";
import BillsRecurring from "./dashboard/BillsRecurring";
import Ledger from "./dashboard/Ledger";
import CardBills from "./dashboard/CardBills";
import PeopleCard from "./dashboard/PeopleCard";
import People from "./people/People";
import Debts from "./debts/Debts";
import NetWorth from "./networth/NetWorth";
import NetWorthCard from "./dashboard/NetWorthCard";
import DebtsCard from "./dashboard/DebtsCard";
import { viewParam } from "./shellView";
import {
  LINK_BUTTON,
  type Category,
  type Contribution,
  type CreditCard,
  type Debt,
  type DebtPayment,
  type Goal,
  type Investment,
  type InvestmentInterest,
  type InvestmentValue,
  type NetWorthMonth,
  type CycleLimit,
  type Person,
  type Trip,
  type RecurringItem,
  type Settings,
  type Tx,
} from "./dashboard/types";
import ExpenseDialog, { type ExpensePrefill } from "./dashboard/popups/ExpenseDialog";
import BankDrafts, { type BankDraft } from "./dashboard/BankDrafts";
import { toField } from "./dashboard/popups/parts";
import IncomeDialog, { type BankCredit } from "./dashboard/popups/IncomeDialog";
import EditEntryDialog from "./dashboard/popups/EditEntryDialog";
import ReimburseDialog, { type ReimburseOpen } from "./dashboard/TripReimburse";
import LastCycleDialog, { type LastCycleChange } from "./dashboard/popups/LastCycleDialog";
import CategoriesDialog from "./dashboard/popups/CategoriesDialog";
import RecurringDialog from "./dashboard/popups/RecurringDialog";
import CardBillDialog from "./dashboard/popups/CardBillDialog";
import ReviewDialog, { monthName, type Review } from "./dashboard/popups/ReviewDialog";
import EndedCycleReviewDialog, { type PendingLeftover } from "./dashboard/popups/EndedCycleReviewDialog";
import { REVIEW_DAYS, liveGoals, rolloverParts } from "@/lib/rollover.mjs";
import { addDaysStr } from "@/lib/cycle.mjs";
import type { PopupContext } from "./dashboard/popups/context";
import ReportsView from "./ReportsView";
import { setPref } from "@/lib/consent.mjs";
import AppNotices from "./dashboard/AppNotices";
import { useSessionNoticePush } from "./dashboard/useSessionNoticePush";
import CookieBanner from "./CookieBanner";
import Dialog from "./ui/Dialog";
import FamilyView from "./family/FamilyView";
import { useFamilyInvitations } from "./family/useFamilyInvitations";

const seasonMonth = (month: string) =>
  new Intl.DateTimeFormat("en-GB", { month: "long" }).format(new Date(`${month}-01T12:00:00`));
const seasonGoalName = (month: string) => `${seasonMonth(month)} gifts & sales`;
const INSIGHT_PRIMARY = "min-h-11 rounded-full bg-lime px-4 text-sm font-bold text-lime-ink disabled:opacity-60";
const INSIGHT_SECONDARY = "min-h-11 rounded-full border border-line-2 px-4 text-sm font-semibold disabled:opacity-60";

/** What last payday did with the old cycle's leftover (cycle_rollovers). */
type Rollover = {
  id: string;
  cycle_end: string;
  leftover: number;
  carried: number;
  saved: number;
  to_goals: Array<{ goal_id: string; amount: number }>;
  rule_source: "review" | "last" | "default" | "pending";
  seen_at: string | null;
  /** The cycle's entries as they were at payday (v5 Phase 0b). */
  entries?: Tx[];
};

const NOTES_OFF_KEY = "sf-notes-off";

/**
 * The shell's views (handoff v9 §1.1: /dashboard, /reports, /trips, /investments, /people; v12
 * /debts, and /net-worth with no nav pill), plus the phone-only pages (handoff v3, Mobile):
 * /ledger, /more and, from More, /bills, /budgets, /goals. They switch in place with the URL kept
 * in step; on 720px and wider a phone page becomes /dashboard#section.
 */
export type View = Tab | "ledger" | "more" | MoreView;
const PHONE_VIEWS: View[] = ["ledger", "more", "bills", "budgets", "goals"];
const SHELL_VIEWS: Tab[] = [...TABS.map(([t]) => t), "people", "family"];
/** Trips, Investments, People, Debts and Net worth sit under More on a phone. */
const FROM_MORE: View[] = ["bills", "budgets", "goals", "trips", "investments", "people", "debts", "networth"];
const urlFor = (v: View) => (v === "networth" ? "/net-worth" : `/${v}`);
const viewAt = (path: string, search: string): View => {
  if (path === "/net-worth") return "networth";
  const v = path.slice(1) as View;
  if (PHONE_VIEWS.includes(v) || SHELL_VIEWS.some((tab) => tab === v)) return v;
  // /dashboard?view=reports (the old Reports address), budgets or bills (push taps).
  return viewParam(new URLSearchParams(search).get("view"));
};
const NAV_TAB: Record<View, NavTab> = {
  dashboard: "home",
  reports: "reports",
  ledger: "ledger",
  more: "more",
  bills: "more",
  budgets: "more",
  goals: "more",
  investments: "more",
  trips: "more",
  people: "more",
  family: "more",
  debts: "more",
  networth: "more",
};
/** Where a phone page lives on the wide Dashboard. */
const SECTION: Partial<Record<View, string>> = {
  ledger: "ledger",
  bills: "bills",
  budgets: "budgets",
  goals: "budgets",
};
const PHONE_MQ = "(max-width: 719.98px)";
const OFFLINE_EYEBROW: Record<View, string> = {
  dashboard: "Safe to spend this cycle",
  reports: "Reports",
  ledger: "Ledger",
  more: "More",
  bills: "Bills & recurring",
  budgets: "Budgets",
  goals: "Goals",
  investments: "Investments",
  trips: "Trips",
  people: "People",
  family: "Family",
  debts: "Debts",
  networth: "Net worth",
};

interface DashboardClientProps {
  initialUser: { id: string; email?: string; verified: boolean };
  initialSettings: Settings | null;
  initialCategories: Category[];
  initialTransactions: Tx[];
  initialSavingsGoals: Goal[];
  initialContributions: Contribution[];
  initialRecurringItems: RecurringItem[];
  initialCards: CreditCard[];
  initialInvestments: Investment[];
  initialInterest: InvestmentInterest[];
  initialValues: InvestmentValue[];
  initialPeople: Person[];
  initialTrips: Trip[];
  initialDebts: Debt[];
  initialDebtPayments: DebtPayment[];
  initialNetWorthMonths: NetWorthMonth[];
  initialCycleLimits: CycleLimit[];
  initialForecastDismissals: Parameters<typeof hiddenKeys>[0];
  /** The page's view: a shell view, or a phone page for /ledger, /more, /bills, /budgets, /goals. */
  initialView?: View;
  /** Opens Log expense on arrival (/dashboard?add=expense, the installed app's shortcut). */
  initialAdd?: boolean;
  googleAvatarOffer?: boolean;
}

export default function DashboardClient(props: DashboardClientProps) {
  const userId = props.initialUser.id;
  const toast = useToast();
  const navigate = usePageNavigation();
  const [view, setView] = useState<View>(props.initialView ?? "dashboard");
  useLayoutEffect(() => {
    const { pathname, search, hash } = window.location;
    if (pathname !== "/dashboard" || search || hash) return;
    const day = toLocalDateString();
    if (!props.initialTrips.some((trip) => statusOf(trip, day) === "active")) return;
    window.history.replaceState(null, "", urlFor("trips"));
    setView("trips");
  }, []);
  const [familyRevision, setFamilyRevision] = useState(0);
  // Page entry (v9 §2): the first visit to a view this session gets the full entrance and
  // count-ups; later switches a softer rise. Runs before paint so nothing flashes in place first.
  const shell = useRef<HTMLDivElement>(null);
  const scrollToView = useRef<View | null>(null);
  const first = useMemo(() => firstVisit(view), [view]);
  // Opened with a full page load (e.g. the installed app): the server's HTML is already showing, so
  // the first view stays as it is instead of being hidden for its entrance.
  const hydrating = useRef(useFromServer());
  useLayoutEffect(() => {
    if (hydrating.current) {
      hydrating.current = false;
      return;
    }
    if (scrollToView.current === view) {
      scrollToView.current = null;
      window.scrollTo(0, 0);
    }
    if (shell.current) enterPage(shell.current, first);
  }, [view, first]);
  const go = (v: View) => {
    if (v === "family" && view === "family") {
      setFamilyRevision((current) => current + 1);
      return;
    }
    if (v === view) window.scrollTo(0, 0);
    else scrollToView.current = v;
    setView(v);
    if (window.location.pathname + window.location.search !== urlFor(v)) window.history.pushState(null, "", urlFor(v));
  };
  const goToTab = (v: View) => {
    if (v === view) go(v);
    else navigate(() => go(v));
  };
  const familyInvitations = useFamilyInvitations(props.initialUser.verified, () => go("family"));
  const [settings, setSettings] = useState<Settings | null>(props.initialSettings);
  // Every amount below is shown and typed in the user's number format.
  setNumberFormat(settings?.number_format);
  setCurrency(settings?.currency);
  setSelfName(settings?.display_name);
  const [categories, setCategories] = useState(props.initialCategories);
  const categoryColor = useMemo(() => categoryChartColors(categories), [categories]);
  const [transactions, setTransactions] = useState(props.initialTransactions);
  const [goals, setGoals] = useState(props.initialSavingsGoals);
  const [contributions, setContributions] = useState(props.initialContributions);
  const [recurringItems, setRecurringItems] = useState(props.initialRecurringItems);
  const [cards, setCards] = useState(props.initialCards);
  const [investments, setInvestments] = useState(props.initialInvestments);
  const [interest, setInterest] = useState(props.initialInterest);
  const [values, setValues] = useState(props.initialValues);
  const [people, setPeople] = useState(props.initialPeople);
  const [trips, setTrips] = useState(props.initialTrips);
  const [debts, setDebts] = useState(props.initialDebts);
  const [debtPayments, setDebtPayments] = useState(props.initialDebtPayments);
  // A phone loan detail or the payoff planner has its own "‹ Debts" back row (v12 U4).
  const [debtSub, setDebtSub] = useState(false);
  // Net worth's "Add my balance": the Account balance tile opens its starting-balance sheet.
  const [askBalance, setAskBalance] = useState(false);
  const [askCashCount, setAskCashCount] = useState(false);
  const [netWorthMonths, setNetWorthMonths] = useState(props.initialNetWorthMonths);
  const [cycleLimits, setCycleLimits] = useState(props.initialCycleLimits);
  /** A goal's ⋯ "Plan a trip with it": Trips opens New trip with it picked. */
  const [planGoal, setPlanGoal] = useState<string | null>(null);
  const [notesOff, setNotesOff] = useState<string[]>([]);
  const [fxNote, setFxNote] = useState<
    { kind: "stale"; date: string } | { kind: "updated"; rates: Array<[string, number]> } | null
  >(null);
  const offline = !useOnline();
  const [retrying, setRetrying] = useState(false);
  /** When these numbers last came from the server (shown while offline). */
  const [syncedAt, setSyncedAt] = useState<Date | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  // Popups.
  const [expense, setExpense] = useState<ExpensePrefill | null>(null);
  const [income, setIncome] = useState<{ typed?: string; draft?: BankCredit } | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [editing, setEditing] = useState<Tx | null>(null);
  const [groupEdit, setGroupEdit] = useState<{ tripId: string; entryId: string } | null>(null);
  const [groupReceipt, setGroupReceipt] = useState<{ tripId: string; entryId: string } | null>(null);
  const [tripLink, setTripLink] = useState<{ trip: Trip; entry: Tx } | null>(null);
  // Record reimbursement for everyday expenses (Ledger).
  const [reimb, setReimb] = useState<ReimburseOpen | null>(null);
  const [editingItem, setEditingItem] = useState<RecurringItem | null>(null);
  /** "Card bill paid": the card tapped, or null for the most urgent one. */
  const [payCard, setPayCard] = useState<{ cardId: string | null } | null>(null);
  // End-of-cycle review (handoff v4 §8): this cycle's and the last one's, and what last payday did.
  const [reviewCycle, setReviewCycle] = useState<string | null>(null);
  // null until loaded: the review sheet starts from them.
  const [reviews, setReviews] = useState<{ own: Review | null; last: Review | null } | null>(null);
  const [rollover, setRollover] = useState<Rollover | null>(null);
  const [pendingLeftover, setPendingLeftover] = useState<PendingLeftover | null>(null);
  const [endedReviewCycle, setEndedReviewCycle] = useState<string | null>(null);
  const reviewPromptChecked = useRef<string | null>(null);
  const salaryPromptShown = useRef<string | null>(null);
  const reviewRequest = useRef(0);
  /** Entries counting on or before this day can't be changed (locked_through; v5 0b). */
  const [lockedThrough, setLockedThrough] = useState<string | null>(null);
  const [pendingAct, setPendingAct] = useState<"make" | "not" | null>(null);
  const [paymentKey, setPaymentKey] = useState<string | null>(null);
  const [savingInsight, setSavingInsight] = useState(false);
  const [forecastDismissals, setForecastDismissals] = useState(props.initialForecastDismissals);
  const openExpense = (prefill: ExpensePrefill = {}) => setExpense(prefill);
  const openIncome = () => setIncome({});

  useEffect(() => {
    try {
      setNotesOff(JSON.parse(localStorage.getItem(NOTES_OFF_KEY) ?? "[]"));
    } catch {}
    // Opened after mount: the popup is a portal, which can't render on the server.
    // A tapped bill reminder: ?record=<recurring item> or ?pay=<fixed bill category>.
    const q = new URLSearchParams(window.location.search);
    const item = recurringItems.find((r) => r.id === q.get("record") && r.type === "expense");
    const bill = model.fixed.find((c) => c.id === q.get("pay"));
    if (props.initialAdd || item || bill) {
      setExpense(
        item
          ? { itemId: item.id }
          : bill
            ? {
                categoryId: bill.id,
                amount: Math.max(0, Number(bill.monthly_limit) - (model.spentByCat.get(bill.id) ?? 0)),
                note: bill.name,
              }
            : {},
      );
      window.history.replaceState(null, "", "/dashboard"); // a reload shouldn't reopen it
    }
    // Reports' empty state: /dashboard?modal=expense opens Log expense.
    if (q.get("modal") === "expense" && !item && !bill) {
      setExpense({});
      window.history.replaceState(null, "", "/dashboard");
    }
    if (q.get("modal") === "review") {
      setReviewCycle(period.endStr);
      window.history.replaceState(null, "", "/dashboard");
    }
    // A tapped card bill reminder: ?modal=payCard&card=<card>, the sheet filled in for it.
    if (q.get("modal") === "payCard" && cards.some((c) => !c.archived_at)) {
      setPayCard({ cardId: q.get("card") });
      window.history.replaceState(null, "", "/dashboard");
    }
    if (q.get("view") === "reports") window.history.replaceState(null, "", "/reports");
    // A tapped forecast push: /dashboard?scroll=run brings Until payday into view.
    if (q.get("scroll") === "run") {
      setJump("run");
      window.history.replaceState(null, "", "/dashboard");
    }
    // A tapped "Price went up" push: /dashboard?view=bills&rule=<recurring item> opens that bill.
    const rule = recurringItems.find((r) => r.id === q.get("rule"));
    if (rule) {
      setEditingItem(rule);
      window.history.replaceState(null, "", window.location.pathname);
    }
    if (q.get("scroll") === "ins") {
      const key = q.get("mp");
      const action = q.get("act");
      setPaymentKey(key);
      if (key && (action === "make" || action === "not")) setPendingAct(action);
      setJump("ins");
      window.history.replaceState(null, "", window.location.pathname);
    } else if (q.get("scroll") === "bills") {
      setView("bills");
      setJump("bills");
      window.history.replaceState(null, "", "/bills");
    }
    setSyncedAt(new Date());
  }, []);
  // Back online: fetch fresh numbers before showing any.
  const [wasOffline, setWasOffline] = useState(false);
  useEffect(() => {
    if (offline) return setWasOffline(true);
    if (wasOffline) void refreshData();
  }, [offline]);

  // Back / Forward between in-place pages; a phone page on a wide screen becomes its section.
  const [jump, setJump] = useState<string | null>(null);
  useEffect(() => {
    if (!jump) return;
    const target = document.getElementById(jump);
    target?.scrollIntoView();
    if (jump.startsWith("goal-")) target?.focus({ preventScroll: true });
    setJump(null);
  }, [jump, view]);
  useEffect(() => {
    const onPop = () => setView(viewAt(window.location.pathname, window.location.search));
    const mq = window.matchMedia(PHONE_MQ);
    const toWide = () => {
      const v = viewAt(window.location.pathname, window.location.search);
      if (mq.matches || !PHONE_VIEWS.includes(v)) return;
      const id = SECTION[v];
      const search = v === "ledger" ? window.location.search : "";
      window.history.replaceState(null, "", `/dashboard${search}${id ? `#${id}` : ""}`);
      setView("dashboard");
      setJump(id ?? null);
    };
    toWide();
    window.addEventListener("popstate", onPop);
    mq.addEventListener("change", toWide);
    return () => {
      window.removeEventListener("popstate", onPop);
      mq.removeEventListener("change", toWide);
    };
  }, []);

  // The theme saved to the account follows the user across devices.
  useEffect(() => syncSavedTheme(settings?.theme), [settings?.theme]);

  const [today, setToday] = useState(() => toLocalDateString());
  const schedule = useMemo(() => paySchedule(settings), [settings]);
  const period = useMemo(() => cycleFor(new Date(`${today}T12:00:00`), schedule), [schedule, today]);
  const pendingPayDay = payDayStatus(schedule, today).pending;
  const activeCategories = useMemo(() => categories.filter((c) => c.is_active !== false), [categories]);

  // Base currency switch: entries and goal savings from an older base, in today's base at the
  // current cycle's rate (lib/baseSwitch.mjs). Rows set in the old base carry that rate; any
  // other currency is fetched once.
  const [fetchedRates, setFetchedRates] = useState<Map<string, number>>(new Map());
  const rates = useMemo(
    () => new Map([...ratesFromRows([...recurringItems, ...categories, ...goals]), ...fetchedRates]),
    [recurringItems, categories, goals, fetchedRates],
  );
  const txBase = (t: Tx) => t.base_currency;
  const rolloverBases = useMemo(
    () => new Map(transactions.filter((t) => t.source === "rollover").map((t) => [t.id, t.base_currency])),
    [transactions],
  );
  const contributionBase = (c: Contribution) =>
    (c.transaction_id && rolloverBases.get(c.transaction_id)) || baseOn(settings, c.date ?? today);
  const missingRates = [
    ...new Set([...otherBases(transactions, txBase), ...otherBases(contributions, contributionBase)]),
  ].filter((c) => !rates.has(c));
  useEffect(() => {
    if (!missingRates.length) return;
    void Promise.all(
      missingRates.map((c) =>
        fetchRate(c, period.startStr)
          .then((r) => [c, r.rate] as [string, number])
          .catch(() => null),
      ),
    ).then((got) => {
      const ok = got.filter((r): r is [string, number] => !!r);
      if (ok.length) setFetchedRates((m) => new Map([...m, ...ok]));
    });
  }, [missingRates.join(), period.startStr]);
  const txs = useMemo(() => inTodaysBase(transactions, txBase, rates) as Tx[], [transactions, rates]);
  const forecastHidden = useMemo(
    () => hiddenKeys(forecastDismissals, settings, today),
    [forecastDismissals, settings, today],
  );
  const payments = useMemo(
    () => detectRecurring(txs, recurringItems, today, forecastHidden),
    [txs, recurringItems, today, forecastHidden],
  );
  const requestedPayment = payments.find((payment) => payment.key === paymentKey);
  const payment = requestedPayment ?? payments[0];
  const seasons = useMemo(
    () => seasonNotes({ entries: txs, settings, categories, today, hidden: forecastHidden }),
    [txs, settings, categories, today, forecastHidden],
  );
  const season = seasons.find(
    (note) =>
      !goals.some((goal) => goal.name === seasonGoalName(note.month) && goal.target_date === `${note.month}-20`),
  );
  const contribs = useMemo(
    () => inTodaysBase(contributions, contributionBase, rates),
    [contributions, rates, settings, today, rolloverBases],
  );
  // Savings since logging began, less goals and investments: only the free part can be invested.
  const pool = useMemo(
    () =>
      savingsPool({
        settings,
        transactions: txs,
        contributions: contribs,
        investments,
        schedule,
        today,
        investedFrom: cycleBefore(period, settings).startStr,
      }),
    [settings, txs, contribs, investments, schedule, today, period],
  );
  // Money that went into investments this cycle (handoff v6 §1, §2).
  const investedNow = Math.max(0, -bankMoves(investments, period.startStr, today));
  /** "$1 = ₹83.70", or "₹100 = $1.20" for rates under 1. */
  const rateEquation = (c: string, r: number) =>
    r >= 1
      ? `${formatExact(toMinor(1, c), c)} = ${rateText(r, c)}`
      : `${formatExact(toMinor(100, c), c)} = ${formatExact(toMinor(r * 100), baseCurrency())}`;
  const switched = lastSwitch(settings, today);
  const switchRate = switched ? rates.get(switched.from) : undefined;
  const pendingBase =
    settings?.currency_next && settings.currency_from && settings.currency_from > today
      ? { to: settings.currency_next, from: settings.currency_from }
      : null;

  // The switch itself, once the new cycle has started: at that cycle's rate (old -> new). A
  // fallback (stale) rate is never used; until a rate loads everything stays in the old base.
  const switchDue = !!settings?.currency_next && !!settings.currency_from && settings.currency_from <= today;
  const [switchFailed, setSwitchFailed] = useState(false);
  useEffect(() => {
    if (!switchDue || !navigator.onLine) return;
    void (async () => {
      const r = await fetchRate(settings!.currency ?? "INR", settings!.currency_from!, settings!.currency_next!).catch(
        () => null,
      );
      if (!r || r.stale) return setSwitchFailed(true);
      const { error } = await createClient().rpc("apply_base_switch", { p_rate: r.rate });
      if (error) {
        reportClientError("base_switch_failed", { ...errorFields(error), userId });
        return setSwitchFailed(true);
      }
      window.location.reload(); // every amount and the base itself changed
    })();
  }, [switchDue]);

  // Changes to last cycle after its payday come off this cycle (v5 Phase 0b, approach A).
  const lastPayday = useMemo(
    () =>
      rollover?.cycle_end === addDaysStr(period.startStr, -1) && rollover.entries
        ? (inTodaysBase(rollover.entries, txBase, rates) as Tx[])
        : null,
    [rollover, period.startStr, rates],
  );
  const changeFor = (list: Tx[]) =>
    lastCycleChange({
      settings,
      categories,
      recurringItems,
      period: cycleBefore(period, settings),
      transactions: list,
      atPayday: lastPayday,
      trips,
    });
  const changeToLast = useMemo(
    () => changeFor(txs),
    [settings, categories, recurringItems, period, txs, lastPayday, trips],
  );
  const carriedCardDebt = cardDebtCarry({ cards, transactions: txs, period, settings, atPayday: lastPayday });
  // The same change, entry by entry, for the hero's dialog and the ledger's tags (handoff v5 §3).
  const lastChanges = useMemo(
    () =>
      lastCycleChanges({
        settings,
        categories,
        recurringItems,
        period: cycleBefore(period, settings),
        transactions: txs,
        atPayday: lastPayday,
        trips,
      }) as LastCycleChange[],
    [settings, categories, recurringItems, period, txs, lastPayday, trips],
  );
  const changeTags = useMemo(
    () => new Map(lastChanges.filter((c) => c.what !== "Deleted").map((c) => [c.id, c.what as "Added" | "Edited"])),
    [lastChanges],
  );
  const [lastOpen, setLastOpen] = useState(false);
  // Read after a save's refresh, to say what it did to this cycle (toasts, handoff v5 §3).
  const changeRef = useRef(0);
  changeRef.current = changeToLast;
  const model = useMemo(
    () =>
      buildCycleModel({
        settings,
        categories,
        transactions: txs,
        recurringItems,
        period,
        today,
        lastCycleChange: changeToLast,
        cardDebtCarry: carriedCardDebt,
        trips,
        cycleLimits,
      }),
    [settings, categories, txs, recurringItems, period, today, changeToLast, carriedCardDebt, trips, cycleLimits],
  );
  const statusCtx = { cycleTransactions: model.cycleTransactions, period, today };
  const due = recurringItems
    .map((item) => ({ item, st: recurringStatus(item, statusCtx) }))
    .filter(({ item, st }) => settings?.notify_due !== false && item.active && st.key === "due")
    .map(({ item, st }) => ({ item, dueDate: st.dueDate! }));
  // Settings › Notifications: 80% warnings and over-limit warnings can each be turned off.
  const warnings = budgetWarnings({ flex: model.flex, spentByCat: model.spentByCat, dismissed: notesOff }).filter(
    (w) => (w.level === "80" ? settings?.notify_warn : settings?.notify_over) !== false,
  );
  const fxKey = fxNote ? `fx-${fxNote.kind}-${period.startStr}` : "";
  const baseNotes: Note[] = [
    pendingBase && {
      key: `base-next-${pendingBase.from}`,
      label: `From ${shortDate(pendingBase.from)}`,
      tone: "var(--lime-text)",
      text: `Your base currency switches to ${pendingBase.to} (${currencySymbol(pendingBase.to)}) on ${shortDate(pendingBase.from)}. This cycle stays in ${baseCurrency()}, so nothing here changes.`,
    },
    switchFailed && {
      key: `base-wait-${today}`,
      pushRef: `base-wait:${today}`,
      label: "Base currency",
      tone: "var(--warn)",
      text: `Couldn’t get the exchange rate to switch to ${settings?.currency_next}. Everything stays in ${baseCurrency()} until it loads; SaveFirst tries again next time you open it.`,
    },
    switched &&
      switched.on >= period.startStr && {
        key: `base-new-${switched.on}`,
        label: "New base",
        tone: "var(--lime-text)",
        text: `Everything now shows in ${switched.to}. Salary, rent, budgets and goals you set in ${switched.from} are converted at each cycle’s rate${switchRate ? ` (${rateEquation(switched.from, switchRate)} this cycle)` : ""}.`,
      },
  ].filter((n): n is Note => !!n && !notesOff.includes(n.key));
  const notes: Note[] = [
    ...baseNotes,
    ...(fxNote && !notesOff.includes(fxKey)
      ? [
          fxNote.kind === "stale"
            ? {
                key: fxKey,
                pushRef: `rates:stale:${period.startStr}`,
                label: "Rates",
                tone: "var(--warn)",
                text: `Couldn’t update exchange rates. Foreign amounts use the last known rates${fxNote.date ? `, from ${shortDate(fxNote.date)}` : ""}.`,
              }
            : {
                key: fxKey,
                pushRef: `rates:updated:${period.startStr}`,
                label: "New cycle",
                tone: "var(--lime-text)",
                text: `Exchange rates updated for this cycle: ${fxNote.rates
                  .map(([c, r]) => rateEquation(c, r))
                  .join(", ")}. Foreign bills, budgets and goals moved with them.`,
              },
        ]
      : []),
  ];
  useSessionNoticePush(
    offline
      ? []
      : [
          ...notes.flatMap((note) => (note.pushRef ? [note.pushRef] : [])),
          ...familyInvitations.invitations.map((invite) => `family:${invite.id}`),
        ],
  );
  const loadReviews = async () => {
    const request = ++reviewRequest.current;
    const [r, ro, lock, pending] = await Promise.all([
      db()
        .from("cycle_reviews")
        .select("cycle_end, rule, limits, allocation_chosen")
        .eq("user_id", userId)
        .lte("cycle_end", period.endStr)
        .order("cycle_end", { ascending: false })
        .limit(2),
      db()
        .from("cycle_rollovers")
        .select("*")
        .eq("user_id", userId)
        .eq("cycle_end", addDaysStr(period.startStr, -1))
        .maybeSingle(),
      db().rpc("locked_through", { p_user: userId }),
      db()
        .from("cycle_rollovers")
        .select("cycle_end, leftover, leftover_currency")
        .eq("user_id", userId)
        .eq("rule_source", "pending")
        .order("cycle_end")
        .limit(1)
        .maybeSingle(),
    ]);
    if (request !== reviewRequest.current) return;
    if (!pending.error) setPendingLeftover(pending.data as PendingLeftover | null);
    setLockedThrough((lock.data as string | null) ?? null);
    const list = (r.data ?? []) as Review[];
    setReviews({
      own: list.find((x) => x.cycle_end === period.endStr) ?? null,
      last: list.find((x) => x.cycle_end < period.endStr) ?? null,
    });
    setRollover((ro.data as Rollover | null) ?? null);
  };
  useEffect(() => {
    void loadReviews();
    const checkPayday = () => {
      if (document.visibilityState !== "visible") return;
      const date = toLocalDateString();
      if (date !== today) setToday(date);
      else void loadReviews();
    };
    const timer = window.setInterval(checkPayday, 5 * 60 * 1000);
    const midnight = window.setTimeout(checkPayday, msUntilNextLocalMidnight());
    document.addEventListener("visibilitychange", checkPayday);
    return () => {
      reviewRequest.current++;
      window.clearInterval(timer);
      window.clearTimeout(midnight);
      document.removeEventListener("visibilitychange", checkPayday);
    };
  }, [period.startStr, period.endStr, today, userId]);
  const pendingCycleEnd = pendingLeftover?.cycle_end;
  const salaryNoticeDue =
    today === period.startStr &&
    expectsSalary(settings, period.startStr, recurringItems) &&
    !salaryAlreadyRecorded(transactions, period.startStr);
  useEffect(() => {
    if (!salaryNoticeDue || view !== "dashboard" || offline || loadFailed || !reviews) return;
    const cycleStart = period.startStr;
    const storageKey = `sf-salary-prompt-${userId}`;
    let retry: number | undefined;
    const show = () => {
      window.clearTimeout(retry);
      if (salaryPromptShown.current === cycleStart || document.visibilityState !== "visible") return;
      try {
        if (localStorage.getItem(storageKey) === cycleStart) return;
      } catch {}
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
        retry = window.setTimeout(show, 1000);
        return;
      }
      salaryPromptShown.current = cycleStart;
      try {
        setPref(storageKey, cycleStart);
      } catch {}
      toast("Your new cycle started. Record your salary if it has arrived.", {
        tone: "info",
        action: { label: "Record salary", onClick: () => setIncome({}) },
      });
    };
    retry = window.setTimeout(show, 300);
    document.addEventListener("visibilitychange", show);
    return () => {
      window.clearTimeout(retry);
      document.removeEventListener("visibilitychange", show);
    };
  }, [salaryNoticeDue, period.startStr, userId, view, offline, loadFailed, reviews, toast]);
  const reviewPromptDay = new Date().toLocaleDateString("sv-SE", { timeZone: settings?.timezone });
  const reviewPromptKey = `${userId}:${reviewPromptDay}`;
  useEffect(() => {
    if (!pendingCycleEnd || endedReviewCycle === pendingCycleEnd || offline || loadFailed) return;
    let stopped = false;
    let checking = false;
    let claimed = false;
    let retry: number | undefined;

    const showReview = async () => {
      window.clearTimeout(retry);
      if (stopped || checking || document.visibilityState !== "visible") return;
      if (!claimed && reviewPromptChecked.current === reviewPromptKey) return;
      // Let a form the user already opened finish before showing the reminder.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
        retry = window.setTimeout(showReview, 1000);
        return;
      }
      if (!claimed) {
        checking = true;
        const { data, error } = await db().rpc("claim_cycle_review_prompt", { p_cycle_end: pendingCycleEnd });
        checking = false;
        if (stopped) return;
        if (error) {
          retry = window.setTimeout(showReview, 30000);
          return;
        }
        reviewPromptChecked.current = reviewPromptKey;
        if (!data) return;
        claimed = true;
        void showReview();
        return;
      }
      setEndedReviewCycle(pendingCycleEnd);
    };

    void showReview();
    document.addEventListener("visibilitychange", showReview);
    return () => {
      stopped = true;
      window.clearTimeout(retry);
      document.removeEventListener("visibilitychange", showReview);
    };
  }, [pendingCycleEnd, endedReviewCycle, offline, loadFailed, reviewPromptKey]);
  const openEndedReview = async (cycleEnd: string) => {
    setEndedReviewCycle(cycleEnd);
    if (reviewPromptChecked.current === reviewPromptKey) return;
    reviewPromptChecked.current = reviewPromptKey;
    await db().rpc("claim_cycle_review_prompt", { p_cycle_end: cycleEnd });
  };
  const goalName = (id: string) => goals.find((g) => g.id === id)?.name ?? "a goal";
  const nextMonth = monthName(addDaysStr(period.endStr, 1));
  const lastMonth = monthName(addDaysStr(period.startStr, -1));
  // "Undo setup" on the Payday notice: back to the last cycle's choice, with Undo.
  const undoSetup = (own: Review) =>
    act(
      () => db().from("cycle_reviews").delete().eq("user_id", userId).eq("cycle_end", own.cycle_end),
      `${nextMonth} setup undone`,
      "Couldn’t undo the setup. Try again.",
      () =>
        db()
          .from("cycle_reviews")
          .upsert({ user_id: userId, ...own }, { onConflict: "user_id,cycle_end" })
          .then((r) => (void loadReviews(), r)),
    ).then(() => loadReviews());
  // What payday did with last cycle's leftover, and why (handoff v4.1 C).
  const rolloverText = (r: Rollover) => {
    const amount = inr(Number(r.leftover));
    if (r.rule_source === "default")
      return `${amount} left from ${lastMonth} was carried into ${monthName(period.startStr)}’s safe to spend. Review the cycle before next payday to save it instead.`;
    // A goal the rule named that took nothing (complete or removed): its share went to savings.
    const rule = reviews?.last?.rule;
    const meant = rule
      ? rolloverParts(Number(r.leftover), rule, new Set((rule.goals ?? []).map((g) => g.goal_id))).goals
      : [];
    const gone = meant.filter((g) => !r.to_goals.some((t) => t.goal_id === g.goal_id));
    const parts = [
      Number(r.carried) > 0 && `${inr(Number(r.carried))} carried into safe to spend`,
      Number(r.saved) > 0 && `${inr(Number(r.saved))} to savings`,
      ...r.to_goals.map((g) => `${inr(Number(g.amount))} to ${goalName(g.goal_id)}`),
    ].filter(Boolean);
    return [
      `${amount} from ${lastMonth}: ${parts.join(", ")}.`,
      ...gone.map((g) =>
        goals.some((x) => x.id === g.goal_id)
          ? `${goalName(g.goal_id)} was complete, so its ${inr(g.amount)} went to savings.`
          : `A goal you picked was removed, so its ${inr(g.amount)} went to savings.`,
      ),
      r.rule_source === "last" && "Using your choice from last time. Change it in the next review.",
    ]
      .filter(Boolean)
      .join(" ");
  };
  const cycleNotes = (
    [
      salaryNoticeDue && {
        key: `salary-${period.startStr}`,
        label: "Record salary",
        tone: "var(--lime-text)",
        text: "Your new cycle started. Record your salary if it has arrived.",
        action: { label: "Record salary", onClick: openIncome },
        persistent: true,
      },
      pendingLeftover && {
        key: `pending-review-${pendingLeftover.cycle_end}`,
        label: "Cycle review",
        tone: "var(--lime-text)",
        text: `${formatTrimmed(Number(pendingLeftover.leftover), pendingLeftover.leftover_currency)} left in Safe to Spend from the cycle that ended ${shortDate(pendingLeftover.cycle_end)}.`,
        action: { label: "Review cycle", onClick: () => void openEndedReview(pendingLeftover.cycle_end) },
        persistent: true,
      },
      period.daysRemaining <= REVIEW_DAYS &&
        (reviews?.own
          ? {
              key: `review-${period.endStr}`,
              label: "Payday tomorrow",
              tone: "var(--lime-text)",
              text: `${nextMonth} is set up · applies at payday`,
              action: { label: "Change", onClick: () => setReviewCycle(period.endStr) },
              action2: { label: "Undo setup", onClick: () => void undoSetup(reviews.own!) },
            }
          : {
              key: `review-${period.endStr}`,
              label: "Payday tomorrow",
              tone: "var(--lime-text)",
              text: "Your cycle ends today. Review your spending and choose where any leftover goes.",
              action: { label: "Review cycle", onClick: () => setReviewCycle(period.endStr) },
            }),
      rollover &&
        rollover.rule_source !== "pending" &&
        !rollover.seen_at &&
        Number(rollover.leftover) > 0 && {
          key: `rollover-${rollover.cycle_end}`,
          label: "New cycle",
          tone: "var(--lime-text)",
          text: rolloverText(rollover),
        },
    ] as Array<Note | false | null>
  ).filter((n): n is Note => !!n && (n.persistent || !notesOff.includes(n.key)));

  // More (phones): a live summary under each Plan row. Bills still to pay counts the same
  // things as "still to pay" on Bills & recurring.
  const billsLeft =
    model.fixed.filter((c) => Number(c.monthly_limit) > (model.spentByCat.get(c.id) ?? 0)).length +
    recurringItems.filter(
      (r) =>
        r.type === "expense" &&
        model.byId.get(r.category_id ?? "")?.type !== "fixed" &&
        ["due", "upcoming"].includes(recurringStatus(r, statusCtx).key),
    ).length;
  const goalsSaved = goals.reduce(
    (s, g) =>
      s +
      Number(g.saved_before ?? 0) +
      contribs.filter((c) => c.goal_id === g.id).reduce((t, c) => t + Number(c.amount), 0),
    0,
  );
  const investedTotal = investments.filter((v) => !v.closed_on).reduce((s, v) => s + valueOf(v, interest, today), 0);
  const activeTrip = openTrips(trips, today).first;
  // Debts and Net worth (v12): what's left on loans, the debt-free date with the saved payoff plan,
  // and net worth now, over the last 12 months and against the last tracked month.
  const openDebts = debts.filter((d) => !d.closed_on);
  const debtLeft = openDebts.reduce((s, d) => s + payoff(d, debtPayments, today).left, 0);
  const debtFree = useMemo(
    () =>
      payoffPlan(
        debts,
        debtPayments,
        today,
        Number(settings?.payoff_extra ?? 0),
        settings?.payoff_method === "snowball" ? "snowball" : "avalanche",
      ).debtFreeDate,
    [debts, debtPayments, today, settings?.payoff_extra, settings?.payoff_method],
  );
  const worthInput = {
    settings,
    entries: txs,
    investments,
    interest,
    values,
    cards,
    debts,
    payments: debtPayments,
    manualMonths: netWorthMonths,
    goalMoney: goalsSaved,
    today,
  };
  const worthHistory = useMemo(
    () => netWorthHistory(worthInput),
    [settings, txs, investments, interest, values, cards, debts, debtPayments, netWorthMonths, goalsSaved, today],
  );
  const worth = useMemo(
    () => netWorth(worthInput),
    [settings, txs, investments, interest, values, cards, debts, debtPayments, goalsSaved, today],
  );
  const worthChange = changeSince(worthHistory);
  const morePlan = {
    bills: billsLeft ? `${billsLeft} still to pay this cycle` : "All paid this cycle",
    budgets: `${inr(model.flexSpent)} of ${inr(model.flexBudget)} spent`,
    goals: goals.length
      ? `${goals.length} ${goals.length === 1 ? "goal" : "goals"} · ${inr(goalsSaved)} saved`
      : "No goals yet",
    trips: activeTrip
      ? (() => {
          const s = summarize(activeTrip, txs, {
            today,
            goalHeld: goalHeld(activeTrip.goal_id, goals, contribs),
          });
          return `${activeTrip.name} · ${inr(s.spent)} of ${inr(s.budget)}`;
        })()
      : "No trip right now",
    investments: investments.some((v) => !v.closed_on)
      ? `${investments.filter((v) => !v.closed_on).length} open · ${inr(investedTotal)}`
      : "None yet",
    people: "Who owes you and who you owe",
    debts: openDebts.length
      ? `${inr(debtLeft)} left${debtFree ? ` · debt-free ${monthLabel(debtFree)}` : ""}`
      : "Loans, EMIs and a payoff plan",
    networth:
      worth.total == null
        ? "What you have minus what you owe"
        : `${inr(worth.total)}${worthChange ? ` · ${worthChange.change >= 0 ? "up" : "down"} ${inr(Math.abs(worthChange.change))}` : ""}`,
  };

  const refreshData = async () => {
    const supabase = createClient();
    const [cat, tx, goal, contrib, rec, card, bal, inv, intr, trip, vals, ppl, debt, dpay, nwm, cyl, dismissed] =
      await Promise.all([
        supabase.from("categories").select("*").eq("user_id", userId).order("name"),
        fetchAllTransactions(supabase),
        supabase.from("savings_goals").select("*").eq("user_id", userId),
        supabase.from("goal_contributions").select("id, goal_id, amount, date, transaction_id").eq("user_id", userId),
        supabase.from("recurring_items").select("*").eq("user_id", userId),
        supabase.from("credit_cards").select("*").eq("user_id", userId).order("created_at"),
        // The account balance, cash cards' figures and the saved payoff plan (the rest of settings changes only in Settings).
        supabase
          .from("user_settings")
          .select(
            "balance_amount, balance_as_of, bank_amount, bank_date, bank_checked_at, bank_check_payments, cash_amount, cash_as_of, cash_seen, cash_check_payments, cash_from, cash_low, payoff_extra, payoff_method",
          )
          .eq("user_id", userId)
          .maybeSingle(),
        supabase.from("investments").select("*").eq("user_id", userId).order("start_date"),
        supabase.from("investment_interest").select("id, investment_id, amount, date, kept").eq("user_id", userId),
        supabase.from("trips").select("*").eq("user_id", userId).order("start_date"),
        supabase.from("investment_values").select("id, investment_id, date, value").eq("user_id", userId),
        supabase.from("people").select("id, name, note, kept_apart").eq("user_id", userId).order("name"),
        supabase.from("debts").select("*").eq("user_id", userId).order("start_date"),
        supabase.from("debt_payments").select("*").eq("user_id", userId).order("date"),
        supabase.from("net_worth_months").select("*").eq("user_id", userId).order("month"),
        supabase.from("category_cycle_limits").select("category_id, cycle_start, monthly_limit").eq("user_id", userId),
        supabase.from("forecast_dismissals").select("kind, ref, dismissed_on, score").eq("user_id", userId),
      ]);
    const failedQuery = [
      cat,
      tx,
      goal,
      contrib,
      rec,
      card,
      bal,
      inv,
      intr,
      trip,
      vals,
      ppl,
      debt,
      dpay,
      nwm,
      cyl,
      dismissed,
    ].find((r) => r.error);
    if (failedQuery) {
      reportClientError("dashboard_refresh_failed", { ...errorFields(failedQuery.error), userId });
      setLoadFailed(true);
      return false;
    }
    setLoadFailed(false);
    setSyncedAt(new Date());
    setCategories(cat.data as Category[]);
    setTransactions(tx.data as Tx[]);
    setGoals(goal.data as Goal[]);
    setContributions(contrib.data as Contribution[]);
    setRecurringItems(rec.data as RecurringItem[]);
    setCards(card.data as CreditCard[]);
    if (bal.data) setSettings((s) => s && { ...s, ...bal.data });
    setInvestments(inv.data as Investment[]);
    setInterest(intr.data as InvestmentInterest[]);
    setTrips(trip.data as Trip[]);
    setValues(vals.data as InvestmentValue[]);
    setPeople(ppl.data as Person[]);
    setDebts(debt.data as Debt[]);
    setDebtPayments(dpay.data as DebtPayment[]);
    setNetWorthMonths(nwm.data as NetWorthMonth[]);
    setCycleLimits(cyl.data as CycleLimit[]);
    setForecastDismissals(dismissed.data ?? []);
    return true;
  };

  /** One-tap write: refuses offline, refreshes on success, toasts with an optional Undo. */
  const act = async (
    write: () => PromiseLike<{ error: unknown; data?: unknown }>,
    message: string,
    failMessage: string,
    undo?: (data: unknown) => PromiseLike<{ error: unknown }>,
  ) => {
    if (!navigator.onLine) {
      toast("You’re offline, so this wasn’t saved.", { error: true });
      return false;
    }
    const { error, data } = await write();
    if (error) {
      reportClientError("dashboard_action_failed", { userId, ...errorFields(error), message });
      toast(failMessage, { error: true });
      return false;
    }
    await refreshData();
    toast(
      message,
      undo && {
        undo: async () => {
          const r = await undo(data);
          if (r.error) throw r.error;
          await refreshData();
        },
      },
    );
    return true;
  };

  const db = () => createClient();

  // Foreign bills, category limits and goal targets follow each cycle's rate: once a new cycle
  // starts, fetch it (one call per currency) and re-price them. A fallback (stale) rate is never locked in.
  useEffect(() => {
    const cycleStart = period.startStr;
    const stale = staleCurrencies([...recurringItems, ...categories, ...goals], cycleStart);
    if (!stale.length) return;
    void (async () => {
      const rates = new Map<string, number>();
      let staleFrom: string | null = null;
      for (const c of stale) {
        const r = await fetchRate(c, cycleStart).catch(() => null);
        if (r && !r.stale) rates.set(c, r.rate);
        else staleFrom = r?.date ?? staleFrom ?? "";
      }
      // Notices (design handoff v3, Currency): rates couldn't update, or they did for this cycle.
      if (staleFrom !== null) setFxNote({ kind: "stale", date: staleFrom });
      else if (rates.size) setFxNote({ kind: "updated", rates: [...rates] });
      const writes = [
        ...repricePatches(recurringItems, "amount", cycleStart, rates).map((p) =>
          db().from("recurring_items").update(p.patch).eq("id", p.id),
        ),
        ...repricePatches(categories, "monthly_limit", cycleStart, rates).map((p) =>
          db().from("categories").update(p.patch).eq("id", p.id),
        ),
        ...repricePatches(goals, "target_amount", cycleStart, rates).map((p) =>
          db().from("savings_goals").update(p.patch).eq("id", p.id),
        ),
      ];
      if (!writes.length) return;
      await Promise.all(writes);
      await refreshData();
    })();
  }, [period.startStr]);

  const recordItem = (item: RecurringItem) => {
    const st = recurringStatus(item, statusCtx);
    const date = st.dueDate && st.dueDate <= today ? st.dueDate : today;
    // Split every month (handoff v8 §1.7). The database applies the split; this only words it.
    const cycle = cycleKeyFor(date, schedule);
    const sp = item.type === "expense" ? splitFor(item.split, cycle) : null;
    // No set day: you check the amount and the split each time, in Log expense.
    if (sp?.dir === "me" && !item.day_of_month) return openExpense({ itemId: item.id });
    const owed = sp?.dir === "me" ? Object.entries(sp.shares) : [];
    const paused =
      !sp &&
      !!item.split &&
      (item.split.paused ?? []).includes(cycle) &&
      splitLive({ ...item.split, paused: [] }, cycle);
    const msg =
      sp?.dir === "them"
        ? `Your ${inr(sp.mine)} for ${item.name} is added to what you owe ${sp.people[0]}.`
        : `Recorded ${item.name} · ${inr(item.amount)}` +
          (owed.length
            ? ` · ${owed.map(([n]) => n).join(", ")}’s ${inr(owed.reduce((s, [, v]) => s + Number(v), 0))} added to People`
            : "") +
          (paused ? " · not split this month" : "");
    act(
      () =>
        db().rpc("record_entry_with_recurring", {
          p_type: item.type,
          p_amount: Number(item.amount),
          p_date: date,
          p_category_id: item.category_id,
          p_note: item.name,
          p_item_id: item.id,
          p_income_type: item.income_type,
          p_cycle_key: cycle,
        }),
      msg,
      `Couldn’t record ${item.name}. Try again.`,
      (txId) =>
        db()
          .from("transactions")
          .delete()
          .eq("id", txId as string),
    );
  };
  const skipItem = (item: RecurringItem) =>
    act(
      () =>
        db()
          .from("recurring_items")
          .update({ skip_month: cycleKey(period) })
          .eq("id", item.id),
      `Skipped ${item.name} for this cycle`,
      `Couldn’t skip ${item.name}. Try again.`,
      () => db().from("recurring_items").update({ skip_month: null }).eq("id", item.id),
    );
  const toggleItem = (item: RecurringItem) =>
    act(
      () => db().from("recurring_items").update({ active: !item.active }).eq("id", item.id),
      item.active ? `${item.name} stopped repeating · past entries kept` : `${item.name} repeats again`,
      `Couldn’t update ${item.name}. Try again.`,
      () => db().from("recurring_items").update({ active: item.active }).eq("id", item.id),
    );
  const dismiss = (key: string) => {
    // What payday did is shown once, on any device.
    if (rollover && key === `rollover-${rollover.cycle_end}`)
      void db().from("cycle_rollovers").update({ seen_at: new Date().toISOString() }).eq("id", rollover.id);
    const next = [...notesOff, key];
    setNotesOff(next);
    try {
      setPref(NOTES_OFF_KEY, JSON.stringify(next));
    } catch {}
  };
  const dismissInsight = (kind: "recurring" | "season", ref: string) =>
    db()
      .from("forecast_dismissals")
      .upsert({ user_id: userId, kind, ref, dismissed_on: today }, { onConflict: "user_id,kind,ref" });

  const completeInsight = async (save: () => Promise<boolean>, focus: () => HTMLElement | null) => {
    if (savingInsight) return;
    setSavingInsight(true);
    try {
      if (await save()) {
        setPendingAct(null);
        setPaymentKey(null);
        requestAnimationFrame(() => focus()?.focus());
      }
    } finally {
      setSavingInsight(false);
    }
  };

  const applyPayment = (action: "make" | "not", candidate: NonNullable<typeof payment>) => {
    const day = Math.min(candidate.dayOfMonth, 28); // Recurring rules support days 1–28.
    const due = dueDateInCycle(day, period);
    const last = candidate.dates.at(-1) ?? "";
    return completeInsight(
      () =>
        act(
          () =>
            action === "make"
              ? db()
                  .from("recurring_items")
                  .insert({
                    user_id: userId,
                    type: "expense",
                    name: candidate.name,
                    amount: candidate.amount,
                    category_id: candidate.categoryId,
                    day_of_month: day,
                    // The matching expense was already logged by hand. Don't reserve it again this cycle.
                    skip_month: last >= period.startStr || due <= today ? cycleKey(period) : null,
                  })
              : dismissInsight("recurring", candidate.key),
          action === "make" ? `${candidate.name} repeats monthly` : `Dismissed ${candidate.name}`,
          "Couldn’t save that. Try again.",
        ),
      () =>
        document.getElementById(view === "bills" ? "mp-row" : "mp-card") ??
        document.getElementById(view === "bills" ? "rec-h" : "ss-card") ??
        document.getElementById("home-tiles"),
    );
  };

  const applySeason = (note: NonNullable<typeof season>, startGoal: boolean) => {
    const name = seasonGoalName(note.month);
    let goalId: string | undefined;
    return completeInsight(
      () =>
        act(
          async () => {
            if (!startGoal) return dismissInsight("season", note.ref);
            const result = await db()
              .from("savings_goals")
              .insert({
                user_id: userId,
                name,
                target_amount: note.extra,
                target_date: note.saveBy,
              })
              .select("id")
              .single();
            goalId = result.data?.id;
            return result;
          },
          startGoal ? `Created ${name}` : "Season heads-up dismissed",
          "Couldn’t save that. Try again.",
        ),
      () => {
        if (goalId) {
          go("goals");
          setJump(`goal-${goalId}`);
          return null;
        }
        return document.getElementById("mp-card") ?? document.getElementById("home-tiles");
      },
    );
  };

  const paymentInsight = (row: boolean) =>
    payment && (
      <section
        id={row ? "mp-row" : "mp-card"}
        tabIndex={-1}
        className={`flex flex-col gap-2 rounded-[18px] border border-dashed p-4 ${row ? "border-lime bg-lime-soft" : `bg-tile ${requestedPayment ? "border-lime" : "border-line-2"}`}`}
      >
        <span className="eyebrow">{row ? "Looks monthly" : "Looks like a monthly payment"}</span>
        <h2 className="m-0 font-serif text-2xl">{payment.name}</h2>
        <p className="m-0 text-sm text-ink-2">
          About {inr(payment.amount)} around the {ordinal(payment.dayOfMonth)}.
        </p>
        {!row && (
          <>
            <ul aria-label="Recent matching payments" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
              {payment.dates.slice(-3).map((date) => (
                <li key={date} className="rounded-full border border-line px-2.5 py-1 text-xs">
                  <time dateTime={date}>{shortDate(date)}</time>
                </li>
              ))}
            </ul>
            <p className="m-0 text-sm text-ink-2">Make it recurring to see it coming in Bills &amp; recurring.</p>
          </>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={INSIGHT_PRIMARY}
            disabled={savingInsight}
            onClick={() => void applyPayment("make", payment)}
          >
            Make recurring
          </button>
          <button
            type="button"
            className={INSIGHT_SECONDARY}
            disabled={savingInsight}
            onClick={() => void applyPayment("not", payment)}
          >
            Not recurring
          </button>
        </div>
      </section>
    );
  const retryOnline = async () => {
    setRetrying(true);
    const ok = navigator.onLine && (await refreshData());
    setRetrying(false);
    toast(ok ? "Back online" : "Still offline. We’ll reconnect when the network is back.", {
      tone: ok ? "done" : "offline",
    });
  };
  /** Add, Log expense and Record income stay tappable offline so they can explain themselves. */
  const needsNet = (open: () => void) => () =>
    offline ? toast("Adding needs a connection. Try again when you’re back online.", { tone: "offline" }) : open();
  const exportCsv = () => {
    const blob = new Blob([`﻿${transactionsToCsv(transactions as never[])}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `savefirst-${period.startStr.slice(0, 7)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`Exported ${transactions.length} entries as CSV`);
  };

  const eligibleReceiptTrips =
    editing && canLinkTripReceipt(editing)
      ? trips.filter((trip) => !trip.ended_at && bookable(trip, [editing]).length)
      : [];

  const logDraft = (d: BankDraft, categoryId: string | null, reimburse = false) => {
    const typed = String(toMajor(d.amount, d.currency));
    if (d.kind === "credit")
      return setIncome({
        typed,
        draft: { id: d.id, amount: d.amount, payee: d.payee, date: d.sms_date, currency: d.currency, reimburse },
      });
    openExpense({
      typed,
      currency: d.currency,
      payee: d.payee ?? undefined,
      date: d.sms_date,
      categoryId: categoryId ?? undefined,
      method: d.kind === "card" ? "credit_card" : d.upi_ref ? "upi" : null,
      cardId: d.card_id,
      draft: { id: d.id, key: d.dedupe_key },
    });
  };

  const popupCtx: PopupContext = {
    people,
    userId,
    today,
    period,
    schedule,
    ledgerCurrencyOn: (day) =>
      settings?.currency_next && settings.currency_from && day >= settings.currency_from
        ? settings.currency_next
        : (settings?.currency ?? baseCurrency()),
    earliest: cycleBefore(period, settings).startStr,
    refreshCards: async () => void (await refreshData()),
    model,
    categories,
    transactions: txs,
    recurringItems,
    cards,
    goals,
    cash: cashTracked(settings) ? { now: cashInHand(settings, txs) ?? 0, low: Number(settings?.cash_low ?? 0) } : null,
    // Same figure as the Account balance card (investments moved money too).
    bankBalance: (extra = []) =>
      trackedBalance(
        settings,
        bankEntries(seenBy([...txs, ...(extra as Tx[])], today), settings),
        settings?.balance_as_of ? bankMoves(investments, settings.balance_as_of, today) : 0,
      ),
    previewSafe: (extra, removeId) => {
      const list = [...txs.filter((t) => t.id !== removeId), ...(extra as Tx[])];
      return buildCycleModel({
        settings,
        categories,
        recurringItems,
        period,
        today,
        transactions: list,
        lastCycleChange: changeFor(list),
        cardDebtCarry: cardDebtCarry({ cards, transactions: list, period, settings, atPayday: lastPayday }),
        trips,
        cycleLimits,
      }).safe;
    },
    saved: async (message, undo) => {
      const before = changeRef.current;
      await refreshData();
      // Let the refreshed rows render, then say what a change to last cycle did to this one.
      await new Promise((r) => setTimeout(r, 0));
      const moved = changeRef.current - before;
      toast(
        moved
          ? `${message} · ${inr(Math.abs(moved))} ${moved < 0 ? "comes off" : "goes back into"} this cycle’s safe to spend`
          : message,
        undo && {
          undo: async () => {
            const r = await undo();
            if (r.error) throw r.error;
            await refreshData();
          },
        },
      );
    },
  };

  const balanceEntries = useMemo(() => bankEntries(txs, settings), [txs, settings]);
  const bankDiscrepancy = useMemo(
    () =>
      settings?.balance_as_of && settings.bank_date
        ? bankGap(
            settings,
            balanceEntries,
            bankMoves(investments, settings.balance_as_of, settings.bank_date, settings.bank_checked_at),
          )
        : null,
    [settings, balanceEntries, investments],
  );
  const checkedBankOn = bankDiscrepancy === null ? null : settings?.bank_date;
  const lastBankCheck = checkedBankOn ?? settings?.balance_as_of;
  const bankCheckDue = settings?.balance_amount != null && weeklyCheckDue(lastBankCheck, today);
  const lastCashCount = cashTracked(settings) ? settings?.cash_as_of : null;
  const balanceNotices: Note[] = [];
  const snoozeReminder = async (field: "bank_reminder_snoozed_until" | "cash_reminder_snoozed_until") => {
    const tomorrow = addDaysStr(today, 1);
    const { error } = await db()
      .from("user_settings")
      .update({ [field]: tomorrow })
      .eq("user_id", userId)
      .select(field)
      .single();
    if (error) {
      reportClientError("balance_reminder_snooze_failed", { userId, ...errorFields(error) });
      toast("Couldn’t snooze the reminder. Try again.", { error: true });
      return;
    }
    setSettings((s) => s && { ...s, [field]: tomorrow });
    toast("Reminder snoozed until tomorrow");
  };
  if (
    bankCheckDue &&
    (bankDiscrepancy === null || bankDiscrepancy === 0) &&
    weeklyCheckDue(lastBankCheck, today, settings?.bank_reminder_snoozed_until)
  ) {
    balanceNotices.push({
      key: "bank-check",
      label: "Bank check",
      tone: "var(--lime-text)",
      text: `${checkedBankOn ? `Last checked against your bank ${whenSaid(checkedBankOn, today)}.` : "You haven’t checked this against your bank yet."} A weekly check catches anything you missed logging.`,
      action: { label: "Check now", onClick: () => setAskBalance(true) },
      action2: { label: "Remind me tomorrow", onClick: () => void snoozeReminder("bank_reminder_snoozed_until") },
      dismissible: false,
    });
  }
  if (lastCashCount && weeklyCheckDue(lastCashCount, today, settings?.cash_reminder_snoozed_until)) {
    balanceNotices.push({
      key: "cash-count",
      label: "Cash count",
      tone: "var(--lime-text)",
      text: `Last counted your cash ${whenSaid(lastCashCount, today)}. Count it to check what’s in your wallet.`,
      action: { label: "Count now", onClick: () => setAskCashCount(true) },
      action2: { label: "Remind me tomorrow", onClick: () => void snoozeReminder("cash_reminder_snoozed_until") },
      dismissible: false,
    });
  }

  const dateLong = new Date(`${today}T12:00:00`)
    .toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })
    .replace(/^(\w+) /, "$1, ");

  return (
    <div data-dashboard-ready className="min-h-screen w-full overflow-x-clip">
      <div ref={shell} className="mx-auto flex max-w-[1240px] flex-col gap-3.5 px-6 pt-[18px] pb-14 max-[480px]:px-3.5">
        <AppHeader
          account={{
            name: settings?.display_name ?? null,
            email: props.initialUser.email ?? "",
            avatarUrl: settings?.avatar_url ?? null,
            verified: props.initialUser.verified,
            palette: settings?.color_palette,
          }}
          current={SHELL_VIEWS.find((tab) => tab === view) ?? (view === "networth" ? null : "dashboard")}
          onTab={goToTab}
          familyInviteCount={familyInvitations.invitations.length}
        >
          {view === "dashboard" && (
            <>
              <button
                type="button"
                onClick={needsNet(() => openIncome())}
                aria-disabled={offline || undefined}
                className="h-[38px] cursor-pointer aria-disabled:opacity-45 rounded-full border border-line bg-transparent px-[15px] text-[13px] font-semibold transition-[border-color,transform] hover:border-ink-2 active:scale-[.96] max-[720px]:hidden"
              >
                Record income
              </button>
              <button
                type="button"
                id="open-fast-expense-btn"
                data-log-bounce
                onClick={needsNet(() => openExpense())}
                aria-disabled={offline || undefined}
                className="flex h-[38px] cursor-pointer aria-disabled:opacity-45 items-center gap-2 rounded-full border-0 bg-lime px-4 text-sm font-bold text-lime-ink transition-[transform,box-shadow] hover:-translate-y-px hover:shadow-[0_8px_24px_-10px_var(--lime)] active:scale-[.96] max-[720px]:hidden"
              >
                <Plus size={16} />
                Log expense
              </button>
            </>
          )}
        </AppHeader>

        {offline && <OfflineBanner retrying={retrying} onRetry={retryOnline} />}
        {/* Pages opened from More (phone only, handoff v9 §1.1) go back to it; the More tab stays lit. */}
        {!offline && FROM_MORE.includes(view) && !(view === "debts" && debtSub) && (
          <button
            type="button"
            onClick={() => go("more")}
            className="-mt-2 -mb-1 -ml-2.5 flex h-11 cursor-pointer items-center gap-0.5 self-start rounded-full border-0 bg-transparent pr-3.5 pl-1.5 text-sm font-semibold text-ink-2 hover:text-ink active:bg-tile-2 min-[720px]:hidden"
          >
            <ChevronLeft size={20} aria-hidden />
            More
          </button>
        )}
        {offline && view !== "more" ? (
          <OfflineShell eyebrow={OFFLINE_EYEBROW[view]} syncedAt={syncedAt} tiles={view === "dashboard"} />
        ) : view === "reports" ? (
          <ReportsView
            userId={userId}
            goals={goals
              .filter((g) => !goals.some((child) => child.parent_id === g.id))
              .map((g) => ({
                id: g.id,
                name: g.name,
                remaining: Math.max(0, Number(g.target_amount) - goalHeld(g.id, goals, contribs)),
                target: g.target_date,
              }))
              .filter((g) => g.remaining > 0)}
            transactions={txs}
            categories={categories}
            categoryColor={categoryColor}
            settings={settings}
            recurringItems={recurringItems}
            today={today}
            onChanged={refreshData}
            cards={cards}
            debts={debts}
            debtPayments={debtPayments}
            investments={investments}
            interest={interest}
            cycleLimits={cycleLimits}
            onInvestments={() => go("investments")}
            convertedNote={
              switched && switchRate && txs.some((t) => t.recorded_currency)
                ? `Before ${shortDate(switched.on)}, amounts are converted from ${switched.from} at today’s rate (${rateEquation(switched.from, switchRate)}).`
                : null
            }
          />
        ) : view === "trips" ? (
          <Trips
            groupEdit={groupEdit}
            onGroupEditHandled={() => setGroupEdit(null)}
            groupReceipt={groupReceipt}
            onGroupReceiptHandled={() => setGroupReceipt(null)}
            ctx={popupCtx}
            categoryColor={categoryColor}
            trips={trips}
            goals={goals}
            contributions={contribs}
            act={act}
            planGoal={planGoal}
            onPlanned={() => setPlanGoal(null)}
          />
        ) : view === "people" ? (
          <People ctx={popupCtx} people={people} trips={trips} act={act} />
        ) : view === "family" ? (
          <FamilyView revision={familyRevision} />
        ) : view === "investments" ? (
          <Investments
            investments={investments}
            interest={interest}
            values={values}
            goals={goals}
            contributions={contribs}
            balanceFrom={settings?.balance_as_of ?? null}
            today={today}
            earliest={cycleBefore(period, settings).startStr}
            pool={pool}
            act={act}
          />
        ) : view === "debts" ? (
          <Debts
            ctx={popupCtx}
            debts={debts}
            payments={debtPayments}
            payoffExtra={Number(settings?.payoff_extra ?? 0)}
            payoffMethod={settings?.payoff_method ?? "avalanche"}
            act={act}
            onSub={setDebtSub}
          />
        ) : view === "networth" ? (
          <NetWorth
            userId={userId}
            today={today}
            input={worthInput}
            worth={worth}
            history={worthHistory}
            change={worthChange}
            loans={openDebts.length}
            act={act}
            onGo={go}
            onAddBank={() => {
              go("dashboard");
              setAskBalance(true);
            }}
          />
        ) : view === "more" ? (
          <More
            plan={morePlan}
            verified={props.initialUser.verified}
            offline={offline}
            onGo={go}
            onHome={() => go("dashboard")}
          />
        ) : loadFailed ? (
          <section
            role="alert"
            className="flex flex-col items-start gap-3.5 rounded-[18px] border border-line bg-tile p-[clamp(24px,5vw,40px)]"
          >
            <span className="eyebrow text-danger">Couldn’t load</span>
            <h2 className="m-0 font-serif text-[clamp(34px,5vw,48px)] leading-none font-normal text-pretty">
              Your numbers didn’t <em>load.</em>
            </h2>
            <p className="m-0 max-w-[520px] font-serif text-xl leading-[1.35] text-pretty text-ink-2 italic">
              Nothing you entered has been lost. Try again, or check the status page if it keeps happening.
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 pt-1.5">
              <button
                type="button"
                onClick={refreshData}
                className="h-11 cursor-pointer rounded-full border-0 bg-lime px-5 text-sm font-bold text-lime-ink active:scale-[.97]"
              >
                Try again
              </button>
            </div>
          </section>
        ) : (
          <>
            {view === "dashboard" && (
              <>
                <div className="eyebrow flex flex-wrap justify-between gap-x-6 gap-y-1.5 px-1 pb-1">
                  <span>{dateLong}</span>
                  <span>
                    {cycleLabel(period)}
                    {pendingPayDay &&
                      ` · Payday moves to the ${payDayLabel(pendingPayDay.payDay)} from ${shortDate(pendingPayDay.from)}`}
                    {pendingBase && ` · in ${pendingBase.to} from ${shortDate(pendingBase.from)}`}
                  </span>
                </div>

                <BankDrafts
                  ctx={popupCtx}
                  offline={offline}
                  onLog={(d, categoryId, reimburse) => needsNet(() => logDraft(d, categoryId, reimburse))()}
                />

                <InstallCard />

                <Notices
                  familyInvitations={familyInvitations}
                  notes={[...cycleNotes, ...balanceNotices, ...notes]}
                  due={due}
                  warnings={warnings}
                  daysLeft={period.daysRemaining}
                  today={today}
                  onRecord={recordItem}
                  onSkip={skipItem}
                  onDismiss={dismiss}
                />

                <div className="flex flex-wrap gap-3.5">
                  <SafeToSpend
                    model={model}
                    breakdown={debtBreakdown({ model, debts, recurringItems, period, today, cards, transactions: txs })}
                    daysLeft={period.daysRemaining}
                    carriedFrom={lastMonth}
                    onLastCycle={lastChanges.length ? () => setLastOpen(true) : undefined}
                    invested={investedNow}
                    transactions={txs}
                    today={today}
                    cycleDays={period.totalDays}
                    cycleStart={period.startStr}
                    onLogAgain={(c) =>
                      needsNet(() =>
                        openExpense({
                          amount: c.amount,
                          note: c.note,
                          payee: c.payee,
                          categoryId: c.category_id ?? undefined,
                        }),
                      )()
                    }
                  />
                  <UntilPayday
                    model={model}
                    period={period}
                    today={today}
                    transactions={txs}
                    recurringItems={recurringItems}
                    settings={settings}
                    categories={categories}
                  />
                </div>

                {(payment || season) && (
                  <div
                    id="ins"
                    className="grid scroll-mt-20 gap-3.5 min-[720px]:grid-flow-col min-[720px]:auto-cols-fr"
                  >
                    {paymentInsight(false)}
                    {season && (
                      <section
                        id="ss-card"
                        tabIndex={-1}
                        className="flex flex-col gap-2 rounded-[18px] border border-line bg-tile p-4"
                      >
                        <span className="eyebrow">Heads-up for {seasonMonth(season.month)}</span>
                        <h2 className="m-0 font-serif text-2xl">
                          Last {seasonMonth(season.month)} you spent{" "}
                          <span className="text-warn">{inr(season.extra)} more</span> on {season.name}
                        </h2>
                        <div aria-hidden className="flex h-9 w-36 items-end gap-1">
                          {season.bars.map((spent, i) => (
                            <span
                              key={i}
                              className="min-h-px flex-1 rounded-t-sm"
                              style={{
                                height: `${(100 * spent) / Math.max(1, ...season.bars)}%`,
                                background: categoryColor(season.categoryId),
                                opacity: i === season.bars.length - 1 ? 1 : 0.5,
                              }}
                            />
                          ))}
                        </div>
                        <p className="m-0 text-sm text-ink-2">
                          If you expect similar spending, set the extra aside by {shortDate(season.saveBy)}. The date is
                          based on last year’s biggest spending day in this category.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            className={INSIGHT_PRIMARY}
                            disabled={savingInsight}
                            onClick={() => void applySeason(season, true)}
                          >
                            Start a goal
                          </button>
                          <button
                            type="button"
                            className={INSIGHT_SECONDARY}
                            disabled={savingInsight}
                            onClick={() => void applySeason(season, false)}
                          >
                            Not now
                          </button>
                        </div>
                      </section>
                    )}
                  </div>
                )}

                {/* Three titled groups (v8 §1.1): a 3-column grid on wide screens, where display: contents
                    puts each group's heading and tiles down its column so a row's tiles match in
                    height; stacked groups below 720px. Row 4 (v12): Net worth across columns 1–2,
                    Debts under Trips; on phones Net worth sits full width before Coming up. */}
                <div className="flex flex-wrap gap-x-3.5 gap-y-7 min-[720px]:grid min-[720px]:grid-flow-col min-[720px]:grid-cols-3 min-[720px]:grid-rows-[auto_auto_auto_auto] min-[720px]:gap-y-3">
                  <TileGroup title="Money you have" sub="Bank and wallet" headingId="home-tiles">
                    <AccountBalance
                      settings={settings}
                      entries={balanceEntries}
                      gap={bankDiscrepancy}
                      checkDue={bankCheckDue}
                      byId={model.byId}
                      today={today}
                      earliest={cycleBefore(period, settings).startStr}
                      cycleStart={period.startStr}
                      act={act}
                      refresh={refreshData}
                      investments={investments}
                      ask={askBalance}
                      onAsked={() => setAskBalance(false)}
                    />
                    <CashInHand
                      ctx={popupCtx}
                      settings={settings}
                      act={act}
                      askCount={askCashCount}
                      onAsked={() => setAskCashCount(false)}
                      renderDifferenceEntry={(difference, onClose, onSaved) =>
                        difference < 0 ? (
                          <ExpenseDialog
                            ctx={popupCtx}
                            prefill={{ amount: -difference, fromCashCount: true }}
                            onClose={onClose}
                            onSaved={onSaved}
                          />
                        ) : (
                          <IncomeDialog ctx={popupCtx} typed={toField(difference)} receivedInCash onClose={onClose} />
                        )
                      }
                    />
                  </TileGroup>
                  <TileGroup title="Money elsewhere" sub="Invested or owed">
                    <InvestmentsCard
                      investments={investments}
                      interest={interest}
                      values={values}
                      today={today}
                      cycle={period.startStr}
                      investedNow={investedNow}
                      onOpen={() => go("investments")}
                    />
                    <PeopleCard entries={txs} today={today} onOpen={() => go("people")} />
                  </TileGroup>
                  <NetWorthCard
                    worth={worth}
                    history={worthHistory}
                    change={worthChange}
                    onOpen={() => go("networth")}
                    onAddBalance={() => setAskBalance(true)}
                    wide={!activeTrip}
                  />
                  <TileGroup title="Coming up" sub="Bills and plans">
                    <CardBills
                      cards={cards}
                      entries={txs}
                      today={today}
                      onPay={(id) => setPayCard({ cardId: id ?? null })}
                    />
                    <TripsCard
                      trips={trips}
                      entries={txs}
                      goals={goals}
                      contributions={contribs}
                      today={today}
                      onOpen={() => go("trips")}
                    />
                    <DebtsCard
                      debts={debts}
                      payments={debtPayments}
                      today={today}
                      extra={Number(settings?.payoff_extra ?? 0)}
                      method={settings?.payoff_method ?? "avalanche"}
                      onOpen={() => go("debts")}
                    />
                  </TileGroup>
                </div>
              </>
            )}

            {/* Phones: budgets, goals, bills and the ledger move to their own pages. */}
            {(view === "dashboard" || view === "budgets" || view === "goals") && (
              <div
                id="budgets"
                className={`flex scroll-mt-20 flex-wrap gap-3.5 ${view === "dashboard" ? "max-[720px]:hidden" : ""}`}
              >
                {view !== "goals" && (
                  <Budgets
                    flex={model.flex}
                    categoryColor={categoryColor}
                    spentByCat={model.spentByCat}
                    flexSpent={model.flexSpent}
                    flexBudget={model.flexBudget}
                    onManage={() => setCategoriesOpen(true)}
                    pending={
                      reviews?.own?.limits.length
                        ? {
                            limits: new Map(reviews.own.limits.map((l) => [l.category_id, Number(l.monthly_limit)])),
                            from: addDaysStr(period.endStr, 1),
                          }
                        : undefined
                    }
                  />
                )}
                {view !== "budgets" && (
                  <Goals
                    goals={goals}
                    contributions={contribs}
                    userId={userId}
                    today={today}
                    cycleStart={period.startStr}
                    onChanged={async () => void (await refreshData())}
                    onUse={(g) => openExpense({ fromGoal: g, amount: g.held, note: g.name })}
                    onInvestments={() => go("investments")}
                    onPlanTrip={(g) => {
                      setPlanGoal(g.id);
                      go("trips");
                    }}
                  />
                )}
              </div>
            )}

            {(view === "dashboard" || view === "bills") && (
              <div id="bills" className={`scroll-mt-20 ${view === "dashboard" ? "max-[720px]:hidden" : ""}`}>
                <BillsRecurring
                  suggestion={paymentInsight(true)}
                  items={recurringItems}
                  fixed={model.fixed}
                  byId={model.byId}
                  spentByCat={model.spentByCat}
                  skippedCats={model.skippedCats}
                  cycleTransactions={model.cycleTransactions as Tx[]}
                  unpaidBills={model.unpaidBills}
                  period={period}
                  today={today}
                  onRecord={recordItem}
                  onToggle={toggleItem}
                  onAddBill={() => openExpense({ repeat: true })}
                  onPayBill={(c) =>
                    openExpense({
                      categoryId: c.id,
                      amount: Math.max(0, Number(c.monthly_limit) - (model.spentByCat.get(c.id) ?? 0)),
                      note: c.name,
                    })
                  }
                  onEdit={setEditingItem}
                  onManage={() => setCategoriesOpen(true)}
                />
              </div>
            )}

            {(view === "dashboard" || view === "ledger") && (
              <div id="ledger" className={`scroll-mt-20 ${view === "dashboard" ? "max-[720px]:hidden" : ""}`}>
                <Ledger
                  entries={txs}
                  trips={trips}
                  schedule={schedule}
                  lockedThrough={lockedThrough}
                  changeTags={changeTags}
                  byId={model.byId}
                  cards={cards}
                  today={today}
                  onEdit={(t) => {
                    if (t.group_entry_id && t.trip_id) {
                      setGroupEdit({ tripId: t.trip_id, entryId: t.group_entry_id });
                      go("trips");
                    } else setEditing(transactions.find((x) => x.id === t.id) ?? t);
                  }}
                  onExport={exportCsv}
                  onIncome={() => openIncome()}
                  onExpense={() => openExpense()}
                  alwaysOpen={view === "ledger"}
                  act={act}
                  onReimburse={setReimb}
                />
              </div>
            )}
          </>
        )}
        <CookieBanner nav />
        {settings && (
          <AppNotices
            policyVersion={settings.policy_version}
            policyAcceptedAt={settings.policy_accepted_at}
            googleAvatarOffer={view === "dashboard" && props.googleAvatarOffer && !settings.avatar_url}
            onAvatarSaved={(url) => setSettings((current) => current && { ...current, avatar_url: url })}
          />
        )}
        <BottomNav
          current={NAV_TAB[view]}
          onGo={(t) => goToTab(t === "home" ? "dashboard" : t)}
          onAdd={needsNet(() => openExpense())}
          addDisabled={offline}
        />
      </div>

      {expense && (
        <ExpenseDialog
          ctx={popupCtx}
          prefill={expense}
          onClose={() => setExpense(null)}
          // Expense logged (v9 §2): once the sheet has gone (220ms), the figure and the button bounce.
          onSaved={() => setTimeout(() => bounce(document.querySelectorAll("[data-log-bounce]")), 240)}
          onSwitch={
            Object.keys(expense).length === 0 || expense.typed !== undefined
              ? (typed) => {
                  setExpense(null);
                  setIncome({ typed });
                }
              : undefined
          }
        />
      )}
      {income && (
        <IncomeDialog
          ctx={popupCtx}
          typed={income.typed}
          draft={income.draft}
          onClose={() => setIncome(null)}
          onSwitch={(typed) => {
            setIncome(null);
            setExpense({ typed });
          }}
        />
      )}
      {editing && (
        <EditEntryDialog
          ctx={popupCtx}
          entry={editing}
          onClose={() => setEditing(null)}
          linkTrips={eligibleReceiptTrips}
          onLinkTrip={(trip) => {
            setEditing(null);
            if (trip.group_currency || isSharedTripReceipt(editing)) {
              setTripLink({ trip, entry: editing });
              return;
            }
            const db = createClient();
            void act(
              () => db.rpc("tag_trip", { p_tx: editing.id, p_trip: trip.id }),
              `Linked expense to ${trip.name}`,
              "Couldn’t link the expense to the trip.",
              () => db.rpc("tag_trip", { p_tx: editing.id, p_trip: null }),
            );
          }}
          receiptTrips={eligibleReceiptTrips.filter((trip) => trip.group_currency)}
          onSplitReceipt={(tripId) => {
            setGroupReceipt({ tripId, entryId: editing.id });
            setEditing(null);
            go("trips");
          }}
        />
      )}
      {tripLink &&
        (tripLink.trip.group_currency ? (
          <GroupExpenseSheet
            trip={tripLink.trip}
            ctx={popupCtx}
            booking={tripLink.entry}
            onClose={() => setTripLink(null)}
          />
        ) : (
          <LegacyTripReceiptDialog
            trip={tripLink.trip}
            ctx={popupCtx}
            booking={tripLink.entry}
            onClose={() => setTripLink(null)}
            onSaved={() => setTripLink(null)}
          />
        ))}
      <ReimburseDialog state={reimb} ctx={popupCtx} act={act} onClose={() => setReimb(null)} />
      <LastCycleDialog
        open={lastOpen}
        onClose={() => setLastOpen(false)}
        cycleName={lastMonth}
        changes={lastChanges}
        byId={model.byId}
      />
      {categoriesOpen && <CategoriesDialog ctx={popupCtx} onClose={() => setCategoriesOpen(false)} />}
      {editingItem && <RecurringDialog ctx={popupCtx} item={editingItem} onClose={() => setEditingItem(null)} />}
      {payCard && <CardBillDialog ctx={popupCtx} cardId={payCard.cardId} onClose={() => setPayCard(null)} />}
      {reviewCycle === period.endStr && reviews && (
        <ReviewDialog
          ctx={popupCtx}
          own={reviews.own}
          last={reviews.last}
          live={liveGoals(goals, contribs)}
          forecastInputs={{ settings, debts, payments: debtPayments }}
          hidden={forecastHidden}
          onClose={() => {
            setReviewCycle(null);
            void loadReviews();
          }}
        />
      )}
      {pendingLeftover && endedReviewCycle === pendingLeftover.cycle_end && (
        <EndedCycleReviewDialog
          key={pendingLeftover.cycle_end}
          ctx={popupCtx}
          pending={pendingLeftover}
          settings={settings}
          live={liveGoals(goals, contribs)}
          onClose={() => setEndedReviewCycle(null)}
          onAllocated={async (applied) => {
            setEndedReviewCycle(null);
            await Promise.all([loadReviews(), refreshData()]);
            toast(applied ? "Leftover moved" : "This leftover was already moved");
          }}
        />
      )}
      {/* Confirmation dialog for "Monthly payment found" push action. */}
      {pendingAct && requestedPayment && (
        <Dialog
          open
          onClose={() => {
            if (!savingInsight) setPendingAct(null);
          }}
          eyebrow="Monthly payment found"
          title={pendingAct === "make" ? "Make it recurring?" : "Not recurring?"}
          size="sm"
          onSubmit={() => void applyPayment(pendingAct, requestedPayment)}
          submitLabel={pendingAct === "make" ? "Make recurring" : "Not recurring"}
          busy={savingInsight}
          cancelLabel="Cancel"
          showCancel
        >
          <p className="m-0 text-sm text-pretty text-ink-2">
            {pendingAct === "make"
              ? `Add ${requestedPayment.name} at ${inr(requestedPayment.amount)} on day ${Math.min(requestedPayment.dayOfMonth, 28)} each month.`
              : `Stop suggesting ${requestedPayment.name} as a monthly payment.`}
          </p>
        </Dialog>
      )}
    </div>
  );
}

/** A titled group of Dashboard tiles (v8 §1.1). Wide screens: its parts join the parent grid. */
function TileGroup({
  title,
  sub,
  headingId,
  children,
}: {
  title: string;
  sub: string;
  headingId?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-3 *:flex-none! min-[720px]:contents">
      <div className="flex items-baseline justify-between gap-3 px-1">
        <h2
          id={headingId}
          tabIndex={headingId ? -1 : undefined}
          className="m-0 font-serif text-2xl leading-none font-normal"
        >
          {title}
        </h2>
        <span className="text-[13px] text-muted">{sub}</span>
      </div>
      {children}
    </div>
  );
}
