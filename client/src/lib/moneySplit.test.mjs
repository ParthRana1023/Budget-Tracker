import assert from "node:assert/strict";
import test from "node:test";

import { check, exact, fromRule, init, last, plan, rebalance, remember, revive, toRule } from "./moneySplit.mjs";
import { setCurrency } from "./money.mjs";

setCurrency("INR");
const R = 100; // paise per rupee

test("one place, a goal, or nothing", () => {
  assert.deepEqual(plan(init("savings"), 500 * R), { savings: 500 * R });
  assert.deepEqual(plan(init("goal", [], { goal: "a" }), 500 * R), { "g:a": 500 * R });
  assert.deepEqual(plan(init("goal"), 500 * R), {}, "no goal picked");
  assert.deepEqual(plan(init("savings"), 0), {});
});

test("equally and by ratio: the last place takes the rounding", () => {
  const eq = plan(init("split", ["savings", "safe", "g:a"]), 100 * R + 1);
  assert.deepEqual(eq, { savings: 3334, safe: 3334, "g:a": 3333 });
  const ratio = plan(
    init("split", ["savings", "safe"], { smode: "ratio", ratios: { savings: "1.5", safe: "" } }),
    1000,
  );
  assert.deepEqual(ratio, { savings: 1000, safe: 0 }, "an empty ratio is 0 parts");
  const def = plan(init("split", ["savings", "safe"], { smode: "ratio", ratios: { savings: "3" } }), 1000);
  assert.deepEqual(def, { savings: 750, safe: 250 }, "a missing ratio is 1 part");
});

test("custom amounts: typing locks a row; the rest share what's left", () => {
  let v = init("split", ["savings", "safe", "g:a"], { smode: "custom" });
  v = rebalance(v, 1000 * R);
  assert.deepEqual(v.vals, { savings: "333.33", safe: "333.33", "g:a": "333.34" });
  v = rebalance(v, 1000 * R, "savings", "400");
  assert.deepEqual(v.locked, ["savings"]);
  assert.deepEqual(v.vals, { savings: "400", safe: "300", "g:a": "300" });
  v = rebalance(v, 1000 * R, "safe", "100");
  assert.equal(v.vals["g:a"], "500");
  // All three set by you: only the one just typed stays so.
  v = rebalance(v, 1000 * R, "g:a", "450");
  assert.deepEqual(v.locked, ["g:a"]);
  assert.deepEqual(v.vals, { savings: "275", safe: "275", "g:a": "450" });
  // A new total re-spreads the unlocked rows.
  v = rebalance(v, 2000 * R);
  assert.deepEqual(v.vals, { savings: "775", safe: "775", "g:a": "450" });
  assert.deepEqual(plan(v, 2000 * R), { savings: 77500, safe: 77500, "g:a": 45000 });
});

test("check: what blocks saving", () => {
  assert.equal(check(init("goal"), 100 * R), "Pick a goal for it.");
  assert.match(check(init("split", ["savings"]), 100 * R), /^Pick at least two places/);
  const off = init("split", ["savings", "safe"], { smode: "custom", vals: { savings: "50", safe: "40" } });
  assert.equal(check(off, 100 * R), "The amounts add up to ₹90, not ₹100.");
  const near = init("split", ["savings", "safe"], { smode: "custom", vals: { savings: "50", safe: "49.5" } });
  assert.equal(check(near, 100 * R), "", "within ₹1");
  assert.deepEqual(exact(near, 100 * R), { savings: 5000, safe: 5000 }, "the gap goes on the last place");
  assert.equal(check(init("goal"), 0), "", "nothing to place");
});

test("remembered: custom comes back as equally; gone goals drop", () => {
  const store = new Map();
  globalThis.localStorage = /** @type {any} */ ({
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
  });
  // remember() writes only with Preferences allowed (setPref).
  globalThis.document = /** @type {any} */ ({ cookie: "sf_consent=v2.a0.p0.o0.2026-12-13" });
  remember("interest", init("split", ["savings", "g:a"]));
  assert.equal(store.size, 0, "nothing stored without Preferences");
  globalThis.document = /** @type {any} */ ({ cookie: "sf_consent=v2.a0.p1.o0.2026-12-13" });
  remember(
    "interest",
    init("split", ["savings", "g:a", "g:b"], { smode: "custom", vals: { savings: "1" }, locked: ["savings"] }),
  );
  const back = last("interest");
  assert.equal(back?.smode, "equal");
  assert.deepEqual(back?.vals, {});
  const fb = init("savings");
  assert.deepEqual(revive(back, new Set(["a"]), fb).dests, ["savings", "g:a"]);
  assert.equal(revive(back, new Set(), fb), fb, "fewer than two places left");
  assert.equal(revive(init("goal", [], { goal: "x" }), new Set(["a"]), fb), fb);
  assert.equal(last("other"), null);
  delete globalThis.localStorage;
  delete globalThis.document;
});

test("leftover rule: amounts -> shares adding up to 10000, and back", () => {
  assert.deepEqual(toRule({ carry: 1000 }), { carry: 10000, savings: 0, goals: [] });
  const r = toRule({ carry: 2000, savings: 1000, "g:a": 1000 });
  assert.deepEqual(r, { carry: 5000, savings: 2500, goals: [{ goal_id: "a", share: 2500 }] });
  const thirds = toRule({ carry: 1, savings: 1, "g:a": 1 });
  assert.equal(thirds.carry + thirds.savings + thirds.goals.reduce((s, g) => s + g.share, 0), 10000);
  // A goal too small for a basis point gives it to savings.
  const tiny = toRule({ carry: 10_000_000, "g:a": 1 });
  assert.deepEqual(tiny, { carry: 10000, savings: 0, goals: [] });

  assert.deepEqual(fromRule({ carry: 10000, savings: 0, goals: [] }, new Set()), init("carry"));
  assert.deepEqual(fromRule({ carry: 0, savings: 10000, goals: [] }, new Set()), init("savings"));
  assert.deepEqual(
    fromRule({ goals: [{ goal_id: "a", share: 10000 }] }, new Set(["a"])),
    init("goal", [], { goal: "a" }),
  );
  const back = fromRule(r, new Set(["a"]));
  assert.equal(back.mode, "split");
  assert.equal(back.smode, "ratio");
  assert.deepEqual(back.ratios, { carry: "2", savings: "1", "g:a": "1" });
  assert.deepEqual(toRule(plan(back, 4000)), r, "round trip");
  // A goal that can't take money now: its share goes to savings.
  assert.deepEqual(fromRule({ carry: 5000, savings: 0, goals: [{ goal_id: "gone", share: 5000 }] }, new Set()).ratios, {
    carry: "1",
    savings: "1",
  });
});
