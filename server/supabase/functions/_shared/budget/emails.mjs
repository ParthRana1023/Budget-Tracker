// Every email SaveFirst sends itself (design handoff v11, Emails): one light, 600 px shell built
// from tables and inline styles so Gmail, Outlook and Apple Mail show it the same, plus a plain
// text copy. Used by the Next app (welcome, new sign-in, sign-in paused), the hourly job (bills,
// shared bills, weekly, recaps, policy; copied there by sync-shared.mjs) and
// client/scripts/build-auth-emails.mjs (Supabase's confirm, sign-in link and reset templates).
// Subjects never carry amounts: they show on lock screens. Only optional emails (bills, weekly,
// recaps) have an unsubscribe link; account and security emails always send.

const C = {
  page: "#ecece6",
  card: "#fbfbf8",
  line: "#dcdcd4",
  line2: "#c6c6bd",
  ink: "#0b0b0c",
  ink2: "#3a3a38",
  muted: "#62625d",
  lime: "#c6f432",
  limeText: "#3d5200",
  codeBg: "#f3f3ee",
};
const SANS = "'Hanken Grotesk',Helvetica,Arial,sans-serif";
const SERIF = "'Instrument Serif',Georgia,'Times New Roman',serif";

/** @param {unknown} s */
export const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const SEC_WHY = "You’re getting this because someone used your email to sign in or sign up for SaveFirst.";
const ACCT_WHY = "You’re getting this because you have a SaveFirst account. Account emails can’t be turned off.";

/**
 * @typedef {{ label: string, href: string }} Link
 * @typedef {{ subject: string, preheader: string, title: string, em: string, paras: string[],
 *   list?: string[], code?: string, rows?: Array<[string, string]>, cta?: Link, note?: string,
 *   why: string, app: string, optional?: { settings: string, unsubscribe: string, name: string } }} EmailParts
 * @typedef {{ subject: string, html: string, text: string }} Email
 */

/** Renders the shell. Every string is escaped. @param {EmailParts} e @returns {Email} */
export function renderEmail(e) {
  const p = (html, extra = "") => `<p style="margin:0 0 18px;${extra}">${html}</p>`;
  const blocks = [];
  blocks.push(
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 8px"><tr>` +
      `<td style="width:14px;height:14px;background:${C.lime};border-radius:4px;font-size:0;line-height:0">&nbsp;</td>` +
      `<td style="padding-left:8px;font-family:${SERIF};font-size:24px;line-height:1;color:${C.ink}">save<span style="font-family:${SANS};font-weight:700;font-size:21px;letter-spacing:-0.035em;color:${C.limeText}">first</span></td>` +
      `</tr></table>`,
  );
  blocks.push(
    `<h1 style="margin:6px 0 18px;font-family:${SERIF};font-weight:400;font-size:40px;line-height:1.02;letter-spacing:-0.01em;color:${C.ink}">${esc(e.title)} <em style="color:${C.limeText}">${esc(e.em)}</em></h1>`,
  );
  for (const para of e.paras) blocks.push(p(esc(para)));
  if (e.list?.length)
    blocks.push(
      `<ul style="margin:0 0 18px;padding:0 0 0 20px">${e.list.map((li) => `<li style="margin:0 0 6px">${esc(li)}</li>`).join("")}</ul>`,
    );
  if (e.code)
    blocks.push(
      `<div style="margin:0 0 18px;display:inline-block;padding:12px 18px;border:1px solid ${C.line2};border-radius:12px;background:${C.codeBg};font-family:${SERIF};font-size:36px;line-height:1.1;letter-spacing:.18em;color:${C.ink}">${esc(e.code)}</div>`,
    );
  if (e.rows?.length)
    blocks.push(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;border-top:1px solid ${C.line2};font-size:14px">` +
        e.rows
          .map(
            ([k, v]) =>
              `<tr><td style="width:140px;padding:10px 16px 10px 0;border-bottom:1px solid ${C.line};color:${C.muted};vertical-align:top">${esc(k)}</td>` +
              `<td style="padding:10px 0;border-bottom:1px solid ${C.line};color:${C.ink};font-weight:600">${esc(v)}</td></tr>`,
          )
          .join("") +
        `</table>`,
    );
  if (e.cta)
    blocks.push(
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px"><tr><td style="border-radius:999px;background:${C.lime}">` +
        `<a href="${esc(e.cta.href)}" style="display:inline-block;padding:15px 26px;font-family:${SANS};font-size:15px;font-weight:700;line-height:20px;color:${C.ink};text-decoration:none;border-radius:999px">${esc(e.cta.label)}</a>` +
        `</td></tr></table>`,
    );
  if (e.note)
    blocks.push(
      `<p style="margin:0;padding-top:16px;border-top:1px solid ${C.line};font-size:14px;color:${C.muted}">${esc(e.note)}</p>`,
    );

  const links = [
    { label: "Help", href: `${e.app}/help` },
    { label: "Privacy", href: `${e.app}/privacy` },
    ...(e.optional
      ? [
          { label: "Email settings", href: e.optional.settings },
          { label: `Unsubscribe from ${e.optional.name}`, href: e.optional.unsubscribe },
        ]
      : []),
  ];
  const footer =
    `<p style="margin:0 0 6px">${esc(e.why)}</p>` +
    `<p style="margin:0 0 6px">${links.map((l) => `<a href="${esc(l.href)}" style="color:${C.muted}">${esc(l.label)}</a>`).join(" &nbsp;·&nbsp; ")}</p>` +
    `<p style="margin:0">SaveFirst</p>`;

  const html =
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(e.subject)}</title></head>` +
    `<body style="margin:0;padding:0;background:${C.page}">` +
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(e.preheader)}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page}"><tr><td align="center" style="padding:32px 20px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">` +
    `<tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:16px;padding:36px;font-family:${SANS};font-size:16px;line-height:1.6;color:${C.ink2}">${blocks.join("")}</td></tr>` +
    `<tr><td style="padding:20px 8px 0;font-family:${SANS};font-size:12px;line-height:1.5;color:${C.muted}">${footer}</td></tr>` +
    `</table></td></tr></table></body></html>`;

  const text = [
    `${e.title} ${e.em}`,
    "",
    ...e.paras.flatMap((x) => [x, ""]),
    ...(e.list?.length ? [...e.list.map((li) => `- ${li}`), ""] : []),
    ...(e.code ? [e.code, ""] : []),
    ...(e.rows?.length ? [...e.rows.map(([k, v]) => `${k}: ${v}`), ""] : []),
    ...(e.cta ? [`${e.cta.label}: ${e.cta.href}`, ""] : []),
    ...(e.note ? [e.note, ""] : []),
    "--",
    e.why,
    ...links.map((l) => `${l.label}: ${l.href}`),
  ].join("\n");

  return { subject: e.subject, html, text };
}

