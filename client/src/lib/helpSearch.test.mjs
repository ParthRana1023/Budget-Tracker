import { test } from "node:test";
import assert from "node:assert/strict";
import { searchHelp } from "./helpSearch.mjs";

const TOPICS = [
  { id: "a", title: "Logging spending", guides: [["Log an expense", ["Tap Log expense.", "Pick a category."]]] },
  { id: "b", title: "Bank messages", guides: [["Make a new token", ["Tap Make new token."]]] },
];

test("blank query finds nothing", () => {
  assert.deepEqual(searchHelp(TOPICS, "   "), []);
});

test("every word must match, across topic, title and steps, ignoring case", () => {
  assert.deepEqual(
    searchHelp(TOPICS, "LOGGING category").map((r) => r.title),
    ["Log an expense"],
  );
  assert.deepEqual(
    searchHelp(TOPICS, "token bank").map((r) => r.topic),
    ["Bank messages"],
  );
  assert.deepEqual(searchHelp(TOPICS, "token category"), []);
});

test("matches inside words", () => {
  assert.equal(searchHelp(TOPICS, "categ").length, 1);
});
