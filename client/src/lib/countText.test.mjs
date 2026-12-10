import { test } from "node:test";
import assert from "node:assert/strict";
import { countable, countText } from "./countText.mjs";

test("keeps Indian grouping, prefix and sign while counting", () => {
  assert.equal(countText("₹1,20,000", 0.5), "₹60,000");
  assert.equal(countText("−₹3,40,500", 1), "−₹3,40,500");
  assert.equal(countText("₹1,20,000", 0), "₹0");
});

test("keeps decimals and suffixes", () => {
  assert.equal(countText("₹12.50L", 0.5), "₹6.25L");
  assert.equal(countText("45%", 0.2), "9%");
  assert.equal(countText("€1.234,50", 0.5), "€617,25");
});

test("Western grouping and short values", () => {
  assert.equal(countText("$120,000", 0.25), "$30,000");
  assert.equal(countText("₹9", 0.5), "₹5");
});

test("only figures with a currency symbol or % count", () => {
  assert.equal(countable("₹1,200"), true);
  assert.equal(countable("38%"), true);
  assert.equal(countable("3 of 14"), false);
  assert.equal(countable("Nothing owed"), false);
});
