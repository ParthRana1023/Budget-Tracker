"use client";

// People (handoff v8 §2, People.dc.html; plans/v8-handoff-plan.md D1–D5): one balance per person
// across trips, everyday splits and recurring bills. Everything is worked out from the entries
// (lib/people.mjs); the people table only holds names added here, notes and "keep separate".

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  Check,
  ChevronLeft,
  HandCoins,
  PauseCircle,
  Pencil,
  Receipt,
  Repeat,
  UserPlus,
} from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { addDaysStr, shortDate } from "@/lib/cycle.mjs";
import { formatTrimmed, inr } from "@/lib/money.mjs";
import {
  DAY,
  LATE_DAYS,
  cycleMonth,
  cycleShift,
  label,
  nearMatch,
  payments,
  peopleItems,
  peopleList,
  same,
  settlementRemainder,
  settleRows,
  shareFor,
  type Item,
  type RecSplit,
} from "@/lib/people.mjs";
import { GoalMenu } from "../dashboard/Goals";
import type { Act } from "../dashboard/Investments";
import type { PopupContext } from "../dashboard/popups/context";
import type { Person, Trip } from "../dashboard/types";
import type { RecurringItem } from "@/lib/recurringTypes";
import { AddPerson, RuleDialog, SettleUp, type RuleOp } from "./PeopleDialogs";
import CountUp from "@/components/ui/CountUp";
import { confetti, useNewRows } from "@/lib/motion";

const FAIL = "Couldn’t save. Check your connection and try again.";
const NARROW = "(max-width: 759.98px)";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const MODE: Record<string, string> = { equal: "equally", custom: "custom amounts", ratio: "by ratio" };
const BACK =
  "-ml-2.5 flex h-11 cursor-pointer items-center gap-0.5 rounded-full border-0 bg-transparent pr-3.5 pl-1.5 text-sm font-semibold text-ink-2 hover:text-ink";
const ord = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
const netText = (net: number) =>
  net > 0
    ? { s: `+${inr(net)}`, t: `${inr(net)} to you`, c: "var(--lime-text)" }
    : net < 0
      ? { s: `−${inr(-net)}`, t: `You owe ${inr(-net)}`, c: "var(--danger)" }
      : { s: "Settled", t: "Settled", c: "var(--muted)" };
const both = (owed: number, owe: number, none: string) =>
  owed && owe
    ? `Owes you ${inr(owed)} · You owe ${inr(owe)}`
    : owed
      ? `Owes you ${inr(owed)}`
      : owe
        ? `You owe ${inr(owe)}`
        : none;
const noteOf = (toMe: boolean, name: string) => (toMe ? `${name} paid you back` : `Paid ${name} back`);

/** An item's context: its trip, its recurring item, or Everyday. */
function ctxName(i: Item, trips: Trip[], rules: RecurringItem[]) {
  if (i.ctx === DAY) return { name: "Everyday", sub: "Splits outside trips" };
  if (i.ctx.startsWith("rec:"))
    return { name: rules.find((r) => `rec:${r.id}` === i.ctx)?.name ?? "Every month", sub: "Every month" };
  const t = trips.find((x) => x.id === i.ctx);
  return t
    ? { name: t.name, sub: `Trip · ${shortDate(t.start_date)}–${shortDate(t.end_date)}` }
    : { name: "Trip", sub: "Trip" };
}

