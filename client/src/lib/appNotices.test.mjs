import { test } from "node:test";
import assert from "node:assert/strict";
import { longDate, pickNotice, shortDate } from "./appNotices.mjs";

const base = { policy: "2026-12-13", latest: { id: "r-2026-12-13", date: "2026-12-13" }, prefs: true };

test("an account that never accepted sees the policy notice first", () => {
  assert.equal(pickNotice({ ...base, policyVersion: null, acceptedOn: null }), "policy");
  assert.equal(pickNotice({ ...base, policyVersion: "2026-11-01", acceptedOn: "2026-11-01" }), "policy");
  assert.equal(pickNotice({ ...base, policyVersion: "2026-12-12", acceptedOn: "2026-12-13" }), "policy");
});

test("accepting the version, or signing up on or after it, clears the policy notice", () => {
  assert.notEqual(pickNotice({ ...base, policyVersion: "2026-12-13", acceptedOn: "2026-11-01" }), "policy");
  assert.equal(pickNotice({ ...base, policyVersion: null, acceptedOn: "2026-12-14" }), null);
});

test("what's new shows once to older accounts that can remember it", () => {
  const old = { ...base, policyVersion: "2026-12-13", acceptedOn: "2026-12-01" };
  assert.equal(pickNotice(old), "news");
  assert.equal(pickNotice({ ...old, seenRelease: "r-2026-12-13" }), null);
  assert.equal(pickNotice({ ...old, prefs: false }), null);
});

test("a new account has no what's new to catch up on", () => {
  assert.equal(pickNotice({ ...base, policyVersion: "2026-12-13", acceptedOn: "2026-12-13" }), null);
});

test("dates read in the policy's own day, whatever the timezone", () => {
  assert.equal(shortDate("2026-12-13"), "13 Dec");
  assert.equal(longDate("2026-12-13"), "13 December 2026");
});
