import test from "node:test";
import assert from "node:assert/strict";
import { addDaysStr } from "./cycle.mjs";
import {
  bigBuyLine,
  detectRecurring,
  everydayPace,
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

test("sparse cycles and a single recent purchase cannot establish an everyday pace", () => {
  const today = "2026-12-10";
  const entries = ["09-01", "10-01", "11-01", "12-04"].map((day) => ex(`2026-${day}`, 800));
  const learned = learnForecast({ entries, settings, categories, today });
  assert.equal(learned.usualDaily, null);
  assert.equal(learned.band, null);
  const period = { startStr: "2026-12-01", daysElapsed: 10, totalDays: 31 };
  assert.equal(everydayPace({ entries, byId, period, today, learned }).remaining, null);

  entries.push(
    ex("2026-12-06", 800),
    ex("2026-12-08", 800),
    ex("2026-12-09", 90_000, "food", { trip_id: "trip" }),
    ex("2026-12-09", 90_000, "food", { debt_id: "loan" }),
  );
  assert.equal(everydayPace({ entries, byId, period, today, learned }).remaining, 5_040 * R);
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
  assert.equal(p.state, "fine");
  // Past forecasts that always ran high still give a band around the line, not beside it.
  const leaning = projectUntilPayday({
    ...DEMO,
    model,
    weekPattern: false,
    learned: { ...learned, band: { low: 0.6, high: 0.9 } },
  });
  assert.ok(leaning.bestFinal > leaning.finalValue && leaning.finalValue === leaning.worstFinal);
  assert.equal(p.tightDay, null);
  assert.equal(p.gapPerDay, 0);
  assert.equal(p.accuracyPct, 9);
  assert.equal(p.bigBuysPerCycle, 2000 * R);
  const heavy = projectUntilPayday({
    ...DEMO,
    model,
    weekPattern: false,
    learned: { ...learned, usualDaily: 4000 * R, k: Infinity },
  });
  assert.equal(heavy.state, "short");
  assert.ok(heavy.tightDay !== null && heavy.tightDay <= heavy.shortDay, "the band's low end goes under first");
  assert.ok(heavy.gapPerDay > 0);
  const daysLeft = 30 - 16;
  assert.ok(heavy.finalValue + heavy.gapPerDay * daysLeft >= 0, "that much less a day closes the gap");
  const tight = projectUntilPayday({
    ...DEMO,
    model,
    weekPattern: false,
    learned: { ...learned, band: { low: 0.5, high: 3 } },
  });
  assert.equal(tight.state, "tight", "line stays above ₹0, the band's low end doesn't");
  const fresh = projectUntilPayday({ ...DEMO, model, weekPattern: false, learned: { ...learned, band: null } });
  assert.equal(fresh.state, "new");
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

test("rankSuggestions: a rising category over its limit gets a cut to where it sat before the rise", () => {
  const lim = { ...food[0], monthly_limit: 6000 * R };
  const [s] = rankSuggestions([lim], cyc(4000, 4200, 4100, 5000, 6500, 8000));
  assert.equal(s.tag, "Cut");
  assert.ok(s.rising);
  assert.deepEqual(s.rise, [5000 * R, 8000 * R]);
  assert.equal(s.to, 4250 * R, "usual of 4,000, 4,200, 4,100 (recent counts more) rounded up to 250");
  assert.deepEqual(s.values.length, 6, "values for the bar strip");
  assert.equal(s.overCount, 2);
  // Never below the best cycle.
  const [floor] = rankSuggestions([{ ...lim, monthly_limit: 7000 * R }], cyc(6800, 7000, 7200, 7400, 7600));
  assert.ok(floor.to >= floor.best);
  // Under its limit, a rise is no cut.
  assert.notEqual(rankSuggestions([{ ...lim, monthly_limit: 9000 * R }], cyc(5000, 6000, 7000))[0]?.tag, "Cut");
});

test("rankSuggestions looks back over up to 10 cycles", () => {
  const [s] = rankSuggestions(food, cyc(...Array(14).fill(1000)));
  assert.equal(s.cycles, 10);
  assert.equal(s.values.length, 10);
});

test("rankSuggestions: ranked by rupees × how often it held; a dismissed one back only with a higher score", () => {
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
  const a = s[0];
  assert.deepEqual(
    rankSuggestions(cats, cycles, new Map([["limit:a", Infinity]])).map((x) => x.categoryId),
    ["b"],
  );
  assert.deepEqual(
    rankSuggestions(cats, cycles, new Map([["limit:a", a.score]])).map((x) => x.categoryId),
    ["b"],
    "same score: stays hidden",
  );
  assert.deepEqual(
    rankSuggestions(cats, cycles, new Map([["limit:a", a.score - 1]])).map((x) => x.categoryId),
    ["a", "b"],
    "score went up: back",
  );
});

test("hiddenKeys: this cycle hidden, later back on a higher score; seasons ~a year; recurring for good", () => {
  const d = [
    { kind: "limit", ref: "now", dismissed_on: "2026-12-03", score: 500 },
    { kind: "cut", ref: "scored", dismissed_on: "2026-10-10", score: 900 },
    { kind: "limit", ref: "old", dismissed_on: "2026-09-10" },
    { kind: "limit", ref: "gone", dismissed_on: "2026-08-20" },
    { kind: "season", ref: "c", dismissed_on: "2026-03-01" },
    { kind: "season", ref: "stale", dismissed_on: "2025-12-01" },
    { kind: "recurring", ref: "netflix", dismissed_on: "2024-01-01" },
  ];
  const h = hiddenKeys(d, settings, "2026-12-16");
  assert.deepEqual(Object.fromEntries(h), {
    "limit:now": Infinity,
    "cut:scored": 900,
    "limit:old": Infinity,
    "season:c": Infinity,
    "recurring:netflix": Infinity,
  });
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
  assert.deepEqual(detectRecurring(entries, [], "2026-12-16", new Map([["recurring:netflix", Infinity]])), []);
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
  assert.equal(n.saveBy, "2027-01-14");
  assert.deepEqual(
    seasonNotes({
      entries,
      settings,
      categories: cats,
      today: "2026-12-16",
      hidden: new Map([["season:fun:2027-01", Infinity]]),
    }),
    [],
  );
});

test("seasonNotes stays quiet under 12 months of history", () => {
  const entries = [...steady("2026-02-01", "2026-12-16"), ex("2026-01-15", 9000, "fun")].filter(
    (t) => t.date >= "2026-02-01",
  );
  assert.deepEqual(seasonNotes({ entries, settings, categories, today: "2026-12-16" }), []);
});

test("detectRecurring: payee first, and the day of the month must hold within ±3", () => {
  const gym = (dates) => dates.map((d) => ex(d, 1499, "fun", { payee: "Cult.fit", note: "gym" }));
  const [c] = detectRecurring(gym(["2026-10-09", "2026-11-09", "2026-12-08"]), [], "2026-12-16");
  assert.equal(c.name, "Cult.fit");
  assert.equal(c.key, "cult fit");
  assert.equal(c.dayOfMonth, 9);
  assert.deepEqual(detectRecurring(gym(["2026-09-30", "2026-11-02", "2026-12-01"]), [], "2026-12-16"), []);
  assert.deepEqual(detectRecurring(gym(["2026-01-01", "2026-01-31", "2026-03-02"]), [], "2026-03-03"), []);
  assert.equal(
    detectRecurring(
      [...gym(["2026-10-09", "2026-11-09", "2026-12-08"]), ex("2026-11-10", 3200, "fun", { payee: "Cult.fit" })],
      [],
      "2026-12-16",
    ).length,
    1,
  );
  assert.deepEqual(detectRecurring(gym(["2026-10-01", "2026-11-05", "2026-12-10"]), [], "2026-12-16"), []);
  assert.deepEqual(
    detectRecurring(gym(["2026-10-08", "2026-10-15", "2026-11-08", "2026-11-15", "2026-12-08"]), [], "2026-12-16"),
    [],
  );
});

test("seasonNotes: 1.5× usual, 6 bars, and of two seasonal months in a row only the bigger", () => {
  const cats = categories.map((c) => ({ ...c, name: c.id }));
  const base = [
    ...steady("2025-06-01", "2026-12-16"),
    ...["2025-08-10", "2025-09-10", "2025-10-10", "2025-11-10", "2025-12-10"].map((d) => ex(d, 1000, "fun")),
  ];
  const [n] = seasonNotes({
    entries: [...base, ex("2026-01-15", 9000, "fun")],
    settings,
    categories: cats,
    today: "2026-12-16",
  });
  assert.equal(n.bars.length, 6);
  assert.equal(n.bars[5], 9000 * R);
  // 1.4× isn't seasonal (even though it's ₹2,000+ above).
  assert.deepEqual(
    seasonNotes({
      entries: [...base, ex("2026-01-15", 1400, "fun"), ex("2026-01-16", 2000, "food")],
      settings,
      categories: cats,
      today: "2026-12-16",
    }).filter((x) => x.categoryId === "fun"),
    [],
  );
  // February last year was bigger still: January waits, February shows next cycle.
  const both = [...base, ex("2026-01-15", 9000, "fun"), ex("2026-02-15", 20000, "fun")];
  assert.deepEqual(seasonNotes({ entries: both, settings, categories: cats, today: "2026-12-16" }), []);
  assert.equal(seasonNotes({ entries: both, settings, categories: cats, today: "2027-01-16" })[0]?.month, "2027-02");
  const januaryBigger = [...base, ex("2026-01-15", 20000, "fun"), ex("2026-02-15", 9000, "fun")];
  assert.equal(
    seasonNotes({ entries: januaryBigger, settings, categories: cats, today: "2026-12-16" })[0]?.month,
    "2027-01",
  );
  assert.deepEqual(seasonNotes({ entries: januaryBigger, settings, categories: cats, today: "2027-01-16" }), []);
});