export default function People({
  ctx,
  people,
  trips,
  act,
}: {
  ctx: PopupContext;
  people: Person[];
  trips: Trip[];
  act: Act;
}) {
  const { today, schedule, transactions: entries, recurringItems: rules } = ctx;
  const items = useMemo(() => peopleItems(entries), [entries]);
  const pays = useMemo(() => payments(entries), [entries]);
  const list = useMemo(
    () => peopleList({ people, items, trips, rules: rules.filter((r) => r.split) }),
    [people, items, trips, rules],
  );
  useNewRows(
    "data-row-person",
    useMemo(() => list.map((p) => p.name), [list]),
  );
  const cur = ctx.period.startStr;
  const ym = (key: string) => cycleMonth(key, schedule);
  const short = (key: string) => MON[Number(ym(key).slice(5, 7)) - 1];
  const long = (key: string) => `${MONTH[Number(ym(key).slice(5, 7)) - 1]} ${ym(key).slice(0, 4)}`;

  const [narrow, setNarrow] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [dlg, setDlg] = useState<
    { t: "settle"; name: string } | { t: "add" } | { t: "rule"; op: RuleOp; rule: RecurringItem; name: string } | null
  >(null);
  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    const p = new URLSearchParams(window.location.search).get("p");
    if (p) setSel(p);
    return () => mq.removeEventListener("change", on);
  }, []);
  // ?p= is a people row's id, or the name of someone only in the entries.
  const picked = list.find((p) => sel && (p.id === sel || same(p.name, sel))) ?? (narrow ? null : (list[0] ?? null));
  const pick = (k: string | null) => {
    setSel(k);
    window.history.replaceState(null, "", k ? `/people?p=${encodeURIComponent(k)}` : "/people");
    if (narrow) window.scrollTo(0, 0);
  };

  const owedT = list.reduce((s, p) => s + p.owed, 0);
  const oweT = list.reduce((s, p) => s + p.owe, 0);
  const total = netText(owedT - oweT);
  const merge = nearMatch(list);
  const db = createClient();

  /** This name's people row: updated when there is one, else added. */
  const savePerson = (name: string, patch: { note?: string; kept_apart?: string[] }) => {
    const row = people.find((p) => same(p.name, name));
    return row
      ? db.from("people").update(patch).eq("id", row.id)
      : db.from("people").insert({ user_id: ctx.userId, name, ...patch });
  };
  /** Pay rows for picked items, inserted as one payment (D3); Undo takes the whole group away. */
  const record = (
    dir: "in" | "out",
    name: string,
    its: Item[],
    picks: Array<{ item: string; amount: number }>,
    how: string,
    msg: (total: number) => string,
    /** Settle up saved (v9 §2): a confetti burst once it's saved. */
    celebrate = false,
    waive = false,
  ) => {
    const group = crypto.randomUUID();
    const r = settleRows(its, { dir, picks, how, date: today, group }, formatTrimmed);
    if (r.error !== undefined) return r.error;
    const rows = r.rows.map((x) => ({ user_id: ctx.userId, note: noteOf(dir === "in", name), ...x }));
    const remainder = waive ? settlementRemainder(its, picks, ctx.earliest) : null;
    void act(
      () =>
        remainder
          ? db.rpc("save_rounded_reimbursement", { p_rows: rows, p_shares: remainder.changes })
          : db.from("transactions").insert(rows),
      remainder ? `${msg(r.total)} · ${formatTrimmed(remainder.amount)} waived` : msg(r.total),
      FAIL,
      (data) => {
        if (!remainder) return db.from("transactions").delete().eq("pay_group", group);
        const { ids, old } = data as { ids: string[]; old: unknown };
        return db.rpc("save_rounded_reimbursement", { p_rows: [], p_shares: old, p_remove: ids });
      },
    ).then((ok) => ok && celebrate && confetti());
    return null;
  };

  const listCol = (
    <div className="flex min-w-0 flex-col gap-4 min-[760px]:pr-6">
      <h1 className="m-0 font-serif text-[56px] leading-none font-normal">People</h1>
      <div className="tabular flex flex-col gap-1 text-sm">
        {(
          [
            ["Owed to you", inr(owedT), owedT ? "var(--lime-text)" : "var(--muted)"],
            ["You owe", inr(oweT), oweT ? "var(--danger)" : "var(--muted)"],
            ["Net", total.t, total.c],
          ] as const
        ).map(([l, v, c]) => (
          <div key={l} className="flex justify-between gap-3">
            <span className="text-ink-2">{l}</span>
            <span className="font-semibold" style={{ color: c }}>
              {v}
            </span>
          </div>
        ))}
      </div>
      {merge && (
        <div role="status" className="flex flex-col gap-2.5 rounded-[14px] bg-warn-soft p-3.5">
          <span className="text-[13px] font-semibold text-pretty text-ink">
            “{merge.drop}”
            {(() => {
              const it = items.find((i) => same(i.name, merge.drop));
              return it?.note ? ` on ${it.note}` : "";
            })()}{" "}
            looks like {merge.keep}.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                act(
                  () => db.rpc("merge_people", { p_keep: merge.keep, p_drop: merge.drop }),
                  `Merged ${merge.drop} into ${merge.keep}`,
                  FAIL,
                  (snap) => db.rpc("undo_merge_people", { p: snap }),
                )
              }
              className="h-10 cursor-pointer rounded-full border border-line-2 bg-transparent px-3.5 text-[13px] font-semibold text-ink hover:border-ink-2"
            >
              Merge into {merge.keep}
            </button>
            <button
              type="button"
              onClick={() => {
                const row = people.find((p) => same(p.name, merge.drop));
                void act(
                  () => savePerson(merge.drop, { kept_apart: [...(row?.kept_apart ?? []), merge.keep.toLowerCase()] }),
                  `Kept ${merge.drop} and ${merge.keep} apart`,
                  FAIL,
                );
              }}
              className="h-10 cursor-pointer border-0 bg-transparent px-2 text-[13px] font-semibold text-ink-2 hover:text-ink"
            >
              Keep separate
            </button>
          </div>
        </div>
      )}
      {list.length ? (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0" aria-label="Everyone">
          {list.map((p) => {
            const on = !narrow && picked?.name === p.name;
            const n = netText(p.net);
            return (
              <li key={p.name} data-row-person={p.name}>
                <button
                  type="button"
                  aria-current={on ? "true" : undefined}
                  onClick={() => pick(p.id ?? p.name)}
                  className="flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-[14px] border px-3 py-2 text-left text-ink hover:bg-tile-2"
                  style={{
                    background: on ? "var(--tile-2)" : "transparent",
                    borderColor: on ? "var(--line-2)" : "transparent",
                    opacity: p.settled ? 0.5 : 1,
                  }}
                >
                  <span
                    aria-hidden
                    className="flex h-[38px] w-[38px] flex-none items-center justify-center rounded-full bg-tile-2 text-[13px] font-bold text-ink-2"
                  >
                    {initials(p.name)}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-semibold">{p.name}</span>
                    <span className="truncate text-xs text-muted">
                      {p.settled
                        ? p.last
                          ? `Last split ${shortDate(p.last)}`
                          : "Nothing split yet"
                        : both(p.owed, p.owe, "")}
                    </span>
                  </span>
                  <span className="tabular text-sm font-semibold whitespace-nowrap" style={{ color: n.c }}>
                    {n.s}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="m-0 text-sm text-pretty text-ink-2">
          Split an expense or a trip and who owes what shows up here, one balance per person.
        </p>
      )}
    </div>
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {narrow && picked ? (
          <button type="button" onClick={() => pick(null)} className={BACK}>
            <ChevronLeft size={20} aria-hidden />
            People
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => setDlg({ t: "add" })}
          className="flex h-11 cursor-pointer items-center gap-2 rounded-full border border-line-2 bg-transparent px-4 text-sm font-bold text-ink hover:bg-tile-2"
        >
          <UserPlus size={16} aria-hidden />
          Add person
        </button>
      </div>
      <div className="grid gap-6 min-[760px]:grid-cols-[340px_minmax(0,1fr)] min-[760px]:gap-0">
        {(!narrow || !picked) && (
          <aside className="min-w-0 min-[760px]:border-r min-[760px]:border-line">{listCol}</aside>
        )}
        {picked && (
          <div className="min-w-0 min-[760px]:pl-8">
            <Detail
              key={picked.name}
              person={picked}
              items={items.filter((i) => same(i.name, picked.name))}
              pays={pays.filter((p) => same(p.name, picked.name))}
              trips={trips}
              rules={rules}
              today={today}
              cur={cur}
              short={short}
              onSettle={() => setDlg({ t: "settle", name: picked.name })}
              onRule={(op, rule) => setDlg({ t: "rule", op, rule, name: picked.name })}
              onMark={(i) => {
                const m = short(i.cycle ?? i.date);
                record(i.kind === "owed" ? "in" : "out", i.name, [i], [{ item: i.id, amount: i.left }], "upi", () =>
                  i.kind === "owed" ? `${i.name} paid for ${label(i)} · ${m}` : `Paid ${i.name} for ${label(i)} · ${m}`,
                );
              }}
              onNote={(v) => {
                if (v.trim() === (picked.note ?? "")) return;
                void act(() => savePerson(picked.name, { note: v.trim() }), "Note saved", FAIL);
              }}
            />
          </div>
        )}
      </div>

      {dlg?.t === "add" && (
        <AddPerson
          list={list}
          onClose={() => setDlg(null)}
          onSave={(name, note) => {
            setDlg(null);
            void act(
              () => db.from("people").insert({ user_id: ctx.userId, name, note }).select("id").single(),
              `Added ${name}`,
              FAIL,
              (d) =>
                db
                  .from("people")
                  .delete()
                  .eq("id", (d as { id: string }).id),
            ).then(() => pick(name));
          }}
        />
      )}
      {dlg?.t === "settle" && (
        <SettleUp
          name={dlg.name}
          items={items.filter((i) => same(i.name, dlg.name) && i.left > 0)}
          earliest={ctx.earliest}
          ctxName={(i) => ctxName(i, trips, rules).name}
          onClose={() => setDlg(null)}
          onSave={(dir, picks, how, waive) => {
            const err = record(
              dir,
              dlg.name,
              items.filter((i) => same(i.name, dlg.name)),
              picks,
              how,
              (t) =>
                dir === "in" ? `Got ${formatTrimmed(t)} from ${dlg.name}` : `Paid ${dlg.name} ${formatTrimmed(t)}`,
              true,
              waive,
            );
            if (!err) setDlg(null);
            return err;
          }}
        />
      )}
      {dlg?.t === "rule" && (
        <RuleDialog
          op={dlg.op}
          rule={dlg.rule}
          name={dlg.name}
          months={[0, 1, 2, 3].map((n) => cycleShift(cur, n, schedule))}
          long={long}
          short={short}
          recorded={(key) => entries.some((t) => t.external_id === `recurring:${dlg.rule.id}:${key}`)}
          onClose={() => setDlg(null)}
          onSave={(split, msg) => {
            const was = dlg.rule.split ?? null;
            const id = dlg.rule.id;
            setDlg(null);
            void act(
              () => db.from("recurring_items").update({ split }).eq("id", id),
              msg,
              FAIL,
              () => db.from("recurring_items").update({ split: was }).eq("id", id),
            );
          }}
        />
      )}
    </>
  );
}

function Detail({
  person,
  items,
  pays,
  trips,
  rules,
  today,
  cur,
  short,
  onSettle,
  onRule,
  onMark,
  onNote,
}: {
  person: ReturnType<typeof peopleList>[number];
  items: Item[];
  pays: ReturnType<typeof payments>;
  trips: Trip[];
  rules: RecurringItem[];
  today: string;
  cur: string;
  short: (key: string) => string;
  onSettle: () => void;
  onRule: (op: RuleOp, rule: RecurringItem) => void;
  onMark: (i: Item) => void;
  onNote: (v: string) => void;
}) {
  const [note, setNote] = useState(person.note ?? "");
  const n = netText(person.net);
  const done = person.settled;
  const byId = new Map(items.map((i) => [i.id, i]));
  const last = (cx: string) =>
    items
      .filter((i) => i.ctx === cx)
      .map((i) => i.date)
      .sort()
      .pop() ?? "";
  const ctxs = [...new Set(items.map((i) => i.ctx))]
    .filter((cx) => !cx.startsWith("rec:"))
    .sort((a, b) => (last(a) < last(b) ? 1 : -1));
  const cut = addDaysStr(today, -LATE_DAYS);
  const mine = rules.filter(
    (r) => r.split && (r.split.people.some((x) => same(x, person.name)) || items.some((i) => i.rule === r.id)),
  );
  const recOpen = items.filter((i) => i.rule && i.left > 0);
  const recOwed = recOpen.filter((i) => i.kind === "owed").reduce((s, i) => s + i.left, 0);
  const recOwe = recOpen.filter((i) => i.kind === "owe").reduce((s, i) => s + i.left, 0);

  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="person">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="eyebrow">{person.note ? person.note.split(".")[0] : "Person"}</span>
          <h2 className="m-0 font-serif text-[clamp(48px,8vw,72px)] leading-none font-normal text-pretty">
            {person.name}
          </h2>
        </div>
        <button
          type="button"
          onClick={onSettle}
          disabled={done}
          className="flex h-11 cursor-pointer items-center gap-2 rounded-full border-0 px-5 text-sm font-bold disabled:cursor-default"
          style={{
            background: done ? "var(--tile-2)" : "var(--lime)",
            color: done ? "var(--muted)" : "var(--lime-ink)",
          }}
        >
          <HandCoins size={16} aria-hidden />
          {done ? "All settled" : "Settle up"}
        </button>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-px overflow-hidden rounded-2xl border border-line bg-line">
        {(
          [
            [`${person.name} owes you`, inr(person.owed), person.owed ? "var(--lime-text)" : "var(--muted)"],
            [`You owe ${person.name}`, inr(person.owe), person.owe ? "var(--danger)" : "var(--muted)"],
            ["Net", n.t, n.c],
          ] as const
        ).map(([l, v, c]) => (
          <div key={l} className="flex flex-col gap-1 bg-tile p-4">
            <span className="text-xs text-muted">{l}</span>
            <span className="tabular font-serif text-4xl leading-none" style={{ color: c }}>
              <CountUp text={v} />
            </span>
          </div>
        ))}
      </div>

      {ctxs.map((cx) => {
        const ci = items.filter((i) => i.ctx === cx);
        const meta = ctxName(ci[0], trips, rules);
        const owed = ci.filter((i) => i.kind === "owed").reduce((s, i) => s + i.left, 0);
        const owe = ci.filter((i) => i.kind === "owe").reduce((s, i) => s + i.left, 0);
        const rows: Array<{ k: string; el: ReactNode }> = ci.map((i) => {
          const own = i.kind === "owed";
          return {
            k: `${i.date}0${i.id}`,
            el: (
              <Row
                key={i.id}
                icon={<Receipt size={16} aria-hidden />}
                date={shortDate(i.date)}
                title={i.note || "Split"}
                sub={own ? `Their share of ${inr(i.total)}` : `${i.name} paid ${inr(i.total)} · your share`}
                amount={inr(i.amount)}
                status={!i.left ? "Settled" : i.left < i.amount ? `${inr(i.left)} left` : own ? "Owes you" : "You owe"}
                statusColor={!i.left ? "var(--muted)" : own ? "var(--lime-text)" : "var(--danger)"}
              />
            ),
          };
        });
        for (const p of pays) {
          const part = p.for.filter((f) => byId.get(f.item)?.ctx === cx);
          if (!part.length) continue;
          const inn = p.dir === "in";
          rows.push({
            k: `${p.date}1${p.id}`,
            el: (
              <Row
                key={p.id}
                pay
                icon={inn ? <ArrowDownLeft size={16} aria-hidden /> : <ArrowUpRight size={16} aria-hidden />}
                date={shortDate(p.date)}
                title={inn ? `${person.name} paid you` : `You paid ${person.name}`}
                sub={`${p.pm === "upi" ? "UPI" : p.pm === "cash" ? "Cash" : "Other"} · for ${part.map((f) => label(byId.get(f.item)!)).join(", ")}`}
                amount={inr(part.reduce((s, f) => s + f.amount, 0))}
                status="Payment"
                statusColor="var(--muted)"
              />
            ),
          });
        }
        rows.sort((a, b) => (a.k < b.k ? -1 : 1));
        return (
          <section key={cx} aria-label={meta.name} className="flex flex-col">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line pb-2">
              <span className="flex items-baseline gap-2">
                <span className="text-base font-bold">{meta.name}</span>
                <span className="text-[13px] text-muted">{meta.sub}</span>
              </span>
              <span className="tabular text-[13px]" style={{ color: owed || owe ? "var(--ink-2)" : "var(--muted)" }}>
                {both(owed, owe, "Settled")}
              </span>
            </div>
            {rows.map((r) => r.el)}
          </section>
        );
      })}

      {mine.length > 0 && (
        <section aria-label="Shared every month" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line pb-2">
            <span className="flex items-baseline gap-2">
              <span className="text-base font-bold">Shared every month</span>
              <span className="text-[13px] text-muted">Recurring items split with {person.name}</span>
            </span>
            <span className="tabular text-[13px] text-ink-2">{both(recOwed, recOwe, "All paid")}</span>
          </div>
          {mine.map((r) => (
            <RuleBlock
              key={r.id}
              rule={r}
              sp={r.split!}
              person={person.name}
              its={items
                .filter((i) => i.rule === r.id)
                .sort((a, b) => ((a.cycle ?? a.date) < (b.cycle ?? b.date) ? -1 : 1))}
              cur={cur}
              cut={cut}
              short={short}
              onRule={onRule}
              onMark={onMark}
            />
          ))}
        </section>
      )}

      <div className="flex flex-col gap-2">
        <label htmlFor="person-note" className="eyebrow">
          Notes
        </label>
        <textarea
          id="person-note"
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => onNote(note)}
          placeholder="Anything to remember, like how they usually pay back"
          className="w-full resize-y rounded-xl border border-line-2 bg-tile-2 p-3.5 text-[15px] text-ink outline-none focus:border-lime"
        />
      </div>
    </div>
  );
}

function Row({
  icon,
  date,
  title,
  sub,
  amount,
  status,
  statusColor,
  pay,
}: {
  icon: ReactNode;
  date: string;
  title: string;
  sub: string;
  amount: string;
  status: string;
  statusColor: string;
  pay?: boolean;
}) {
  return (
    <div className="flex items-center gap-3 border-b border-line py-2.5 last:border-b-0">
      <span
        aria-hidden
        className="flex h-9 w-9 flex-none items-center justify-center rounded-full"
        style={{
          background: pay ? "var(--lime-soft)" : "var(--tile-2)",
          color: pay ? "var(--lime-text)" : "var(--ink-2)",
        }}
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-semibold">
          <span className="tabular mr-2 text-xs font-normal text-muted">{date}</span>
          {title}
        </span>
        <span className="truncate text-xs text-muted">{sub}</span>
      </span>
      <span className="flex flex-col items-end">
        <span className="tabular text-sm">{amount}</span>
        <span className="text-xs font-semibold" style={{ color: statusColor }}>
          {status}
        </span>
      </span>
    </div>
  );
}

function RuleBlock({
  rule,
  sp,
  person,
  its,
  cur,
  cut,
  short,
  onRule,
  onMark,
}: {
  rule: RecurringItem;
  sp: RecSplit;
  person: string;
  its: Item[];
  cur: string;
  cut: string;
  short: (key: string) => string;
  onRule: (op: RuleOp, rule: RecurringItem) => void;
  onMark: (i: Item) => void;
}) {
  const them = sp.dir === "them";
  const open = its.filter((i) => i.left > 0);
  const late = open.filter((i) => i.date <= cut).length;
  const ended = !!sp.end && sp.end <= cur;
  const sh = shareFor(sp, cur);
  const their = Object.entries(sh.shares).find(([n]) => same(n, person))?.[1] ?? 0;
  const when = rule.day_of_month
    ? `${inr(Number(rule.amount))} on the ${ord(rule.day_of_month)}`
    : "no set day, you check the split each month";
  const nextPause = (sp.paused ?? []).filter((m) => m >= cur).sort()[0];
  const nextCh = (sp.changes ?? []).filter((c) => c.from > cur).sort((a, b) => (a.from < b.from ? -1 : 1))[0];
  const sub =
    (them
      ? `${person} pays · ${when} · you owe ${inr(Number(sh.mine))}`
      : `You pay · ${when} · ${rule.day_of_month ? `${person}’s share ${inr(Number(their))}` : (MODE[sp.mode ?? "equal"] ?? "equally")}`) +
    (sp.end ? ` · split ends from ${short(sp.end)}` : "") +
    (nextPause ? ` · paused in ${short(nextPause)}` : "") +
    (nextCh ? ` · changes from ${short(nextCh.from)}` : "");
  const chips = [
    ...its.map((i) => ({ m: i.cycle ?? i.date, i: i as Item | null })),
    ...(sp.paused ?? []).filter((m) => m <= cur).map((m) => ({ m, i: null as Item | null })),
  ]
    .sort((a, b) => (a.m < b.m ? -1 : 1))
    .slice(-4);
  const first = open[0];
  return (
    <div
      className="flex flex-col gap-3 rounded-2xl border border-line bg-tile p-4"
      style={{ opacity: ended && !open.length ? 0.55 : 1 }}
      data-testid="rule"
      data-name={rule.name}
    >
      <div className="flex items-start gap-3">
        <Repeat size={18} aria-hidden className="mt-0.5 flex-none text-ink-2" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{rule.name}</span>
            {late > 0 && (
              <span
                className="flex h-6 items-center rounded-full px-2.5 text-xs font-semibold"
                style={{
                  background: them ? "var(--danger-soft)" : "var(--warn-soft)",
                  color: them ? "var(--danger)" : "var(--warn)",
                }}
              >
                {late} {late === 1 ? "month" : "months"} late
              </span>
            )}
          </span>
          <span className="text-[13px] text-pretty text-muted">{sub}</span>
        </span>
        {!ended && (
          <GoalMenu
            label={`More for ${rule.name}`}
            items={[
              { label: "Change from a month", icon: <Pencil size={15} />, onPick: () => onRule("change", rule) },
              { label: "Pause a month", icon: <PauseCircle size={15} />, onPick: () => onRule("pause", rule) },
              { label: "End split", icon: <Ban size={15} />, danger: true, onPick: () => onRule("end", rule) },
            ]}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {chips.length ? (
          chips.map(({ m, i }) => {
            const [t, c, bg, bd] = !i
              ? [`${short(m)} · Paused`, "var(--ink-2)", "transparent", "var(--line-2)"]
              : !i.left
                ? [`${short(m)} · Paid`, "var(--muted)", "transparent", "var(--line-2)"]
                : i.kind === "owe"
                  ? [`${short(m)} · you owe ${inr(i.left)}`, "var(--danger)", "var(--danger-soft)", "transparent"]
                  : [`${short(m)} · ${inr(i.left)} open`, "var(--lime-text)", "var(--lime-soft)", "transparent"];
            return (
              <span
                key={m}
                className="tabular flex h-[30px] items-center rounded-full border px-3 text-xs font-semibold"
                style={{ color: c, background: bg, borderColor: bd }}
              >
                {t}
              </span>
            );
          })
        ) : (
          <span className="flex h-[30px] items-center rounded-full border border-line-2 px-3 text-xs font-semibold text-muted">
            Nothing recorded yet
          </span>
        )}
        {first && (
          <button
            type="button"
            onClick={() => onMark(first)}
            className="ml-auto flex h-10 cursor-pointer items-center gap-1.5 rounded-full border border-line-2 bg-transparent px-3.5 text-[13px] font-semibold text-ink hover:border-ink-2"
          >
            <Check size={14} aria-hidden />
            {them ? `I’ve paid ${short(first.cycle ?? first.date)}` : `Mark ${short(first.cycle ?? first.date)} paid`}
          </button>
        )}
      </div>
    </div>
  );
}
