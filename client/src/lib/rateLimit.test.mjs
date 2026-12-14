import { test } from "node:test";
import assert from "node:assert/strict";
import { overLimit } from "./rateLimit.mjs";

test("overLimit: the 11th hit inside a minute is over 10, and a new minute starts fresh", () => {
  const hits = new Map();
  for (let i = 0; i < 10; i++) assert.equal(overLimit(hits, "ip", 10, 1_000 + i), false);
  assert.equal(overLimit(hits, "ip", 10, 30_000), true);
  assert.equal(overLimit(hits, "other", 10, 30_000), false, "each key counts on its own");
  assert.equal(overLimit(hits, "ip", 10, 61_000), false);
});
