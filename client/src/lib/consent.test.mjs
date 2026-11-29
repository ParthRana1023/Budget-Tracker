import test from "node:test";
import assert from "node:assert/strict";
import {
  analyticsAllowed,
  clearPrefs,
  consentCookie,
  offlineAllowed,
  parseConsent,
  prefsAllowed,
  saveConsent,
} from "./consent.mjs";

test("parseConsent reads sf_consent; v1 keeps Preferences and Offline on; anything unknown is no choice", () => {
  assert.deepEqual(parseConsent("a=1; sf_consent=v2.a1.p0.o1.2026-11-26; b=2"), {
    analytics: true,
    prefs: false,
    offline: true,
    date: "2026-11-26",
  });
  assert.deepEqual(parseConsent("sf_consent=v1.a0.2026-11-26"), {
    analytics: false,
    prefs: true,
    offline: true,
    date: "2026-11-26",
  });
  assert.equal(parseConsent(""), null, "no cookie: no choice yet");
  assert.equal(parseConsent("sf_consent=v3.a1.2026-11-26"), null, "another version asks again");
  assert.equal(parseConsent("sf_consent=yes"), null);
  assert.equal(parseConsent("xsf_consent=v1.a1.2026-11-26"), null, "only the exact name");
});

test("analytics only with an explicit yes; Preferences and Offline unless a no", () => {
  assert.equal(analyticsAllowed("sf_consent=v2.a1.p1.o1.2026-11-26"), true);
  assert.equal(analyticsAllowed(""), false, "no choice yet: off");
  assert.equal(analyticsAllowed("sf_consent=garbage"), false);
  assert.equal(prefsAllowed(""), true, "no choice yet: the app still remembers your theme");
  assert.equal(prefsAllowed("sf_consent=v2.a0.p0.o0.2026-11-26"), false, "Essential only");
  assert.equal(offlineAllowed("sf_consent=v2.a0.p0.o0.2026-11-26"), false);
  assert.equal(offlineAllowed("sf_consent=v2.a0.p0.o1.2026-11-26"), true);
});

test("consentCookie: first-party, whole site, 180 days, Lax; Secure on https", () => {
  const all = { analytics: true, prefs: true, offline: true };
  assert.equal(
    consentCookie(all, "2026-11-26", true),
    "sf_consent=v2.a1.p1.o1.2026-11-26; Path=/; Max-Age=15552000; SameSite=Lax; Secure",
  );
  assert.deepEqual(parseConsent(consentCookie(all, "2026-11-26", true).split(";")[0]), { ...all, date: "2026-11-26" });
});

test("saveConsent writes the cookie (or clears it) and tells the page", () => {
  const doc = { cookie: "" };
  const events = [];
  const win = { location: { protocol: "https:" }, dispatchEvent: (e) => events.push(e.type) };
  saveConsent({ analytics: false, prefs: false, offline: false }, "2026-11-26", doc, win);
  assert.equal(doc.cookie, "sf_consent=v2.a0.p0.o0.2026-11-26; Path=/; Max-Age=15552000; SameSite=Lax; Secure");
  saveConsent(null, "2026-11-26", doc, win);
  assert.equal(doc.cookie, "sf_consent=; Path=/; Max-Age=0; SameSite=Lax; Secure", "withdrawn: no choice again");
  assert.deepEqual(events, ["sf-consent", "sf-consent"]);
});

test("clearPrefs removes Preferences keys only", () => {
  const data = new Map([
    ["sf-theme-d", "light"],
    ["sf-last-card:u1", "c1"],
    ["sf-a11y", "{}"],
    ["sb-x-auth-token", "t"],
  ]);
  const store = {
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => data.delete(k),
  };
  clearPrefs(store);
  assert.deepEqual([...data.keys()], ["sf-a11y", "sb-x-auth-token"]);
});
