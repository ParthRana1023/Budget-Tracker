"use client";

// Ledger (design handoff): every entry ever logged, in pay-day cycles (handoff v5 §4b: newest first,
// this cycle open and the others closed, each cycle's choice kept in sf-cyc-open), each cycle's
// entries grouped by day; the whole card collapsible, state remembered. Entries before last cycle
// are read-only (guard_locked_entries); changes to last cycle after its payday are tagged (§3).
// Payment-method filter (design handoff v3, Payment): multi-select chips with counts across all
// entries, kept in the URL (?method=cash,none) so it survives a refresh and can be shared.
// Money others owe you (handoff update): a shared everyday expense lists each person's share under
// it. Payment groups also appear on the day money moved.

import { monthName } from "./popups/ReviewDialog";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ArrowLeftRight,
  Banknote,
  Check,
  ChevronDown,
  History,
  Lock,
  CircleEllipsis,
  CreditCard,
  GripVertical,
  HandCoins,
  ListFilter,
  Search,
  Smartphone,
  Split,
  X,
} from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { formatExact, formatTrimmed, inr } from "@/lib/money.mjs";
import { ledgerMatch } from "@/lib/ledgerSearch.mjs";
import { groupLedgerPayments } from "@/lib/ledgerPayments.mjs";
import Dialog from "../ui/Dialog";
import { backByTx, deleteArgs, EVERYDAY, iOwe, owedBy, tiedExtras } from "@/lib/trips.mjs";
import { useExtraChoice } from "./ExtraChoice";
import type { ReimburseOpen } from "./TripReimburse";
import { inOrder, moveTo as moveId, sortDay } from "@/lib/dayOrder.mjs";
import { dayLabel, shortDate } from "@/lib/cycle.mjs";
import ExpenseShareDetails from "./ExpenseShareDetails";
import { isLocked, ledgerCycles } from "@/lib/ledgerCycles.mjs";
import type { PayDayEntry } from "@/lib/periods.mjs";
import {
  DEFAULT_PAYMENT_METHOD,
  INCOME_FILTERS,
  isTripExpense,
  matchesLedgerFilter,
  methodLabel,
  methodShort,
  parseMethodFilter,
  PAYMENT_METHODS,
  REIMBURSEMENT_FILTER,
  TRIP_FILTERS,
} from "@/lib/paymentMethods.mjs";
import Reveal from "../ui/Reveal";
import { useNewRows } from "@/lib/motion";
import { rateText } from "./popups/currency";
import { useDragScroll } from "../ui/useDragScroll";
import {
  CARD_H2,
  LINK_BUTTON,
  PILL_LIME,
  PILL_LINE,
  type Category,
  type CreditCard as Card,
  type Trip,
  type Tx,
} from "./types";
import { setPref } from "@/lib/consent.mjs";

// Entries show their decimals when they have any ("₹249.50"); cycle summaries stay rounded.
const exact = (minor: number) => formatTrimmed(minor);
const EVERYDAY_TRIP = EVERYDAY as unknown as Trip;

const OPEN_KEY = "sf-ledger-open";
const EASE = "cubic-bezier(.2,.8,.2,1)";
const LIFT = "0 10px 28px -12px rgba(0,0,0,.45), 0 0 0 1px var(--line-2)";
const reduced = () => document.documentElement.dataset.motion === "reduce";
/** A row pressed for a drag: the day's movable rows as they stood, and where it would drop. */
type Grab = {
  key: string;
  date: string;
  id: string;
  n: HTMLElement;
  rows: { id: string; n: HTMLElement; top: number; h: number }[];
  from: number;
  to: number;
  x0: number;
  y0: number;
  touch: boolean;
};
/** What the next render does to a day's rows: clear drag transforms, slide (FLIP), flash, refocus. */
type After = { box: HTMLElement; reset?: HTMLElement[]; snap?: Map<string, number>; flash?: string; focus?: string };
const CYC_KEY = "sf-cyc-open";
const METHOD_ICON = {
  upi: Smartphone,
  debit_card: CreditCard,
  credit_card: CreditCard,
  cash: Banknote,
  other: CircleEllipsis,
};
/** Bulk toolbar selects, on the --ink bar. */
const TOOL_SELECT =
  "h-10 min-w-0 flex-[1_1_140px] cursor-pointer rounded-full border border-line-2 bg-tile px-3.5 text-[13px] font-semibold text-ink outline-none disabled:cursor-default disabled:opacity-50";
const FILTER_NAMES = new Map<string, string>([...INCOME_FILTERS, REIMBURSEMENT_FILTER, ...TRIP_FILTERS]);
const [showTrips, hideTrips] = TRIP_FILTERS.map(([key]) => key);
const isTripFilter = (key: string) => key === showTrips || key === hideTrips;
const nameOf = (k: string) => FILTER_NAMES.get(k) ?? methodLabel(k);
/** The empty filter's line (handoff v6 §3): methods only, one income kind, or a mix. */
const emptyText = (f: string[]) => {
  const names = f.map(nameOf).join(" or ");
  if (f.some(isTripFilter)) return "No entries match these filters.";
  if (f.includes(REIMBURSEMENT_FILTER[0]))
    return f.length === 1 ? "No reimbursements yet." : `No entries match ${names}.`;
  if (f.every((k) => !k.startsWith("in:"))) return `Nothing paid with ${names} yet.`;
  if (f.length === 1) return f[0] === "in:salary" ? "No salary entries yet." : "No other income yet.";
  return `No entries match ${names}.`;
};

