import { test } from "node:test";
import assert from "node:assert/strict";
import { drawRecapShare, recapShareContent, SHARE_SIZE } from "./recapShare.mjs";

const r = {
  partial: false,
  saved: 1234500,
  savingsRate: 22,
  noSpendDays: 6,
  bestStreak: 3,
  closestGoal: { name: "Goa trip", pct: 64 },
};
const money = (m) => `₹${(m / 100).toLocaleString("en-IN")}`;

test("amounts are hidden unless turned on: the savings rate leads", () => {
  const off = recapShareContent(r, { title: "October cycle", money, showAmounts: false });
  assert.deepEqual(off, {
    eyebrow: "October cycle",
    big: "22%",
    label: "of what came in went to savings",
    stats: [
      ["No-spend days", "6"],
      ["Best streak", "3 days"],
      ["Closest goal", "Goa trip · 64%"],
    ],
  });
  assert.ok(!JSON.stringify(off).includes("₹"));
  const on = recapShareContent({ ...r, partial: true }, { title: "October cycle", money, showAmounts: true });
  assert.equal(on.eyebrow, "October cycle so far");
  assert.equal(on.big, "₹12,345");
  assert.equal(on.label, "saved, 22% of what came in");
});

test("no income logged: no-spend days lead, and no goal says None yet", () => {
  const c = recapShareContent(
    { ...r, savingsRate: null, noSpendDays: 1, bestStreak: 1, closestGoal: null },
    { title: "2026", money, showAmounts: false },
  );
  assert.equal(c.big, "1");
  assert.equal(c.label, "no-spend day");
  assert.deepEqual(c.stats, [
    ["Best streak", "1 day"],
    ["Closest goal", "None yet"],
  ]);
});

test("drawing stays inside the card and cuts text that doesn't fit", () => {
  const calls = [];
  const g = {
    font: "",
    fillStyle: "",
    textBaseline: "",
    fillRect: () => {},
    // 20 px per character, whatever the font.
    measureText: (t) => ({ width: t.length * 20 }),
    fillText: (t, x, y) => calls.push({ t, x, y }),
  };
  const c = recapShareContent(
    { ...r, closestGoal: { name: "A very long goal name that goes on and on", pct: 12 } },
    { title: "October cycle", money, showAmounts: false },
  );
  for (const fmt of /** @type {const} */ (["story", "square"])) {
    calls.length = 0;
    drawRecapShare(g, c, fmt, { serif: "serif", sans: "sans-serif", host: "example.app" });
    const { w, h } = SHARE_SIZE[fmt];
    for (const call of calls) {
      assert.ok(call.x >= 0 && call.x + call.t.length * 20 <= w, `${fmt}: ${call.t}`);
      assert.ok(call.y > 0 && call.y <= h, `${fmt}: ${call.t}`);
    }
    assert.ok(calls.some((x) => x.t.endsWith("…")));
    assert.equal(calls.at(-1).t, "example.app");
  }
});
