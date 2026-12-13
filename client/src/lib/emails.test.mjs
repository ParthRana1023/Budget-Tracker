import { test } from "node:test";
import assert from "node:assert/strict";
import {
  authEmail,
  billEmail,
  emailToken,
  EMAIL_PREFS,
  esc,
  maskEmail,
  newSignInEmail,
  pausedEmail,
  policyEmail,
  recapEmail,
  unsubscribeHeaders,
  unsubscribeLinks,
  verifyEmailToken,
  weeklyEmail,
  welcomeEmail,
} from "./emails.mjs";

const app = "https://savefirst.example";
const uid = "0b5e1c3a-1111-4222-8333-444455556666";

test("a token verifies for its own account and secret only", async () => {
  const t = await emailToken(uid, "s3cret");
  assert.equal(await verifyEmailToken(t, "s3cret"), uid);
  assert.equal(await verifyEmailToken(t, "other"), null);
  const other = await emailToken("0b5e1c3a-1111-4222-8333-444455556667", "s3cret");
  assert.equal(await verifyEmailToken(`${uid}.${other.split(".")[1]}`, "s3cret"), null);
  assert.equal(await verifyEmailToken("nonsense", "s3cret"), null);
  assert.equal(await verifyEmailToken(null, "s3cret"), null);
  assert.equal(await verifyEmailToken(t, ""), null);
});

test("email settings map to the app's three switches", () => {
  assert.deepEqual(EMAIL_PREFS, { bills: "email_notifications", weekly: "weekly_summary", recaps: "recaps" });
});

test("optional emails carry unsubscribe links and one-click headers; account emails do not", () => {
  const links = unsubscribeLinks(app, "tok.en", "weekly");
  assert.match(links.unsubscribe, /\/email-settings\?t=tok\.en&u=weekly$/);
  assert.deepEqual(unsubscribeHeaders(links), {
    "List-Unsubscribe": `<${app}/api/email/unsubscribe?t=tok.en&u=weekly>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  });
  const w = weeklyEmail({ app, links, spent: "₹1,200", count: 4 });
  assert.match(w.html, /Unsubscribe from the weekly summary/);
  assert.match(w.text, /Email settings: /);
  assert.doesNotMatch(welcomeEmail({ app }).html, /Unsubscribe/);
});

test("subjects never carry amounts", () => {
  const links = unsubscribeLinks(app, "t", "bills");
  const subjects = [
    billEmail({ app, links, name: "Rent", amount: "₹25,000", dueLabel: "1 Jan", whenLabel: "in 3 days" }).subject,
    weeklyEmail({ app, links, spent: "₹1,200", count: 4 }).subject,
    recapEmail({ app, links, label: "October", url: "/recap/x", savingsRate: 20, noSpendDays: 3, kind: "cycle" })
      .subject,
    welcomeEmail({ app }).subject,
    pausedEmail({ app, unlockUrl: `${app}/auth/unlock?t=x` }).subject,
    policyEmail({ app, dateLabel: "13 December 2026", points: ["a"] }).subject,
    newSignInEmail({ app, device: "Chrome on Windows", place: null, when: "now" }).subject,
  ];
  for (const s of subjects) assert.doesNotMatch(s, /[₹$€£]|\d{2,}/, s);
});

test("everything is escaped, and auth templates keep their placeholders", () => {
  assert.equal(esc(`<a href="x">&'`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  const links = unsubscribeLinks(app, "t", "bills");
  const b = billEmail({ app, links, name: "<script>", amount: "1", dueLabel: "d", whenLabel: "today" });
  assert.doesNotMatch(b.html, /<script>/);
  const magic = authEmail("magic", { app, url: "{{ .ConfirmationURL }}", code: "{{ .Token }}" });
  assert.match(magic.html, /\{\{ \.ConfirmationURL \}\}/);
  assert.match(magic.html, /\{\{ \.Token \}\}/);
  assert.match(magic.text, /1 hour/);
});

test("masked addresses keep the first letter and the domain", () => {
  assert.equal(maskEmail("priya@example.com"), "p•••@example.com");
  assert.equal(maskEmail("bad"), "•••");
});