export default function Ledger({
  entries: all,
  trips,
  byId,
  cards = [],
  today,
  onEdit,
  onExport,
  onIncome,
  onExpense,
  alwaysOpen = false,
  act,
  schedule,
  lockedThrough = null,
  changeTags,
  onReimburse,
}: {
  /** Record reimbursement for everyday expenses (header pill, a person's Record). */
  onReimburse?: (s: ReimburseOpen) => void;
  /** Entries changed in last cycle after its payday (rollover.mjs lastCycleChanges). */
  changeTags?: Map<string, "Added" | "Edited">;
  /** Pay-day schedule, to split the history into cycles. */
  schedule: PayDayEntry[];
  /** Entries counting on or before this day can't be changed (locked_through). */
  lockedThrough?: string | null;
  /** One-tap write with a toast and optional Undo (DashboardClient's act): the bulk changes. */
  act?: (
    write: () => PromiseLike<{ error: unknown; data?: unknown }>,
    message: string,
    failMessage: string,
    undo?: (data: unknown) => PromiseLike<{ error: unknown }>,
  ) => Promise<unknown>;
  /** Every entry ever logged (in today's base). */
  entries: Tx[];
  trips: { id: string; name: string }[];
  byId: Map<string, Category>;
  /** Credit cards (archived too): names on card payments and, with two or more, on card spend. */
  cards?: Card[];
  today: string;
  onEdit: (t: Tx) => void;
  onExport: () => void;
  onIncome: () => void;
  onExpense: () => void;
  /** The phone Ledger page: always expanded, no collapse button. */
  alwaysOpen?: boolean;
}) {
  const bb = useMemo(() => backByTx(EVERYDAY, all), [all]);
  const entries = useMemo(() => groupLedgerPayments(all), [all]);
  const [paymentDetails, setPaymentDetails] = useState<Tx[] | null>(null);
  const owed = useMemo(() => owedBy(EVERYDAY, all), [all]);
  const oweLeft = useMemo(() => iOwe(EVERYDAY, all).reduce((s, p) => s + p.left, 0), [all]);
  const owedLeft = owed.reduce((s, p) => s + p.left, 0);
  const [savedOpen, setOpen] = useState(true);
  const open = alwaysOpen || savedOpen;
  useEffect(() => {
    try {
      setOpen(localStorage.getItem(OPEN_KEY) !== "0");
    } catch {}
  }, []);
  const toggle = () => {
    setOpen(!savedOpen);
    try {
      setPref(OPEN_KEY, savedOpen ? "0" : "1");
    } catch {}
  };

  // Payment and income filters combine with OR, then the trip filter narrows that result.
  const [filter, setFilter] = useState<string[]>([]);
  useEffect(() => setFilter(parseMethodFilter(new URLSearchParams(window.location.search).get("method"))), []);
  const pick = (next: string[]) => {
    setFilter(next);
    const url = new URL(window.location.href);
    if (next.length) url.searchParams.set("method", next.join(","));
    else url.searchParams.delete("method");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  };
  const dragScroll = useDragScroll<HTMLDivElement>();
  const expenses = entries.filter((t) => t.type === "expense");
  const tripExpenseCount = expenses.filter(isTripExpense).length;
  const tripNames = new Map(trips.map((trip) => [trip.id, trip.name]));
  const incomes = entries.filter((t) => t.type === "income");
  const cardName = new Map(cards.map((c) => [c.id, c.name]));
  const namedCards = cards.filter((c) => !c.archived_at).length > 1;
  const filtering = filter.length > 0;
  const tripFilter = filter.find(isTripFilter);
  const entryFilters = filter.filter((key) => !isTripFilter(key));
  // Search (handoff v4 §5) combines with the method filter.
  const [q, setQ] = useState("");
  const query = q.trim();
  const catName = (id: string | null | undefined) => (id ? byId.get(id)?.name : undefined);
  const shown = entries.filter(
    (t) =>
      (!tripFilter || isTripExpense(t) === (tripFilter === showTrips)) &&
      (!entryFilters.length || entryFilters.some((key) => matchesLedgerFilter(t, key))) &&
      (ledgerMatch(t, query, (id) => catName(id) ?? (id === t.category_id ? t.category?.name : undefined)) ||
        t.paymentRows?.some((part) => ledgerMatch(part, query, catName))),
  );
  const spent = shown
    .filter((t) => t.type === "expense")
    .reduce((s, t) => s + Number(t.paid_by ? t.my_share : t.amount), 0);
  const earned = shown.filter((t) => t.type === "income").reduce((s, t) => s + Number(t.amount), 0);
  const n = shown.length;
  // A newly logged entry rises into its day (v9 §2).
  useNewRows(
    "data-txr",
    useMemo(() => entries.map((t) => t.id), [entries]),
  );
  const cycles = useMemo(
    () => ledgerCycles({ transactions: entries, schedule, today, lockedThrough }),
    [entries, schedule, today, lockedThrough],
  );
  const thisCycle = cycles.find((c) => c.when === "current");
  const thisCount = thisCycle?.count ?? 0;
  // This cycle starts open, the others closed; each cycle's choice is remembered. Searching or
  // filtering opens every cycle with a match, and the headers can't be closed meanwhile.
  const searching = !!query || filtering;
  const [cycOpen, setCycOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    try {
      setCycOpen(JSON.parse(localStorage.getItem(CYC_KEY) ?? "{}"));
    } catch {}
  }, []);
  const cycleOpen = (c: (typeof cycles)[number]) => searching || (cycOpen[c.key] ?? c.when === "current");
  const flip = (c: (typeof cycles)[number]) => {
    if (searching) return;
    const next = { ...cycOpen, [c.key]: !cycleOpen(c) };
    setCycOpen(next);
    try {
      setPref(CYC_KEY, JSON.stringify(next));
    } catch {}
  };
  // Headers stick just under the page header, at its measured height.
  const [stickTop, setStickTop] = useState(68);
  useEffect(() => {
    const h = document.querySelector("header");
    const set = () => setStickTop(h ? Math.round(h.getBoundingClientRect().height) : 0);
    // Once per frame, and only when the width changed (handoff v9 §2, Performance).
    let raf = 0,
      w = window.innerWidth;
    const onResize = () => {
      if (raf || window.innerWidth === w) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        w = window.innerWidth;
        set();
      });
    };
    set();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      cancelAnimationFrame(raf);
    };
  }, []);
  // A tapped read-only row shows why it can't be changed.
  const [roOpen, setRoOpen] = useState<string | null>(null);
  const shownIds = new Set(shown.map((t) => t.id));
  const locked = (t: Tx) => isLocked(t, lockedThrough);
  const onSearchKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && q) {
      e.preventDefault();
      e.stopPropagation();
      setQ("");
    }
  };

  // Select mode (handoff v4 §6): rows become checkboxes; the toolbar acts on the selected rows.
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const { choose, prompt } = useExtraChoice();
  const sel = picked.filter((id) => entries.some((t) => t.id === id));
  const selExpenses = entries.filter((t) => sel.includes(t.id) && t.type === "expense");
  const selectable = shown.filter((t) => !locked(t) && !t.paymentRows && !t.group_entry_id);
  const allOn = selectable.length > 0 && selectable.every((t) => sel.includes(t.id));
  const entriesWord = (k: number) => `${k} ${k === 1 ? "entry" : "entries"}`;
  const stopSelecting = () => {
    setSelecting(false);
    setPicked([]);
    setAsking(false);
  };
  const bulk = (
    rpc: string,
    args: object,
    message: string,
    undoRpc: "restore_fields" | "restore_rows",
    choice: Parameters<typeof deleteArgs>[2] = {},
  ) => {
    const db = createClient();
    stopSelecting();
    void act?.(
      // Deleting takes the payments back that went with what's deleted (deleteArgs).
      () => db.rpc(rpc, rpc === "bulk_delete" ? deleteArgs(sel, all, choice) : { p_ids: sel, ...args }),
      message,
      "Couldn’t save. Check your connection and try again. Nothing was changed.",
      (data) => db.rpc(undoRpc, { p_rows: data }),
    );
  };
  const moveTo = (id: string) => {
    const c = byId.get(id);
    if (!c) return;
    bulk(
      "bulk_set_category",
      { p_category_id: id },
      `Moved ${entriesWord(selExpenses.length)} to ${c.name}`,
      "restore_fields",
    );
  };
  const payWith = (v: string) => {
    const [method, card] = v.split(":");
    const name = card ? (cardName.get(card) ?? methodLabel(method)) : methodLabel(method);
    bulk(
      "bulk_set_method",
      { p_method: method, p_card_id: card ?? null },
      `${entriesWord(selExpenses.length)} set to ${name}`,
      "restore_fields",
    );
  };
  const remove = async () => {
    if (sel.length >= 5 && !asking) return setAsking(true);
    // Extras recorded from what's deleted: you choose what happens to them (Cancel deletes nothing).
    const choice = await choose(tiedExtras(sel, all));
    if (!choice) return;
    bulk("bulk_delete", {}, `Deleted ${entriesWord(sel.length)}`, "restore_rows", choice);
  };
  const liveCards = cards.filter((c) => !c.archived_at);

  // Reorder within a day (handoff v6 §3): a drag (mouse after 5px, touch after a 320ms hold, the grip
  // at once) or the grip's arrow keys. The other rows slide aside while dragging; the order is saved
  // with reorder_day and shown from `pending` until the refreshed entries carry it.
  const [pending, setPending] = useState<Record<string, string[]>>({});
  const [pendFor, setPendFor] = useState(entries);
  if (pendFor !== entries) {
    setPendFor(entries);
    setPending({});
  }
  const [dragId, setDragId] = useState<string | null>(null);
  const grab = useRef<Grab | null>(null);
  const live = useRef(false);
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const off = useRef<(() => void) | null>(null);
  const eat = useRef(false);
  const after = useRef<After | null>(null);
  const canMove = !!act && !selecting && !searching;
  const movable = (t: Tx) => !locked(t) && t.source !== "rollover";
  useEffect(
    () => () => {
      off.current?.();
      clearTimeout(hold.current);
    },
    [],
  );
  useLayoutEffect(() => {
    const a = after.current;
    if (!a) return;
    after.current = null;
    for (const n of a.reset ?? []) {
      n.style.transition = "";
      n.style.transform = "";
    }
    const rm = reduced();
    const rows = [...a.box.querySelectorAll<HTMLElement>("[data-mv]")];
    if (a.snap && !rm)
      for (const n of rows) {
        const was = a.snap.get(n.dataset.txr ?? "");
        const d = was === undefined ? 0 : was - n.getBoundingClientRect().top;
        if (Math.abs(d) >= 1)
          n.animate([{ transform: `translateY(${d}px)` }, { transform: "none" }], { duration: 220, easing: EASE });
      }
    const lit = a.flash ? rows.find((n) => n.dataset.txr === a.flash) : undefined;
    if (lit && !rm) {
      const c = getComputedStyle(lit).getPropertyValue("--lime-soft").trim();
      lit.animate([{ backgroundColor: c }, { backgroundColor: c, offset: 0.35 }, { backgroundColor: "transparent" }], {
        duration: 900,
        easing: "ease-out",
      });
    }
    if (a.focus) a.box.querySelector<HTMLElement>(`[data-grip="${a.focus}"]`)?.focus();
  });
  /** Saves a day's order; false when offline (act says so and nothing moves). */
  const saveOrder = (key: string, date: string, order: string[], before: string[]) => {
    if (!act) return false;
    const groups = new Map(entries.filter((t) => t.date === date && t.paymentRows).map((t) => [t.id, t.paymentRows]));
    const expand = (ids: string[]) => ids.flatMap((id) => groups.get(id)?.map((part) => part.id) ?? [id]);
    const online = navigator.onLine;
    if (online) setPending((p) => ({ ...p, [key]: order }));
    void act(
      async () => {
        const r = await createClient().rpc("reorder_day", { p_date: date, p_ids: expand(order) });
        if (r.error)
          setPending((p) => {
            const rest = { ...p };
            delete rest[key];
            return rest;
          });
        return r;
      },
      `Order saved for ${dayLabel(date, today)}`,
      "Couldn’t save the new order. Try again.",
      () => createClient().rpc("reorder_day", { p_date: date, p_ids: expand(before) }),
    );
    return online;
  };
  const lift = () => {
    const g = grab.current;
    if (!g) return;
    live.current = true;
    clearTimeout(hold.current);
    const rm = reduced();
    for (const r of g.rows) r.n.style.transition = rm || r.id === g.id ? "" : `transform .22s ${EASE}`;
    if (!rm) {
      g.n.style.transition = `transform .18s ${EASE}`;
      g.n.style.transform = "scale(1.02)";
      setTimeout(() => {
        if (grab.current === g) g.n.style.transition = "none";
      }, 180);
    }
    setDragId(g.id);
  };
  const letGo = () => {
    clearTimeout(hold.current);
    off.current?.();
    off.current = null;
    grab.current = null;
  };
  const dragMove = (e: PointerEvent) => {
    const g = grab.current;
    if (!g) return;
    if (!live.current) {
      const dist = Math.hypot(e.clientX - g.x0, e.clientY - g.y0);
      if (g.touch) {
        if (dist > 8) letGo();
        return;
      }
      if (dist < 5) return;
      lift();
    }
    const me = g.rows[g.from];
    const first = g.rows[0];
    const last = g.rows[g.rows.length - 1];
    const dy = Math.max(first.top - me.top - 6, Math.min(last.top + last.h - me.top - me.h + 6, e.clientY - g.y0));
    g.n.style.transform = `translateY(${dy}px)${reduced() ? "" : " scale(1.02)"}`;
    const mid = me.top + dy + me.h / 2;
    const to = g.rows.filter((r, i) => i !== g.from && r.top + r.h / 2 < mid).length;
    if (to === g.to) return;
    g.to = to;
    g.rows.forEach((r, i) => {
      if (i === g.from) return;
      const shift = g.from < to && i > g.from && i <= to ? -me.h : g.from > to && i >= to && i < g.from ? me.h : 0;
      r.n.style.transform = shift ? `translateY(${shift}px)` : "";
    });
  };
  const dragEnd = () => {
    const g = grab.current;
    const wasLive = live.current;
    live.current = false;
    letGo();
    if (!g || !wasLive) return;
    // The click that ends a drag isn't a tap on the row.
    eat.current = true;
    setTimeout(() => (eat.current = false), 60);
    const ids = g.rows.map((r) => r.id);
    const order = moveId(ids, g.id, g.to);
    const me = g.rows[g.from];
    const dest = g.rows[g.to];
    const slot = g.to > g.from ? dest.top + dest.h - me.h - me.top : dest.top - me.top;
    const box = g.n.parentElement;
    const finish = () => {
      const saved = order !== ids && saveOrder(g.key, g.date, order, ids);
      if (box) after.current = { box, reset: g.rows.map((r) => r.n), flash: saved ? g.id : undefined };
      setDragId(null);
    };
    if (reduced()) return finish();
    g.n.style.transition = `transform .26s ${EASE}`;
    g.n.style.transform = `translateY(${slot}px)`;
    setTimeout(finish, 260);
  };
  const pressRow = (e: ReactPointerEvent<HTMLElement>, key: string, date: string, id: string) => {
    if (e.button !== 0 || grab.current) return;
    const n = e.currentTarget;
    const box = n.parentElement;
    if (!box) return;
    const rows = [...box.querySelectorAll<HTMLElement>("[data-mv]")].map((x) => ({
      id: x.dataset.txr ?? "",
      n: x,
      top: x.offsetTop,
      h: x.offsetHeight,
    }));
    const from = rows.findIndex((r) => r.id === id);
    if (from < 0) return;
    const g: Grab = {
      key,
      date,
      id,
      n,
      rows,
      from,
      to: from,
      x0: e.clientX,
      y0: e.clientY,
      touch: e.pointerType === "touch",
    };
    grab.current = g;
    live.current = false;
    // While a drag is live, a touch moves the row, not the page.
    const noScroll = (ev: TouchEvent) => {
      if (live.current) ev.preventDefault();
    };
    window.addEventListener("pointermove", dragMove);
    window.addEventListener("pointerup", dragEnd);
    window.addEventListener("pointercancel", dragEnd);
    window.addEventListener("touchmove", noScroll, { passive: false });
    off.current = () => {
      window.removeEventListener("pointermove", dragMove);
      window.removeEventListener("pointerup", dragEnd);
      window.removeEventListener("pointercancel", dragEnd);
      window.removeEventListener("touchmove", noScroll);
    };
    if ((e.target as HTMLElement).closest("[data-grip]")) {
      e.preventDefault();
      lift();
    } else if (g.touch)
      hold.current = setTimeout(() => {
        if (grab.current !== g) return;
        navigator.vibrate?.(12);
        lift();
      }, 320);
  };
  const gripKey = (e: KeyboardEvent<HTMLElement>, key: string, date: string, id: string, ids: string[]) => {
    const dir = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    const order = moveId(ids, id, ids.indexOf(id) + dir);
    const box = e.currentTarget.closest<HTMLElement>("[data-day]");
    if (order === ids || !box) return;
    const snap = new Map(
      [...box.querySelectorAll<HTMLElement>("[data-mv]")].map((n) => [
        n.dataset.txr ?? "",
        n.getBoundingClientRect().top,
      ]),
    );
    if (saveOrder(key, date, order, ids)) after.current = { box, snap, flash: id, focus: id };
  };

  const row = (t: Tx & { paymentRows?: Tx[] }) => {
    const cat = t.category_id ? byId.get(t.category_id) : undefined;
    if (t.type === "expense") {
      const others = Object.values(t.shares ?? {}).reduce((s, v) => s + Number(v), 0);
      return {
        cat: t.category?.name ?? cat?.name ?? "Uncategorised",
        amt: `− ${exact(t.paid_by ? Number(t.my_share) : t.amount)}`,
        yours: t.paid_by
          ? `Paid by ${t.paid_by} · Bill ${exact(t.amount)}`
          : others > 0
            ? `Yours ${exact(t.amount - others)}`
            : "",
        color: "var(--ink)",
      };
    }
    if (t.type === "income")
      return {
        cat: [
          "Income",
          t.payment_method === "cash" && "Cash",
          t.counts_from && `counts from ${shortDate(t.counts_from)}`,
        ]
          .filter(Boolean)
          .join(" · "),
        amt: `+ ${exact(t.amount)}`,
        color: "var(--lime-text)",
      };
    if (t.type === "savings_transfer")
      return { cat: "Savings", amt: `→ ${exact(t.amount)}`, color: "var(--lime-text)" };
    if (t.type === "card_payment") {
      const card = cardName.get(t.card_id ?? "");
      return {
        title: "Card bill paid",
        cat: [card, "Transfer", t.note].filter(Boolean).join(" · "),
        amt: `⇄ ${exact(t.amount)}`,
        color: "var(--ink-2)",
      };
    }
    // Cash in hand (handoff v6 §4, §5): bank → cash, and a count that found more than expected.
    if (t.type === "cash_withdrawal")
      return { cat: "Bank → Cash · Transfer", amt: `⇄ ${exact(t.amount)}`, color: "var(--ink-2)" };
    if (t.type === "cash_correction")
      return { cat: "Cash count · not counted in safe to spend", amt: `+ ${exact(t.amount)}`, color: "var(--muted)" };
    if (t.paymentRows && t.payment_method === "offset")
      return { title: `Netted out with ${t.payee}`, cat: "No money moved", amt: "—", color: "var(--ink-2)" };
    const extra = t.paymentRows?.find((part) => part.extra)?.extra ?? t.extra;
    const onlyExtra = extra && (!t.paymentRows || t.paymentRows.every((part) => part.extra));
    // A friend paying you back: not income.
    if (t.type === "repayment")
      return {
        title: onlyExtra ? `${t.payee} paid you extra` : `${t.payee} paid you back`,
        cat: [
          REIMBURSEMENT_FILTER[1],
          t.trip_id && "Trip",
          extra === "owe" && "you owe it back",
          extra === "keep" && "kept",
          t.via && `via ${t.via}`,
          t.payment_method === "cash" && "Cash",
          t.payment_method === "offset" && "netted out, no money moved",
        ]
          .filter(Boolean)
          .join(" · "),
        amt: `+ ${exact(t.amount)}`,
        color: t.payment_method === "offset" ? "var(--ink-2)" : "var(--lime-text)",
      };
    // You paying back someone who paid for you on a trip (handoff v7 §8): not spending.
    if (t.type === "settlement")
      return {
        title: onlyExtra ? `You paid ${t.payee} extra` : `You paid ${t.payee} back`,
        cat: [
          REIMBURSEMENT_FILTER[1],
          t.trip_id && "Trip",
          extra && "they owe it back",
          t.via && `via ${t.via}`,
          t.payment_method === "cash" && "Cash",
          t.payment_method === "offset" && "netted out, no money moved",
        ]
          .filter(Boolean)
          .join(" · "),
        amt: `− ${exact(t.amount)}`,
        color: "var(--ink-2)",
      };
    // A closed investment's (handoff v6 §8) or a trip's leftover (§7) money moved on.
    if (t.type === "money_move")
      return {
        title: t.source === "trip_leftover" ? (t.note ?? "Trip leftover").split(" · ")[0] : "Investment closed",
        cat: `${t.dest === "savings" ? "To savings" : t.dest === "goal" ? (t.note?.split(" · ")[1] ?? "To a goal").replace(/^to/, "To") : "To safe to spend"} · Transfer`,
        amt: `⇄ ${exact(t.amount)}`,
        color: "var(--ink-2)",
      };
    // Last cycle's leftover (handoff v4.1 C), dated its last day, counted from this cycle's first.
    if (t.type === "carry_over")
      return {
        title: `Carried from ${monthName(t.date)}`,
        cat: "Leftover · Transfer",
        amt: `⇄ ${exact(t.amount)}`,
        color: "var(--ink-2)",
      };
    return { cat: "Reserved", amt: `→ ${exact(t.amount)}`, color: "var(--muted)" };
  };

  // Under a shared everyday expense: each person's share, what's back, Undo and Record (handoff update).
  const owedList = (t: Tx) => {
    const names = Object.keys(t.shares ?? {});
    if (!names.length || selecting) return null;
    const outstanding = names.reduce(
      (total, name) => total + Math.max(0, Number(t.shares![name]) - (bb.back[t.id]?.[name] ?? 0)),
      0,
    );
    return (
      <ExpenseShareDetails
        title="Owed by"
        total={outstanding ? `${formatTrimmed(outstanding)} to get back` : "All settled"}
      >
        <div role="list" aria-label={`Who owes you for ${t.note || "this expense"}`}>
          {names.map((p) => {
            const sh = Number(t.shares![p]);
            const back = bb.back[t.id]?.[p] ?? 0;
            const done = back >= sh;
            const last = bb.last[`${t.id}|${p}`] as Tx | undefined;
            // Undo takes only the part of that payment that went to this expense.
            const part = last ? (bb.uses[last.id]?.[t.id] ?? 0) : 0;
            const how =
              last &&
              ({ upi: "UPI", cash: "cash", other: "other" } as Record<string, string>)[last.payment_method ?? "upi"];
            return (
              <div
                key={p}
                role="listitem"
                data-testid="owed-sub"
                className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2"
              >
                <span
                  aria-hidden
                  className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-tile-2 text-xs font-bold text-ink-2"
                >
                  {p.slice(0, 1).toUpperCase()}
                </span>
                <span className="flex min-w-0 flex-[1_1_160px] flex-col">
                  <span className="text-sm font-semibold">{p}</span>
                  <span className="tabular text-xs text-pretty text-muted">
                    Share {inr(sh)}
                    {last && back > 0 ? ` · last paid ${shortDate(last.date)}${how ? ` by ${how}` : ""}` : ""}
                  </span>
                </span>
                <span
                  className="tabular flex items-center gap-1 text-[13px] font-semibold"
                  style={{ color: done ? "var(--lime-text)" : back > 0 ? "var(--ink)" : "var(--ink-2)" }}
                >
                  {done && <Check size={14} aria-hidden />}
                  {done ? `${inr(sh)} back` : back > 0 ? `${inr(back)} of ${inr(sh)} back` : `Owes ${inr(sh)}`}
                </span>
                {last && !locked(last) && act && (
                  <button
                    type="button"
                    aria-label={`Undo ${p}’s last payment`}
                    onClick={() => {
                      const db = createClient();
                      void act(
                        () =>
                          db.rpc(
                            "bulk_delete",
                            part < Number(last.amount)
                              ? { p_ids: [], p_shrink: [{ id: last.id, amount: Number(last.amount) - part }] }
                              : { p_ids: [last.id] },
                          ),
                        `Removed ${p}’s ${inr(part)} payment`,
                        "Couldn’t remove it. Check your connection and try again.",
                        (snap) => db.rpc("restore_rows", { p_rows: snap }),
                      );
                    }}
                    className="h-9 cursor-pointer rounded-full border-0 bg-transparent px-2.5 text-[13px] font-semibold text-ink-2 underline underline-offset-2 hover:text-ink"
                  >
                    Undo
                  </button>
                )}
                {!done && onReimburse && (
                  <button
                    type="button"
                    aria-label={`Record ${p}’s payment`}
                    onClick={() => onReimburse({ trip: EVERYDAY_TRIP, dir: "in", person: p, tx: t })}
                    className="h-9 cursor-pointer rounded-full border border-line-2 bg-transparent px-3.5 text-[13px] font-semibold text-ink hover:bg-tile-2"
                  >
                    Record
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </ExpenseShareDetails>
    );
  };

  // The standalone page already has a page entrance. Its content must stay visible
  // even if the shell's previously hidden Ledger never receives an intersection event.
  const Frame = alwaysOpen ? "section" : Reveal;
  return (
    <Frame className="flex flex-col rounded-[18px] border border-line bg-tile p-6" style={{ transitionDelay: ".04s" }}>
      {prompt}
      <div
        className="flex flex-wrap items-center justify-between gap-3 border-b"
        style={{ paddingBottom: open ? 10 : 0, borderColor: open ? "var(--line-2)" : "transparent" }}
      >
        <h2 className={CARD_H2}>
          {alwaysOpen ? (
            "Ledger"
          ) : (
            <button
              type="button"
              onClick={toggle}
              aria-expanded={open}
              aria-controls="ledger-body"
              className="flex cursor-pointer items-center gap-2.5 border-0 bg-transparent p-0 [font:inherit] text-inherit hover:text-lime-text"
            >
              Ledger
              <span className="flex h-[30px] w-[30px] items-center justify-center rounded-full border border-line-2 text-ink-2">
                <ChevronDown
                  size={14}
                  className="transition-transform duration-200"
                  style={{ transform: `rotate(${open ? 180 : 0}deg)` }}
                />
              </span>
            </button>
          )}
        </h2>
        <span className="flex flex-wrap items-center gap-x-1 text-[13px] text-muted">
          {open
            ? `${thisCount} ${thisCount === 1 ? "entry" : "entries"} this cycle`
            : `${thisCount} ${thisCount === 1 ? "entry" : "entries"} · ${inr(thisCycle?.spent ?? 0)} spent this cycle`}{" "}
          ·{" "}
          <button type="button" onClick={onExport} className={LINK_BUTTON}>
            Export CSV
          </button>
          {owed.length > 0 && onReimburse && (
            <button
              type="button"
              onClick={() => onReimburse({ trip: EVERYDAY_TRIP, dir: "in" })}
              className={`${PILL_LINE} ml-2 flex h-9 items-center gap-2 px-3.5 text-[13px] font-bold whitespace-nowrap text-ink`}
            >
              <HandCoins size={15} aria-hidden />
              Record reimbursement
              <span className="tabular font-semibold text-muted">
                {owedLeft > 0 ? `${inr(owedLeft)} owed` : "all back"}
              </span>
            </button>
          )}
          {oweLeft > 0 && onReimburse && (
            <button
              type="button"
              onClick={() => onReimburse({ trip: EVERYDAY_TRIP, dir: "out" })}
              className={`${PILL_LINE} ml-2 flex h-9 items-center gap-2 px-3.5 text-[13px] font-bold whitespace-nowrap text-ink`}
            >
              Pay back
              <span className="tabular font-semibold text-muted">{inr(oweLeft)} you owe</span>
            </button>
          )}
        </span>
      </div>
      {open && (
        <div id="ledger-body" className="flex flex-col">
          {entries.length > 0 && (
            <div className="flex items-center gap-2 pt-3">
              <span className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full border border-line-2 bg-tile-2 px-3.5 focus-within:border-lime">
                <Search size={16} aria-hidden className="flex-none text-muted" />
                <input
                  id="lg-q"
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={onSearchKey}
                  placeholder="Search notes, payees, categories, amounts"
                  aria-label="Search the ledger"
                  className="min-w-0 flex-1 border-0 bg-transparent text-[15px] text-ink outline-none focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
                />
                {q && (
                  <button
                    type="button"
                    onClick={() => {
                      setQ("");
                      document.getElementById("lg-q")?.focus();
                    }}
                    aria-label="Clear search"
                    className="flex h-7 w-7 flex-none cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-ink-2 hover:bg-tile"
                  >
                    <X size={14} aria-hidden />
                  </button>
                )}
              </span>
              {act && (
                <button
                  type="button"
                  onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
                  aria-pressed={selecting}
                  className="h-10 flex-none cursor-pointer rounded-full border px-4 text-[13px] font-semibold"
                  style={{
                    borderColor: selecting ? "var(--ink)" : "var(--line-2)",
                    background: selecting ? "var(--ink)" : "transparent",
                    color: selecting ? "var(--bg)" : "var(--ink)",
                  }}
                >
                  {selecting ? "Done" : "Select"}
                </button>
              )}
            </div>
          )}
          {(expenses.length > 0 ||
            incomes.length > 0 ||
            entries.some((t) => matchesLedgerFilter(t, REIMBURSEMENT_FILTER[0]))) && (
            <div
              role="group"
              aria-label="Filter Ledger entries"
              {...dragScroll}
              className="-mx-0.5 flex items-center gap-1.5 overflow-x-auto px-0.5 pt-3 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              <ListFilter size={16} aria-hidden className="flex-none text-muted" />
              {[
                ["", "All"] as const,
                ...(tripExpenseCount || tripFilter ? TRIP_FILTERS : []),
                ...PAYMENT_METHODS,
                ...INCOME_FILTERS,
                REIMBURSEMENT_FILTER,
              ].map(([k, label]) => {
                const on = k ? filter.includes(k) : !filtering;
                const count =
                  k === showTrips ? tripExpenseCount : k && entries.filter((t) => matchesLedgerFilter(t, k)).length;
                return (
                  <button
                    key={k || "all"}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      if (!k) return pick([]);
                      if (on) return pick(filter.filter((key) => key !== k));
                      const current = isTripFilter(k) ? entryFilters : filter;
                      pick(parseMethodFilter([...current, k].join(",")));
                    }}
                    className="flex h-[34px] flex-none cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold whitespace-nowrap transition-[background-color,border-color,color,transform] duration-[250ms] active:scale-95 max-[720px]:h-10"
                    style={{
                      borderColor: on ? "var(--lime)" : "var(--line)",
                      background: on ? "var(--lime-soft)" : "transparent",
                      color: on ? "var(--ink)" : "var(--ink-2)",
                    }}
                  >
                    <span
                      aria-hidden
                      className="flex overflow-hidden transition-[width,opacity] duration-200"
                      // Hidden, it also takes back the 6px gap, so the label stays centred.
                      style={{ width: on && k ? 12 : 0, marginRight: on && k ? 0 : -6, opacity: on && k ? 1 : 0 }}
                    >
                      <Check size={12} className="flex-none" />
                    </span>
                    {label}
                    {k && k !== hideTrips && (
                      <span className="tabular font-medium" style={{ color: on ? "var(--ink-2)" : "var(--muted)" }}>
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          {/* Re-keyed on each filter change, so the rows fade in afresh. */}
          <div
            key={filter.join(",")}
            className="flex flex-col"
            style={{ animation: "sf-rise .3s var(--ease-out-soft) both" }}
          >
            <div role="status" aria-live="polite" className="tabular text-[13px] text-muted empty:hidden">
              {query && n > 0 ? `${entriesWord(n)} match “${query}”${spent ? ` · ${inr(spent)} spent` : ""}` : ""}
            </div>
            {filtering && !query && n > 0 && (
              <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-1.5 text-[13px] text-muted">
                <span className="tabular">
                  {entriesWord(n)} · {filter.map(nameOf).join(", ")}
                  {spent > 0 && ` · − ${exact(spent)}`}
                  {earned > 0 && ` · + ${exact(earned)}`}
                </span>
                <button type="button" onClick={() => pick([])} className={LINK_BUTTON}>
                  Show all
                </button>
              </div>
            )}
            {cycles.map((c) => {
              const cShown = c.entries.filter((t) => shownIds.has(t.id));
              if (!cShown.length) return null;
              const isOpen = cycleOpen(c);
              const days = [...new Set(cShown.map((t) => t.date))].sort().reverse();
              const tag = c.when === "current" ? "This cycle" : c.when === "last" ? "Last cycle" : null;
              const countL = searching
                ? `${cShown.length} ${cShown.length === 1 ? "match" : "matches"}`
                : `${c.count} ${c.count === 1 ? "entry" : "entries"}`;
              const meta = `${countL} · ${inr(c.spent)} spent${c.income ? ` · ${inr(c.income)} in` : ""}`;
              const headId = `cyc-${c.key}`;
              return (
                <section key={c.key} aria-labelledby={headId} className="flex flex-col">
                  <h3 className="sticky z-[3] m-0 bg-tile" style={{ top: stickTop }}>
                    <button
                      id={headId}
                      type="button"
                      onClick={() => flip(c)}
                      aria-expanded={isOpen}
                      aria-label={`${c.label}${c.when === "current" ? ", this cycle" : c.when === "last" ? ", last cycle" : ", read-only"}. ${countL}, ${inr(c.spent)} spent. ${isOpen ? "Collapse" : "Expand"}`}
                      className="-mx-2.5 flex min-h-14 w-[calc(100%+20px)] cursor-pointer items-center gap-x-3 gap-y-2.5 rounded-t-[10px] border-0 border-b border-line-2 bg-transparent px-2.5 py-2 text-left [font:inherit] text-ink transition-colors duration-150 hover:bg-tile-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lime active:bg-line"
                    >
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                          <span className="font-serif text-[22px] leading-[1.1] font-normal">{c.label}</span>
                          {tag && (
                            <span
                              className="rounded-full px-2 py-0.5 text-[11px] font-bold tracking-[.06em] uppercase"
                              style={
                                c.when === "current"
                                  ? { background: "var(--lime)", color: "var(--lime-ink)" }
                                  : { background: "var(--warn-soft)", color: "var(--warn)" }
                              }
                            >
                              {tag}
                            </span>
                          )}
                          {c.locked && <Lock size={14} aria-hidden className="flex-none text-muted" />}
                        </span>
                        <span className="tabular text-[13px] font-medium text-muted">{meta}</span>
                      </span>
                      <span
                        aria-hidden
                        className="flex h-9 w-9 flex-none items-center justify-center rounded-full border border-line"
                      >
                        <ChevronDown
                          size={16}
                          className="text-ink-2 transition-transform duration-200"
                          style={{ transform: `rotate(${isOpen ? 180 : 0}deg)` }}
                        />
                      </span>
                    </button>
                  </h3>
                  {isOpen && (c.locked || c.when === "last") && (
                    <div className="flex items-center gap-2 pt-2.5 pb-1 text-[13px] text-ink-2">
                      {c.locked ? (
                        <Lock size={13} aria-hidden className="flex-none" />
                      ) : (
                        <History size={13} aria-hidden className="flex-none" />
                      )}
                      {c.locked
                        ? "Entries before last cycle can’t be changed."
                        : "Changes here come off this cycle’s safe to spend."}
                    </div>
                  )}
                  {isOpen &&
                    days.map((date) => {
                      const key = `${c.key}:${date}`;
                      const all = sortDay(c.entries.filter((t) => t.date === date && shownIds.has(t.id)));
                      const fixed = all.filter((t) => !movable(t));
                      const moving = inOrder(
                        all.filter((t) => movable(t)),
                        pending[key],
                      );
                      const ids = moving.map((t) => t.id);
                      const dragOn = canMove && !c.locked && ids.length > 1;
                      return (
                        <div key={date} className="flex flex-wrap gap-x-4 border-b border-line py-1.5">
                          <span className="flex-[0_0_96px] pt-2.5 font-serif text-lg text-ink-2 italic">
                            {dayLabel(date, today)}
                          </span>
                          <div data-day className="flex min-w-0 flex-[1_1_260px] flex-col">
                            {[...fixed, ...moving].map((t) => {
                              const r = row(t);
                              const tripName = t.trip_id ? tripNames.get(t.trip_id) : undefined;
                              const tripTag = isTripExpense(t) ? (tripName ? `Trip · ${tripName}` : "Trip") : null;
                              const method =
                                t.payment_method ??
                                (t.type === "expense" && !t.paid_by ? DEFAULT_PAYMENT_METHOD : null);
                              const note = ("title" in r && r.title) || t.note || t.payee || r.cat;
                              const on = selecting && sel.includes(t.id);
                              const mv = movable(t);
                              const grip = dragOn && mv;
                              const me = dragId === t.id;
                              return (
                                <Fragment key={t.id}>
                                  <div
                                    data-txr={t.id}
                                    data-mv={mv ? "" : undefined}
                                    {...(grip && {
                                      onPointerDown: (e: ReactPointerEvent<HTMLElement>) =>
                                        pressRow(e, key, date, t.id),
                                      onClickCapture: (e: React.MouseEvent) => {
                                        if (eat.current) {
                                          e.preventDefault();
                                          e.stopPropagation();
                                        }
                                      },
                                      onContextMenu: (e: React.MouseEvent) => {
                                        if (grab.current) e.preventDefault();
                                      },
                                    })}
                                    className={`relative -mx-2.5 flex w-[calc(100%+20px)] items-center gap-0.5 rounded-[10px] ${grip ? "select-none [-webkit-touch-callout:none]" : ""}`}
                                    style={me ? { background: "var(--tile)", boxShadow: LIFT, zIndex: 2 } : undefined}
                                  >
                                    <button
                                      key={t.id}
                                      type="button"
                                      {...(t.paymentRows
                                        ? {
                                            "aria-label": `${note}, ${r.amt}`,
                                            onClick: () => setPaymentDetails(t.paymentRows ?? null),
                                          }
                                        : locked(t)
                                          ? {
                                              "aria-label": `${note}, ${r.amt}. Read-only, from a closed cycle. Show why`,
                                              "aria-expanded": roOpen === t.id,
                                              onClick: () => setRoOpen(roOpen === t.id ? null : t.id),
                                            }
                                          : selecting && !t.group_entry_id
                                            ? {
                                                role: "checkbox",
                                                "aria-checked": on,
                                                "aria-label": `${note}, ${r.amt}`,
                                                onClick: () =>
                                                  setPicked(on ? sel.filter((x) => x !== t.id) : [...sel, t.id]),
                                              }
                                            : t.type === "carry_over" || t.type === "money_move"
                                              ? { "aria-label": `${note}, ${r.amt}`, onClick: () => {} }
                                              : { "aria-label": `Edit ${note}, ${r.amt}`, onClick: () => onEdit(t) })}
                                      className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[10px] border-0 bg-transparent p-2.5 text-left text-[15px] transition-colors duration-150 hover:bg-tile-2"
                                      style={on ? { background: "var(--lime-soft)" } : undefined}
                                      aria-description={tripTag ?? undefined}
                                    >
                                      {selecting && !locked(t) && !t.paymentRows && !t.group_entry_id && (
                                        <span
                                          aria-hidden
                                          className="flex h-5 w-5 flex-none items-center justify-center rounded-md border-[1.5px]"
                                          style={{
                                            borderColor: on ? "var(--lime)" : "var(--line-2)",
                                            background: on ? "var(--lime)" : "transparent",
                                            color: "var(--lime-ink)",
                                          }}
                                        >
                                          {on && <Check size={13} />}
                                        </span>
                                      )}
                                      <span className="flex min-w-0 flex-[1_1_120px] items-center gap-2">
                                        {t.type === "card_payment" && (
                                          <ArrowLeftRight size={14} aria-hidden className="flex-none text-ink-2" />
                                        )}
                                        {note}
                                      </span>
                                      <span className="rounded-full bg-tile-2 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-ink-2">
                                        {r.cat}
                                      </span>
                                      {tripTag && (
                                        <span className="rounded-full border border-line-2 px-2 py-0.5 text-[11px] font-semibold text-ink-2">
                                          {tripTag}
                                        </span>
                                      )}
                                      {!!t.split?.length && (
                                        <span
                                          title={t.split
                                            .map(
                                              (p) => `${catName(p.category_id) ?? "Uncategorised"} ${exact(p.amount)}`,
                                            )
                                            .join(" · ")}
                                          className="inline-flex items-center gap-1 rounded-full border border-dashed border-line-2 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-ink-2"
                                        >
                                          <Split size={11} aria-hidden />
                                          Split · {t.split.length}
                                        </span>
                                      )}
                                      {changeTags?.get(t.id) && (
                                        <span
                                          title="Changed after last cycle’s payday split. The difference came off this cycle’s safe to spend."
                                          className="inline-flex items-center gap-1 rounded-full border border-line-2 px-2 py-px text-[11px] font-semibold whitespace-nowrap text-ink-2"
                                        >
                                          <History size={11} aria-hidden className="flex-none" />
                                          {changeTags.get(t.id) === "Added"
                                            ? "Added after payday"
                                            : "Edited after payday"}
                                        </span>
                                      )}
                                      {locked(t) && (
                                        <span
                                          title="From a closed cycle. Read-only."
                                          className="inline-flex items-center gap-1 rounded-full bg-tile-2 px-2 py-px text-[11px] font-semibold whitespace-nowrap text-ink-2"
                                        >
                                          <Lock size={11} aria-hidden className="flex-none" />
                                          Closed cycle
                                        </span>
                                      )}
                                      {method && method !== "offset" && (
                                        <MethodChip
                                          method={method}
                                          card={namedCards ? cardName.get(t.card_id ?? "") : undefined}
                                          recorded={!!t.payment_method}
                                        />
                                      )}
                                      {/* The base amount leads; what was paid sits under it, with the rate on hover. */}
                                      <span className="ml-auto flex min-w-20 flex-col items-end">
                                        <span
                                          className="tabular font-semibold whitespace-nowrap"
                                          style={{ color: r.color }}
                                        >
                                          {r.amt}
                                        </span>
                                        {t.original_currency && (
                                          <span
                                            title={`Rate used: ${rateText(Number(t.fx_rate), t.original_currency)}`}
                                            className="tabular text-xs whitespace-nowrap text-muted"
                                          >
                                            {formatExact(Number(t.original_amount), t.original_currency)}
                                          </span>
                                        )}
                                        {"yours" in r && r.yours && (
                                          <span className="tabular text-xs whitespace-nowrap text-muted">
                                            {r.yours}
                                          </span>
                                        )}
                                        {!t.paymentRows && !t.original_currency && t.recorded_currency && (
                                          <span className="tabular text-xs whitespace-nowrap text-muted">
                                            {formatExact(Number(t.recorded_amount), t.recorded_currency)}
                                          </span>
                                        )}
                                      </span>
                                    </button>
                                    {grip && (
                                      <button
                                        type="button"
                                        data-grip={t.id}
                                        aria-label={`Reorder ${note}, position ${ids.indexOf(t.id) + 1} of ${ids.length} on ${dayLabel(date, today)}. Use the up and down arrow keys to move`}
                                        title="Drag to reorder"
                                        onKeyDown={(e) => gripKey(e, key, date, t.id, ids)}
                                        className="flex h-10 w-8 flex-none touch-none items-center justify-center rounded-lg border-0 bg-transparent text-muted transition-colors duration-150 hover:bg-tile-2 hover:text-ink"
                                        style={{ cursor: me ? "grabbing" : "grab" }}
                                      >
                                        <GripVertical size={16} aria-hidden />
                                      </button>
                                    )}
                                  </div>
                                  {t.type === "expense" && !t.trip_id && owedList(t)}
                                  {roOpen === t.id && (
                                    <div
                                      role="status"
                                      className="mx-0 mt-0.5 mb-2 flex items-start gap-2.5 rounded-xl bg-tile-2 px-3 py-2.5 text-[13px] text-pretty text-ink-2"
                                    >
                                      <Lock size={14} aria-hidden className="mt-[3px] flex-none" />
                                      <span className="flex-1">
                                        This entry is from a cycle that’s closed, so it can’t be edited, selected or
                                        deleted. You can change entries from this cycle and last cycle.
                                      </span>
                                    </div>
                                  )}
                                </Fragment>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                </section>
              );
            })}
            {n === 0 && query && (
              <div className="flex flex-col items-start gap-2.5 pt-3.5 pb-1.5">
                <p className="m-0 font-serif text-xl text-pretty text-ink-2 italic">
                  Nothing matches “{query}”. Try a payee, a category or an amount like 450.
                </p>
                <button type="button" onClick={() => setQ("")} className={`${PILL_LINE} h-9 px-3.5`}>
                  Clear search
                </button>
              </div>
            )}
            {n === 0 && filtering && !query && (
              <p className="m-0 pt-3.5 pb-1.5 font-serif text-xl text-pretty text-ink-2 italic">{emptyText(filter)}</p>
            )}
            {!thisCycle && !filtering && !query && (
              <div className="flex flex-col items-start gap-3 pt-[22px] pb-1.5">
                <p className="m-0 font-serif text-[22px] text-pretty text-ink-2 italic">
                  No entries this cycle. Record your salary first, then log spending as it happens.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={onIncome} className={`${PILL_LINE} h-10 px-4`}>
                    Record income
                  </button>
                  <button type="button" onClick={onExpense} className={`${PILL_LIME} h-10 px-4`}>
                    Log expense
                  </button>
                </div>
              </div>
            )}
          </div>
          {selecting && (
            <div
              role="toolbar"
              aria-label="Selected entries"
              className="sticky bottom-[calc(76px+env(safe-area-inset-bottom))] z-20 mt-3 flex flex-col gap-2.5 rounded-2xl bg-ink p-3.5 text-bg min-[720px]:bottom-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-sm">
                <span className="font-semibold" aria-live="polite">
                  {sel.length ? `${entriesWord(sel.length)} selected` : "Tap entries to select"}
                </span>
                {selectable.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setPicked(
                        allOn
                          ? sel.filter((id) => !selectable.some((t) => t.id === id))
                          : [...new Set([...sel, ...selectable.map((t) => t.id)])],
                      )
                    }
                    className="cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-bg underline underline-offset-2"
                  >
                    {allOn ? "Clear selection" : `Select all ${selectable.length}`}
                  </button>
                )}
              </div>
              {asking ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-danger-soft px-3.5 py-3 text-[13px] text-danger"
                >
                  <span className="flex-[1_1_220px] font-semibold text-pretty">
                    Delete {sel.length} entries? They come out of every total. You can undo straight after.
                  </span>
                  <button
                    type="button"
                    onClick={() => setAsking(false)}
                    className="h-9 cursor-pointer rounded-full border border-danger bg-transparent px-3.5 text-[13px] font-semibold text-danger"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={remove}
                    className="h-9 cursor-pointer rounded-full border-0 bg-danger px-3.5 text-[13px] font-bold text-danger-ink"
                  >
                    Delete {sel.length}
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <select
                    aria-label="Move to category"
                    value=""
                    disabled={!selExpenses.length}
                    onChange={(e) => moveTo(e.target.value)}
                    className={TOOL_SELECT}
                  >
                    <option value="">Category…</option>
                    {[...byId.values()].map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Set how it was paid"
                    value=""
                    disabled={!selExpenses.length}
                    onChange={(e) => payWith(e.target.value)}
                    className={TOOL_SELECT}
                  >
                    <option value="">Paid with…</option>
                    {PAYMENT_METHODS.flatMap(([k, label]) =>
                      k === "credit_card" && liveCards.length > 1
                        ? liveCards.map((c) => (
                            <option key={c.id} value={`credit_card:${c.id}`}>
                              Credit · {c.name}
                            </option>
                          ))
                        : [
                            <option key={k} value={k}>
                              {label}
                            </option>,
                          ],
                    )}
                  </select>
                  <button
                    type="button"
                    onClick={remove}
                    disabled={!sel.length}
                    className="h-10 cursor-pointer rounded-full border-0 bg-danger px-4 text-[13px] font-bold text-danger-ink disabled:cursor-default disabled:opacity-50"
                  >
                    Delete
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {paymentDetails && (
        <Dialog
          open
          onClose={() => setPaymentDetails(null)}
          eyebrow="Ledger"
          title="Reimbursement details"
          size="sm"
          onSubmit={() => setPaymentDetails(null)}
          submitLabel="Done"
          showCancel={false}
        >
          <ul className="m-0 list-none space-y-2 p-0 text-sm">
            {paymentDetails.map((part) => (
              <li key={part.id} className="flex justify-between gap-3 border-b border-line pb-2">
                <span>
                  {part.payee}
                  {part.payment_method === "offset" ? " · Netted out" : part.extra ? " · Extra" : ""}
                </span>
                <strong>{exact(part.amount)}</strong>
              </li>
            ))}
          </ul>
          {act && paymentDetails.every((part) => !locked(part)) && (
            <button
              type="button"
              className="mt-4 min-h-10 cursor-pointer rounded-full border border-line-2 px-4 text-sm font-semibold text-danger"
              onClick={() => {
                const db = createClient();
                const ids = paymentDetails.map((part) => part.id);
                setPaymentDetails(null);
                void act(
                  () => db.rpc("bulk_delete", { p_ids: ids }),
                  "Removed reimbursement",
                  "Couldn’t remove the reimbursement. Check your connection and try again.",
                  (snap) => db.rpc("restore_rows", { p_rows: snap }),
                );
              }}
            >
              Remove reimbursement
            </button>
          )}
        </Dialog>
      )}
    </Frame>
  );
}

/**
 * Outlined chip after the category chip: icon and short name (UPI, Debit, Credit, Cash, Other),
 * or the card's name on card spend when there are two or more cards.
 */
function MethodChip({
  method,
  card,
  recorded,
}: {
  method: keyof typeof METHOD_ICON;
  card?: string;
  recorded: boolean;
}) {
  const Icon = METHOD_ICON[method];
  return (
    <span
      title={recorded ? `Paid with ${card ?? methodLabel(method)}` : "Payment method was not recorded"}
      className="inline-flex items-center gap-1 rounded-full border border-line-2 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-muted"
    >
      <Icon size={11} aria-hidden />
      {card ?? methodShort(method)}
    </span>
  );
}
