import assert from "node:assert/strict";
import test from "node:test";
import { browserRejectsMeasurement, eligibleMeasurementPage, matchesMeasurementPage } from "./siteMeasurement.mjs";

const origin = "https://savefirst.example";
const now = Date.now();
const optedIn = `v1.${now - 2000}`;
const visit = {
  url: `${origin}/about`,
  origin,
  from: "",
  navigation: `${origin}/about`,
  startedAt: now - 1000,
  choice: optedIn,
  cookies: "",
  blocked: false,
};

test("only fresh signed-out public loads after the new measurement opt-in are eligible", () => {
  assert.equal(eligibleMeasurementPage(visit), visit.url);
  assert.equal(eligibleMeasurementPage({ ...visit, choice: null }), null);
  assert.equal(eligibleMeasurementPage({ ...visit, choice: null, cookies: "sf_consent=v2.a1.p1.o1.2026-12-24" }), null);
  assert.equal(eligibleMeasurementPage({ ...visit, choice: `v0.${now - 2000}` }), null);
  assert.equal(eligibleMeasurementPage({ ...visit, choice: `v1.${now - 86400001}` }), null);
  assert.equal(eligibleMeasurementPage({ ...visit, startedAt: now - 3000 }), null);
  assert.equal(eligibleMeasurementPage({ ...visit, cookies: "sb-local-auth-token.0=test" }), null);
  assert.equal(eligibleMeasurementPage({ ...visit, cookies: "sb-local-auth-token-code-verifier=test" }), null);
  assert.equal(eligibleMeasurementPage({ ...visit, blocked: true }), null);
});

test("auth, account and form routes as well as URLs with query strings or fragments are dropped", () => {
  for (const path of [
    "/login",
    "/dashboard",
    "/contact",
    "/help/bank-messages",
    "/about?q=private",
    "/about#private",
  ]) {
    const url = origin + path;
    assert.equal(eligibleMeasurementPage({ ...visit, url, navigation: url }), null, path);
    assert.equal(matchesMeasurementPage(url, visit.url), false, path);
  }
  assert.equal(eligibleMeasurementPage({ ...visit, navigation: `${origin}/faq` }), null, "client navigation");
  assert.equal(matchesMeasurementPage("/about", visit.url), true);
  assert.equal(matchesMeasurementPage(`${origin}/faq`, visit.url), false);
  assert.equal(matchesMeasurementPage("https://other.example/about", visit.url), false);
});

test("only a clean public referrer from this site can accompany a measurement", () => {
  assert.equal(eligibleMeasurementPage({ ...visit, from: `${origin}/cookies` }), visit.url);
  assert.equal(eligibleMeasurementPage({ ...visit, from: `${origin}/cookies?user=private` }), null);
  assert.equal(eligibleMeasurementPage({ ...visit, from: `${origin}/auth/callback` }), null);
  assert.equal(eligibleMeasurementPage({ ...visit, from: "https://other.example/" }), null);
  assert.equal(browserRejectsMeasurement({ globalPrivacyControl: true }), true);
  assert.equal(browserRejectsMeasurement({ doNotTrack: "1" }), true);
  assert.equal(browserRejectsMeasurement({ doNotTrack: "0" }), false);
});
