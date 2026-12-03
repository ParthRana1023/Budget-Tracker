import assert from "node:assert/strict";
import test from "node:test";

import { inOrder, moveTo, sortDay } from "./dayOrder.mjs";

const ids = (rows) => rows.map((t) => t.id);

test("sortDay: unplaced entries on top, newest first; placed ones by position", () => {
  const rows = [
    { id: "a", day_pos: 2, created_at: "2026-12-01T09:00:00Z" },
    { id: "b", day_pos: null, created_at: "2026-12-01T08:00:00Z" },
    { id: "c", day_pos: 1, created_at: "2026-12-01T10:00:00Z" },
    { id: "d", created_at: "2026-12-01T11:00:00Z" },
  ];
  assert.deepEqual(ids(sortDay(rows)), ["d", "b", "c", "a"]);
  assert.deepEqual(ids(rows), ["a", "b", "c", "d"], "input unchanged");
});

test("sortDay: ties keep the order they came in", () => {
  const rows = [{ id: "x" }, { id: "y" }, { id: "z", day_pos: 1 }, { id: "w", day_pos: 1 }];
  assert.deepEqual(ids(sortDay(rows)), ["x", "y", "z", "w"]);
});

test("moveTo: moves one id, clamps, returns the same array when nothing moves", () => {
  const o = ["a", "b", "c"];
  assert.deepEqual(moveTo(o, "a", 2), ["b", "c", "a"]);
  assert.deepEqual(moveTo(o, "c", 0), ["c", "a", "b"]);
  assert.deepEqual(moveTo(o, "b", 9), ["a", "c", "b"]);
  assert.deepEqual(moveTo(o, "b", -1), ["b", "a", "c"]);
  assert.equal(moveTo(o, "b", 1), o);
  assert.equal(moveTo(o, "nope", 0), o);
});

test("inOrder: follows the ids; rows not in them go first", () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "new" }];
  assert.deepEqual(ids(inOrder(rows, ["c", "a", "b"])), ["new", "c", "a", "b"]);
  assert.deepEqual(ids(inOrder(rows, ["gone", "b", "a"])), ["c", "new", "b", "a"]);
  assert.equal(inOrder(rows, undefined), rows);
});