// ---------------------------------------------------------------- account and security

/** E4, after onboarding. @param {{ app: string }} o */
export const welcomeEmail = ({ app }) =>
  renderEmail({
    app,
    subject: "Your first cycle has started",
    preheader: "Savings are set aside. Here’s what to do this week.",
    title: "Welcome to",
    em: "SaveFirst.",
    paras: [
      "Your plan is set. Savings came out first, and everything you spend this cycle comes from what’s left.",
      "Three things worth doing this week:",
    ],
    list: [
      "Log what you spend. It takes three taps.",
      "Add SaveFirst to your phone’s home screen.",
      "Set up bank messages, so drafts appear on their own.",
    ],
    cta: { label: "Open your dashboard", href: `${app}/dashboard` },
    note: "Questions? Write to us from the Contact page and a person will answer.",
    why: ACCT_WHY,
  });

/**
 * E5, a sign-in from a device not in the account's history.
 * @param {{ app: string, device: string, place: string | null, when: string }} o
 */
export const newSignInEmail = ({ app, device, place, when }) =>
  renderEmail({
    app,
    subject: "New sign-in to your SaveFirst account",
    preheader: place ? `${device}, near ${place}.` : `${device}.`,
    title: "Was this",
    em: "you?",
    paras: ["Your account was just signed in to from a device we haven’t seen before."],
    rows: [
      ["Device", device],
      ...(place ? [/** @type {[string, string]} */ (["Place", `${place} (approximate)`])] : []),
      ["When", when],
    ],
    cta: { label: "This wasn’t me", href: `${app}/forgot-password` },
    note: "If it was you, there’s nothing to do. If not, reset your password now, then check Settings › Security for devices you don’t know.",
    why: ACCT_WHY,
  });

/** E6, when sign-in is paused (/api/auth/sign-in). @param {{ app: string, unlockUrl: string }} o */
export const pausedEmail = ({ app, unlockUrl }) =>
  renderEmail({
    app,
    subject: "Sign-in to your SaveFirst account is paused",
    preheader: "Unlock it with the link inside.",
    title: "We paused",
    em: "sign-in.",
    paras: [
      "There were several failed attempts to sign in to your account, so we paused sign-in to keep it safe. Your data hasn’t been touched.",
    ],
    cta: { label: "Unlock and set a new password", href: unlockUrl },
    note: "The link works for 1 hour. If you were the one trying, this is the quickest way back in. Otherwise sign-in reopens by itself after 24 hours.",
    why: ACCT_WHY,
  });

