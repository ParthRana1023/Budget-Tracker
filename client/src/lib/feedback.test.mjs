import { test } from "node:test";
import assert from "node:assert/strict";
import { validateFeedback } from "./feedback.mjs";

const OK = { topic: "bug", message: "The chart is blank today.", email: "a@b.co", source: "contact" };

test("accepts a good message and trims it", () => {
  const { value } = validateFeedback({ ...OK, message: "  The chart is blank today.  ", name: " " });
  assert.equal(value.message, "The chart is blank today.");
  assert.equal(value.name, null);
  assert.equal(value.rating, null);
});

test("message must be 10 to 2000 characters after trimming", () => {
  assert.deepEqual(validateFeedback({ ...OK, message: "  too short " }), { error: "short" });
  assert.deepEqual(validateFeedback({ ...OK, message: "x".repeat(2001) }), { error: "long" });
  assert.ok(validateFeedback({ ...OK, message: "x".repeat(2000) }).value);
});

test("contact needs an email, in-app does not", () => {
  assert.deepEqual(validateFeedback({ ...OK, email: "" }), { error: "email" });
  assert.deepEqual(validateFeedback({ ...OK, email: "not-an-email" }), { error: "email" });
  assert.ok(validateFeedback({ ...OK, email: undefined, source: "in-app" }).value);
});

test("rejects unknown topic, source and bad ratings", () => {
  assert.deepEqual(validateFeedback({ ...OK, topic: "spam" }), { error: "topic" });
  assert.deepEqual(validateFeedback({ ...OK, source: "api" }), { error: "source" });
  assert.deepEqual(validateFeedback({ ...OK, rating: 6 }), { error: "rating" });
  assert.deepEqual(validateFeedback({ ...OK, rating: 2.5 }), { error: "rating" });
  assert.equal(validateFeedback({ ...OK, rating: 5 }).value.rating, 5);
});
