import test from "node:test";
import assert from "node:assert/strict";
import { fetchAll, PAGE } from "./fetchAll.mjs";

/** A fake query over `rows` that, like the API, serves at most PAGE rows a request. */
const fake = (rows, failAt = -1) => {
  const ranges = [];
  const query = () => ({
    range: async (from, to) => {
      ranges.push([from, to]);
      if (from === failAt) return { data: null, error: { message: "boom" } };
      return { data: rows.slice(from, Math.min(to + 1, from + PAGE)), error: null };
    },
  });
  return { query, ranges };
};

test("fetchAll reads past the 1000-row limit, page by page", async () => {
  const rows = Array.from({ length: PAGE + 5 }, (_, i) => ({ id: i }));
  const { query, ranges } = fake(rows);
  const { data, error } = await fetchAll(query);
  assert.equal(error, null);
  assert.equal(data.length, PAGE + 5);
  assert.deepEqual(ranges, [
    [0, PAGE - 1],
    [PAGE, 2 * PAGE - 1],
  ]);
});

test("fetchAll stops after an exact page with one empty request", async () => {
  const { query, ranges } = fake(Array.from({ length: PAGE }, (_, i) => ({ id: i })));
  assert.equal((await fetchAll(query)).data.length, PAGE);
  assert.equal(ranges.length, 2);
});

test("fetchAll returns the error and no rows when a page fails", async () => {
  const { query } = fake(
    Array.from({ length: PAGE + 5 }, (_, i) => ({ id: i })),
    PAGE,
  );
  const { data, error } = await fetchAll(query);
  assert.deepEqual(data, []);
  assert.equal(error.message, "boom");
});