/**
 * E7, once per account when the policy date moves on (hourly job).
 * @param {{ app: string, dateLabel: string, points: string[] }} o
 */
export const policyEmail = ({ app, dateLabel, points }) =>
  renderEmail({
    app,
    subject: "We’ve updated our Privacy policy",
    preheader: `What changes on ${dateLabel}.`,
    title: "Changes to our",
    em: "Privacy policy.",
    paras: [`These changes apply from ${dateLabel}:`],
    list: points,
    cta: { label: "Read the policy", href: `${app}/privacy` },
    note: "You don’t need to do anything. If you don’t agree, you can download your data and delete your account in Settings.",
    why: ACCT_WHY,
  });

/**
 * Supabase auth emails (D2, D3): Go template placeholders go in as text, e.g. "{{ .Token }}".
 * @param {"confirm" | "magic" | "recovery"} kind @param {{ app: string, url: string, code: string }} o
 */
export function authEmail(kind, { app, url, code }) {
  if (kind === "confirm")
    return renderEmail({
      app,
      subject: "Confirm your email for SaveFirst",
      preheader: "Your code works for 1 hour.",
      title: "Confirm it’s",
      em: "you.",
      paras: ["Enter this code in SaveFirst, or tap the button below. Both work for 1 hour."],
      code,
      cta: { label: "Confirm email", href: url },
      note: "Didn’t sign up? You can ignore this email. No account is created until it’s confirmed.",
      why: SEC_WHY,
    });
  if (kind === "magic")
    return renderEmail({
      app,
      subject: "Your SaveFirst sign-in link",
      preheader: "Tap to sign in, or use the 6-digit code.",
      title: "Sign in to",
      em: "SaveFirst.",
      paras: ["Tap the button on this device, or enter the code on the one you started on. Both work for 1 hour."],
      code,
      cta: { label: "Sign in", href: url },
      note: "If this wasn’t you, ignore this email. Nobody can sign in without it.",
      why: SEC_WHY,
    });
  return renderEmail({
    app,
    subject: "Reset your SaveFirst password",
    preheader: "The link works for 1 hour.",
    title: "Choose a",
    em: "new password.",
    paras: ["The link works once, for 1 hour. You’ll be signed in on the device you use it on."],
    cta: { label: "Set a new password", href: url },
    note: "Didn’t ask for this? Your password hasn’t changed and you can ignore this email.",
    why: SEC_WHY,
  });
}

// ---------------------------------------------------------------- optional (can be turned off)

/** Email settings key -> user_settings column (decision D1: the app's three channels). */
export const EMAIL_PREFS = /** @type {const} */ ({
  bills: "email_notifications",
  weekly: "weekly_summary",
  recaps: "recaps",
});
/** @typedef {keyof typeof EMAIL_PREFS} EmailPref */
/** { bills, weekly, recaps } from a user_settings row. @param {Record<string, boolean>} row */
export const emailPrefsOf = (row) =>
  /** @type {Record<EmailPref, boolean>} */ (
    Object.fromEntries(Object.entries(EMAIL_PREFS).map(([k, col]) => [k, row[col] === true]))
  );
export const EMAIL_PREF_NAMES = { bills: "bill reminders", weekly: "the weekly summary", recaps: "recap emails" };

/**
 * Links an optional email carries: the settings page, the one-tap unsubscribe page, and the
 * address for List-Unsubscribe one-click (RFC 8058).
 * @param {string} app @param {string} token from emailToken @param {EmailPref} pref
 */
export const unsubscribeLinks = (app, token, pref) => ({
  settings: `${app}/email-settings?t=${encodeURIComponent(token)}`,
  unsubscribe: `${app}/email-settings?t=${encodeURIComponent(token)}&u=${pref}`,
  oneClick: `${app}/api/email/unsubscribe?t=${encodeURIComponent(token)}&u=${pref}`,
});

/** Headers for an optional email. @param {{ oneClick: string }} links */
export const unsubscribeHeaders = (links) => ({
  "List-Unsubscribe": `<${links.oneClick}>`,
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
});

/** @param {ReturnType<typeof unsubscribeLinks>} l @param {EmailPref} pref */
const optional = (l, pref) => ({ settings: l.settings, unsubscribe: l.unsubscribe, name: EMAIL_PREF_NAMES[pref] });

