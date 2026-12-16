import test from "node:test";
import assert from "node:assert/strict";
import { addDaysStr } from "./cycle.mjs";
import {
  bigBuyLine,
  detectRecurring,
  noteKey,
  seasonNotes,
  blendBurn,
  calibrate,
  cycleProfile,
  fullCycles,
  hiddenKeys,
  learnForecast,
  rankSuggestions,
  quantile,
  thirdOf,
  usual,
  usualDaily,
  usualFlex,
  usualInCategory,
} from "./forecast.mjs";
import { buildCycleModel } from "./cycleModel.mjs";
import { projectUntilPayday } from "./untilPayday.mjs";
import { demoAccount } from "./demoAccount.fixture.mjs";

const R = 100;
const settings = { month_start_day: 1 };
const categories = [
  { id: "food", type: "flexible" },
  { id: "fun", type: "flexible" },
  { id: "rent", type: "fixed" },
];
const byId = new Map(categories.map((c) => [c.id, c]));
let n = 0;
const ex = (date, amount, category_id = "food", extra = {}) => ({
  id: `e${++n}`,
  type: "expense",
  category_id,
  amount: amount * R,
  date,
  note: null,
  from_reserve: false,
  external_id: null,
  ...extra,
});

/** One entry of `perDay` rupees every day from `from` to `to`, plus rent on the 1st. */
function steady(from, to, perDay = 500) {
  const out = [];
  for (let d = from; d <= to; d = addDaysStr(d, 1)) {
    out.push(ex(d, perDay));
    if (d.endsWith("-01")) out.push(ex(d, 20000, "rent", { external_id: `recurring:r:${d.slice(0, 7)}` }));
  }
  return out;
}

test("usual: recency-weighted, drops the highest and lowest from 5 on", () => {
  assert.equal(usual([]), null);
  assert.equal(usual([100]), 100);
  assert.equal(usual([100, 200]), Math.round((100 + 400) / 3));
  // 5 values: 1000 (a festival month) and 10 are dropped; the rest weighted 2, 3, 4.
  assert.equal(usual([100, 1000, 100, 10, 100]), 100);
});