/**
 * A fixed bill coming up. @param {{ app: string, links: ReturnType<typeof unsubscribeLinks>,
 *   name: string, amount: string, dueLabel: string, whenLabel: string }} o
 */
export const billEmail = ({ app, links, name, amount, dueLabel, whenLabel }) =>
  renderEmail({
    app,
    subject: `${name} is due ${whenLabel}`,
    preheader: "Record it on your dashboard once it’s paid.",
    title: `${name} is due`,
    em: `${whenLabel}.`,
    paras: ["Record it on your dashboard once it’s paid, so safe to spend stays right."],
    rows: [
      ["Amount", amount],
      ["Due", dueLabel],
    ],
    cta: { label: "Open your dashboard", href: `${app}/dashboard` },
    why: "You’re getting this because bill reminder emails are on.",
    optional: optional(links, "bills"),
  });

/**
 * A shared bill still open (v8 late reminders, same switch as bills). The title names people, not
 * amounts. @param {{ app: string, links: ReturnType<typeof unsubscribeLinks>, title: string, body: string, url: string }} o
 */
export const lateEmail = ({ app, links, title, body, url }) =>
  renderEmail({
    app,
    subject: "A shared bill is still open",
    preheader: title,
    title: "Still",
    em: "open.",
    paras: [title, body],
    cta: { label: "Settle up", href: `${app}${url}` },
    why: "You’re getting this because bill reminder emails are on.",
    optional: optional(links, "bills"),
  });

/**
 * Monday's summary. @param {{ app: string, links: ReturnType<typeof unsubscribeLinks>, spent: string,
 *   count: number }} o
 */
export const weeklyEmail = ({ app, links, spent, count }) =>
  renderEmail({
    app,
    subject: "Your week in SaveFirst",
    preheader: "How last week went.",
    title: "Your week,",
    em: "in brief.",
    paras: ["Here’s how last week went. Savings were set aside before any of it."],
    rows: [
      ["Spent", spent],
      ["Entries", String(count)],
    ],
    cta: { label: "See the details", href: `${app}/dashboard?view=reports` },
    why: "You’re getting this because the weekly summary is on.",
    optional: optional(links, "weekly"),
  });

/**
 * E8, a recap is ready. @param {{ app: string, links: ReturnType<typeof unsubscribeLinks>, label: string,
 *   url: string, savingsRate: number | null, noSpendDays: number, kind: "cycle" | "year" }} o
 */
export const recapEmail = ({ app, links, label, url, savingsRate, noSpendDays, kind }) =>
  renderEmail({
    app,
    subject: `Your ${label} recap is ready`,
    preheader: "Ten cards on how it went.",
    title: `${label},`,
    em: "in ten cards.",
    paras: [`Your ${label} ${kind === "year" ? "year" : "cycle"} has closed. Here are the headlines.`],
    rows: [
      ...(savingsRate != null ? [/** @type {[string, string]} */ (["Saved", `${savingsRate}% of what came in`])] : []),
      ["No-spend days", String(noSpendDays)],
    ],
    cta: { label: "Open your recap", href: `${app}${url}` },
    why: "You’re getting this because recap emails are on.",
    optional: optional(links, "recaps"),
  });

// ---------------------------------------------------------------- email settings tokens

const enc = new TextEncoder();
const b64url = (/** @type {ArrayBuffer} */ buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const fromB64url = (/** @type {string} */ s) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) =>
    c.charCodeAt(0),
  );
const hmacKey = (/** @type {string} */ secret) =>
  crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

/**
 * A link token for one account's email settings: "<user id>.<HMAC>", signed with
 * EMAIL_TOKEN_SECRET. It only opens the email settings, so it never expires.
 * @param {string} userId @param {string} secret
 */
export async function emailToken(userId, secret) {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(`email-settings:${userId}`));
  return `${userId}.${b64url(sig)}`;
}

/** The user id a token was made for, or null. @param {string | null | undefined} token @param {string} secret */
export async function verifyEmailToken(token, secret) {
  const m = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{20,})$/.exec(token ?? "");
  if (!m || !secret) return null;
  try {
    const ok = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret),
      fromB64url(m[2]),
      enc.encode(`email-settings:${m[1]}`),
    );
    return ok ? m[1] : null;
  } catch {
    return null;
  }
}

/** "p•••@example.com". @param {string} email */
export const maskEmail = (email) => {
  const [name, domain] = email.split("@");
  return domain ? `${name.slice(0, 1)}•••@${domain}` : "•••";
};