test("quantile: linear between ranks", () => {
  assert.equal(quantile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(quantile([0, 10], 0.25), 2.5);
  assert.ok(Number.isNaN(quantile([], 0.5)));
});

test("fullCycles: up to 6 finished cycles, oldest first, flex without fixed or recurring", () => {
  const entries = steady("2026-03-01", "2026-12-16");
  const { cycles } = fullCycles({ entries, settings, categories, today: "2026-12-16" });
  assert.deepEqual(
    cycles.map((c) => c.start),
    ["2026-06-01", "2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01"],
  );
  assert.equal(cycles[5].flex, 30 * 500 * R);
  assert.equal(cycles[5].byCat.get("rent"), 20000 * R);
  assert.equal(usualDaily(cycles), 500 * R);
  assert.equal(usualInCategory(cycles, "food", 10), 10 * 500 * R);
});

test("fullCycles: a patchy cycle is left out while there are others", () => {
  const entries = steady("2026-08-01", "2026-12-16").filter((t) => !(t.date >= "2026-10-05" && t.date <= "2026-10-14"));
  const { cycles } = fullCycles({ entries, settings, categories, today: "2026-12-16" });
  assert.deepEqual(
    cycles.map((c) => c.start),
    ["2026-08-01", "2026-09-01", "2026-11-01"],
  );
});

test("fullCycles: every cycle patchy, they are used as they are", () => {
  const entries = ["2026-09-01", "2026-10-01", "2026-11-01"].map((d) => ex(d, 3000));
  const { cycles } = fullCycles({ entries, settings, categories, today: "2026-12-16" });
  assert.equal(cycles.length, 3);
  assert.ok(cycles.every((c) => c.patchy));
});

test("fullCycles: nothing before the first expense, and none at all for a new account", () => {
  assert.equal(fullCycles({ entries: [], settings, categories, today: "2026-12-16" }).cycles.length, 0);
  const entries = steady("2026-12-01", "2026-12-16");
  assert.equal(fullCycles({ entries, settings, categories, today: "2026-12-16" }).cycles.length, 0);
  assert.equal(usualFlex([]), null);
});

test("big buys are kept out of the flex spend", () => {
  const entries = [...steady("2026-06-01", "2026-12-16"), ex("2026-11-20", 45000, "fun", { note: "Phone" })];
  const line = bigBuyLine(entries, byId, "2026-12-16");
  assert.ok(line > 500 * R && line < 45000 * R);
  const { cycles } = fullCycles({ entries, settings, categories, today: "2026-12-16" });
  const nov = cycles[cycles.length - 1];
  assert.equal(nov.big, 45000 * R);
  assert.equal(nov.flex, 30 * 500 * R);
  // It still counts in its category.
  assert.equal(nov.byCat.get("fun"), 45000 * R);
});

test("big-buy line needs 20 parts to go on", () => {
  assert.equal(bigBuyLine([ex("2026-12-01", 90000)], byId, "2026-12-16"), Infinity);
});

test("trips and reserve spending don't count", () => {
  const entries = [
    ...steady("2026-10-01", "2026-12-16"),
    ex("2026-11-10", 9000, "food", { trip_id: "t1" }),
    ex("2026-11-11", 9000, "food", { from_reserve: true }),
  ];
  const { cycles } = fullCycles({ entries, settings, categories, today: "2026-12-16" });
  assert.equal(cycles[cycles.length - 1].byCat.get("food"), 30 * 500 * R);
});

/** Daily spending that swings day to day (a fixed pseudo-random series), heavier in each cycle's first days. */
function noisy(from, to) {
  const out = [];
  let x = 7;
  for (let d = from; d <= to; d = addDaysStr(d, 1)) {
    x = (x * 48271) % 2147483647;
    const day = Number(d.slice(8));
    out.push(ex(d, 200 + (x % 900) + (day <= 5 ? 600 : 0)));
  }
  return out;
}

test("blendBurn: leans on the usual early, on this cycle later", () => {
  // Day 2 with one ₹8,000 purchase: pace alone says ₹4,000 a day.
  const early = blendBurn(4000 * R, 600 * R, 2, 7);
  assert.ok(early < 1400 * R, "a big day-2 purchase no longer crashes the line");
  const late = blendBurn(900 * R, 600 * R, 25, 7);
  assert.ok(late > 800 * R, "late in the cycle this cycle's pace wins");
  assert.equal(blendBurn(900 * R, null, 5, 7), 900 * R);
  assert.equal(blendBurn(900 * R, 600 * R, 5, Infinity), 600 * R);
});

test("calibrate: default weight and no band under 3 cycles", () => {
  const { cycles } = fullCycles({
    entries: noisy("2026-10-01", "2026-12-16"),
    settings,
    categories,
    today: "2026-12-16",
  });
  assert.deepEqual(calibrate(cycles), { k: 7, accuracyPct: null, band: null });
});

test("calibrate: steady but noisy history picks a history-heavy weight, with a band around 1", () => {
  const { cycles } = fullCycles({
    entries: noisy("2026-05-01", "2026-12-16"),
    settings,
    categories,
    today: "2026-12-16",
  });
  const c = calibrate(cycles);
  assert.ok(c.k >= 7, `k ${c.k}`);
  assert.ok(c.accuracyPct !== null && c.accuracyPct < 15, `accuracy ${c.accuracyPct}`);
  assert.ok(c.band && c.band.low <= 1 && c.band.high >= c.band.low);
});

test("cycleProfile: a payday splurge shows as a heavier first third", () => {
  const { cycles } = fullCycles({
    entries: noisy("2026-05-01", "2026-12-16"),
    settings,
    categories,
    today: "2026-12-16",
  });
  const p = cycleProfile(cycles);
  assert.ok(p && p[0] > p[1] && p[0] > p[2]);
  assert.equal(thirdOf(1, 30), 0);
  assert.equal(thirdOf(11, 30), 1);
  assert.equal(thirdOf(30, 30), 2);
});

test("learnForecast runs over 2 years of entries quickly", () => {
  const entries = [...noisy("2024-12-01", "2026-12-16"), ...noisy("2024-12-01", "2026-12-16")];
  const t0 = Date.now();
  const l = learnForecast({ entries, settings, categories, today: "2026-12-16" });
  assert.equal(l.cycles.length, 6);
  assert.ok(Date.now() - t0 < 500, `${Date.now() - t0} ms`);
});

test("projection with what was learned: blended burn, band and likely short", () => {
  const DEMO = demoAccount();
  const model = buildCycleModel(DEMO);
  const learned = {
    cycles: [],
    bigLine: Infinity,
    usualDaily: 600 * R,
    usualFlex: 18000 * R,
    bigBuysPerCycle: 2000 * R,
    profile: null,
    k: 7,
    accuracyPct: 9,
    band: { low: 0.8, high: 1.25 },
  };
  const plain = projectUntilPayday({ ...DEMO, model, weekPattern: false });
  const p = projectUntilPayday({ ...DEMO, model, weekPattern: false, learned });
  assert.ok(Math.abs(p.burn - blendBurn(plain.pace, 600 * R, 16, 7)) < 1);
  assert.ok(p.bestFinal > p.finalValue && p.finalValue > p.worstFinal);
  assert.equal(p.likelyShortDay, null);
  assert.equal(p.accuracyPct, 9);
  assert.equal(p.bigBuysPerCycle, 2000 * R);
  const heavy = projectUntilPayday({
    ...DEMO,
    model,
    weekPattern: false,
    learned: { ...learned, usualDaily: 4000 * R, k: Infinity },
  });
  assert.ok(heavy.likelyShortDay !== null && heavy.likelyShortDay >= heavy.shortDay);
  const slider = projectUntilPayday({ ...DEMO, model, weekPattern: false, learned, dailySpend: 500 * R });
  assert.equal(slider.bestPoints, null, "no band while the slider sets the pace");
});

test("projection: a big buy stays out of the pace once learned", () => {
  const DEMO = demoAccount();
  const model = buildCycleModel(DEMO);
  const base = {
    cycles: [],
    usualDaily: null,
    usualFlex: null,
    bigBuysPerCycle: null,
    profile: null,
    k: 7,
    accuracyPct: null,
    band: null,
  };
  const all = projectUntilPayday({ ...DEMO, model, weekPattern: false, learned: { ...base, bigLine: Infinity } });
  const noBig = projectUntilPayday({ ...DEMO, model, weekPattern: false, learned: { ...base, bigLine: 2000 * R } });
  assert.equal(all.pace - noBig.pace, (2400 * R) / 16, "the ₹2,400 DMart order is above a ₹2,000 line");
});

const cyc = (...vals) => vals.map((v) => ({ byCat: new Map([["food", v * R]]) }));
const food = [{ id: "food", name: "Food", monthly_limit: 0 }];

test("rankSuggestions: limit at the user's own 70th percentile", () => {
  const [s] = rankSuggestions(food, cyc(4000, 5000, 4500, 6000, 4800, 5200));
  assert.equal(s.tag, "Set a limit");
  assert.equal(s.to, 5250 * R, "70th percentile 5,140 rounded up to 250");
  assert.equal(s.holds, 5);
});

test("rankSuggestions: a rising category gets a cut, never below its best cycle", () => {
  const [s] = rankSuggestions([{ ...food[0], monthly_limit: 9000 * R }], cyc(5000, 6000, 7000, 8000));
  assert.equal(s.tag, "Cut");
  assert.ok(s.to >= s.best);
  assert.ok(s.rising);
  const [low] = rankSuggestions([{ ...food[0], monthly_limit: 9000 * R }], cyc(6800, 7000, 7200));
  assert.equal(low.to, 7000 * R, "85% of usual would be below the best cycle (6,800), so 6,800 rounded up");
});

test("rankSuggestions: ranked by rupees × how often it held, and dismissed ones hidden", () => {
  const cats = [
    { id: "a", name: "A", monthly_limit: 10000 * R },
    { id: "b", name: "B", monthly_limit: 3000 * R },
  ];
  const cycles = [3000, 3100, 2900].map((x) => ({
    byCat: new Map([
      ["a", x * R],
      ["b", x * R],
    ]),
  }));
  const s = rankSuggestions(cats, cycles);
  assert.deepEqual(
    s.map((x) => [x.categoryId, x.tag]),
    [
      ["a", "Lower"],
      ["b", "Raise"],
    ],
    "A frees about ₹6,750, B needs ₹250 more",
  );
  assert.deepEqual(
    rankSuggestions(cats, cycles, new Set(["limit:a"])).map((x) => x.categoryId),
    ["b"],
  );
});

test("hiddenKeys: limits for 3 cycles, seasons for 300 days, recurring for good", () => {
  const d = [
    { kind: "limit", ref: "a", dismissed_on: "2026-09-10" },
    { kind: "limit", ref: "b", dismissed_on: "2026-08-20" },
    { kind: "season", ref: "c", dismissed_on: "2026-03-01" },
    { kind: "recurring", ref: "netflix", dismissed_on: "2024-01-01" },
  ];
  assert.deepEqual([...hiddenKeys(d, settings, "2026-12-16")].sort(), ["limit:a", "recurring:netflix", "season:c"]);
});

test("noteKey drops digits, punctuation and month names", () => {
  assert.equal(noteKey("November rent #2"), "rent");
  assert.equal(noteKey("Netflix.com - Dec"), "netflix com");
  assert.equal(noteKey("  "), "");
});

const netflix = (dates, amount = 649) => dates.map((d) => ex(d, amount, "fun", { note: `Netflix ${d.slice(5, 7)}` }));

test("detectRecurring finds a monthly payment logged by hand", () => {
  const entries = [
    ...netflix(["2026-09-05", "2026-10-05", "2026-11-04", "2026-12-05"]),
    ...steady("2026-12-01", "2026-12-16"),
  ];
  const [c, ...rest] = detectRecurring(entries, [], "2026-12-16");
  assert.equal(rest.length, 0, "daily food isn't 25–35 days apart");
  assert.equal(c.key, "netflix");
  assert.equal(c.amount, 649 * R);
  assert.equal(c.dayOfMonth, 5);
  assert.equal(c.categoryId, "fun");
  assert.equal(c.dates.length, 4);
});

test("detectRecurring: twice isn't enough, old ones stopped, a price change within 10% still matches", () => {
  assert.deepEqual(detectRecurring(netflix(["2026-11-05", "2026-12-05"]), [], "2026-12-16"), []);
  assert.deepEqual(detectRecurring(netflix(["2026-06-05", "2026-07-05", "2026-08-05"]), [], "2026-12-16"), []);
  const up = [...netflix(["2026-10-05", "2026-11-05"], 649), ...netflix(["2026-12-05"], 699)];
  assert.equal(detectRecurring(up, [], "2026-12-16").length, 1);
});

test("detectRecurring skips what is already recurring, and dismissed ones", () => {
  const entries = netflix(["2026-10-05", "2026-11-05", "2026-12-05"]);
  const item = { name: "Netflix", type: "expense", active: true, category_id: "fun", amount: 64900 };
  assert.deepEqual(detectRecurring(entries, [item], "2026-12-16"), []);
  assert.deepEqual(detectRecurring(entries, [{ ...item, active: false }], "2026-12-16").length, 1);
  assert.deepEqual(detectRecurring(entries, [], "2026-12-16", new Set(["recurring:netflix"])), []);
  const recorded = entries.map((t) => ({ ...t, external_id: `recurring:x:${t.date.slice(0, 7)}` }));
  assert.deepEqual(detectRecurring(recorded, [], "2026-12-16"), []);
});

test("seasonNotes: last January's extra shopping is flagged for this January", () => {
  const cats = categories.map((c) => ({ ...c, name: c.id === "fun" ? "Fun" : c.id }));
  const entries = [
    ...steady("2025-06-01", "2026-12-16"),
    ...["2025-08-10", "2025-09-10", "2025-10-10", "2025-11-10", "2025-12-10"].map((d) => ex(d, 1000, "fun")),
    ex("2026-01-15", 9000, "fun"),
  ];
  const [n, ...rest] = seasonNotes({ entries, settings, categories: cats, today: "2026-12-16" });
  assert.deepEqual(rest, []);
  assert.equal(n.categoryId, "fun");
  assert.equal(n.month, "2027-01");
  assert.equal(n.lastYear, 9000 * R);
  assert.equal(n.usual, 1000 * R);
  assert.deepEqual(
    seasonNotes({ entries, settings, categories: cats, today: "2026-12-16", hidden: new Set(["season:fun:2027-01"]) }),
    [],
  );
});

test("seasonNotes stays quiet under 12 months of history", () => {
  const entries = [...steady("2026-02-01", "2026-12-16"), ex("2026-01-15", 9000, "fun")].filter(
    (t) => t.date >= "2026-02-01",
  );
  assert.deepEqual(seasonNotes({ entries, settings, categories, today: "2026-12-16" }), []);
});
