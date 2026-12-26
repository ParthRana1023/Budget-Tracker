// Settings and Account helpers (design handoff v2, Settings.dc.html).
// Amounts are paise; dates are local 'YYYY-MM-DD'.

import { addDaysStr } from "./cycle.mjs";
import { cycleFor, parseLocalDate, toLocalDateString } from "./periods.mjs";
import { transactionsToCsv } from "./csvExport.mjs";
import { baseCurrency } from "./money.mjs";
import { fetchAll } from "./fetchAll.mjs";

/** @typedef {import("./periods.mjs").PayDayEntry} PayDayEntry */
/** @typedef {import("./periods.mjs").PlanChange} PlanChange */
/** @typedef {"salary" | "payday" | "save_pct" | "currency" | "save_amt"} PlanField */

/** 1 -> "1st", 22 -> "22nd". @param {number} d */
export const ordinal = (d) =>
  d + (d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th");
/** Pay day for a sentence: "25th", or "last day" for 31. @param {number} d */
export const payDayLabel = (d) => (d === 31 ? "last day" : ordinal(d));
/** Payday select (Settings, Onboarding): bare ordinals 1st…28th, then the last day (31); "Day of the month" is in the label (handoff v4). */
export const PAYDAY_OPTIONS = [
  ...Array.from({ length: 28 }, (_, i) => ({ value: i + 1, label: ordinal(i + 1) })),
  { value: 31, label: "Last day" },
];

/** user_settings with its plan history (Dashboard, Settings). */
export const SETTINGS_SELECT =
  "*, plan_changes(field, from_value, to_value, from_text, to_text, applies, effective_from, superseded_at, created_at)";

/**
 * Start date of the cycle after the one containing `today`: when a new pay day takes effect.
 * @param {PayDayEntry[]} schedule @param {string} today
 */
export const nextCycleStart = (schedule, today) => addDaysStr(cycleFor(parseLocalDate(today), schedule).endStr, 1);

/**
 * The pay day in force today, and a change waiting for the next cycle, if any.
 * @param {PayDayEntry[]} schedule @param {string} today
 * @returns {{ current: number, pending: { payDay: number, from: string } | null }}
 */
export function payDayStatus(schedule, today) {
  let current = schedule.find((e) => !e.from)?.payDay ?? 1;
  /** @type {{ payDay: number, from: string } | null} */
  let pending = null;
  for (const e of [...schedule].filter((e) => e.from).sort((a, b) => (String(a.from) < String(b.from) ? -1 : 1))) {
    const from = /** @type {string} */ (e.from);
    if (from <= today) current = e.payDay;
    else if (!pending) pending = { payDay: e.payDay, from };
  }
  return { current, pending };
}

/**
 * Start date of the cycle containing `today`: where a "This cycle" plan change applies from.
 * @param {PayDayEntry[]} schedule @param {string} today
 */
export const thisCycleStart = (schedule, today) => cycleFor(parseLocalDate(today), schedule).startStr;

/**
 * Save preferences and profile fields (they save on their own). Only the keys passed change;
 * null clears name, photo or theme.
 * @param {any} supabase
 * @param {{ theme?: "dark" | "light" | "system" | null, display_name?: string | null, avatar_url?: string | null,
 *   number_format?: "indian" | "international" | "european", week_start?: 0 | 1 }} changes
 * @returns {Promise<{ error: any }>}
 */
export const savePreferences = (supabase, changes) => supabase.rpc("update_preferences", { p_changes: changes });

/**
 * Settings › Credit cards (lib/cards.mjs): add a card (no `id`) or edit one. Returns the card's id.
 * Errors use the handoff's copy for a missing or duplicate name.
 * @param {any} supabase
 * @param {{ id?: string, name: string, statementDay: number, dueDay: number, opening?: number, reminders?: boolean,
 *   reminderDay?: number | null }} card
 *   days 1-28 or 31 (last day); opening in minor units of the base currency
 * @returns {Promise<{ id: string | null, error: any }>}
 */
export async function saveCard(supabase, card) {
  const name = card.name.trim();
  if (!name) return { id: null, error: { message: "Give the card a name so you can tell it apart." } };
  const row = {
    name,
    statement_day: card.statementDay,
    due_day: card.dueDay,
    opening_balance: card.opening ?? 0,
    reminders: card.reminders ?? true,
    ...(card.reminderDay !== undefined && { reminder_day: card.reminderDay }),
  };
  const table = supabase.from("credit_cards");
  const { data, error } = await (card.id ? table.update(row).eq("id", card.id) : table.insert(row))
    .select("id")
    .single();
  if (error?.code === "23505")
    return { id: null, error: { ...error, message: "You already have a card with this name." } };
  return { id: data?.id ?? null, error };
}

/**
 * Remove a card: archived, so its purchases and payments stay in history but it's no longer
 * tracked as owed.
 * @param {any} supabase @param {string} id @returns {Promise<{ error: any }>}
 */
export const archiveCard = (supabase, id) =>
  supabase.from("credit_cards").update({ archived_at: new Date().toISOString() }).eq("id", id);

/**
 * "Apply from when?": save salary, payday and save first together, from this cycle or the
 * next one. Leave a field out to keep it. The database records each change in the plan history.
 * @param {any} supabase
 * @param {{ salary?: number, payday?: number, savePct?: number, saveMode?: "pct" | "amt", saveAmt?: number }} changes
 *   salary and saveAmt in minor units; payday 1-28 or 31; saveMode "amt" saves saveAmt first, "pct" savePct of salary
 * @param {"now" | "next"} applies
 * @param {PayDayEntry[]} schedule @param {string} today
 * @returns {Promise<{ error: any }>}
 */
export function applyPlan(supabase, changes, applies, schedule, today) {
  return supabase.rpc("update_plan", {
    p_salary: changes.salary ?? null,
    p_payday: changes.payday ?? null,
    p_save_pct: changes.savePct ?? null,
    p_save_mode: changes.saveMode ?? null,
    p_save_amt: changes.saveMode === "amt" ? (changes.saveAmt ?? null) : null,
    p_applies: applies,
    p_effective_from: applies === "now" ? thisCycleStart(schedule, today) : nextCycleStart(schedule, today),
  });
}

/** Undo in the "Plan updated" toast: takes back the latest applyPlan. @param {any} supabase */
export const undoPlan = (supabase) => supabase.rpc("undo_plan_change");

/**
 * The cycle a new pay day would give, applied this cycle or from the next one, for the
 * "Apply from when?" preview. Entries never move: "This cycle" keeps today's cycle start and
 * ends it the day before the first new payday (lib/periods.mjs).
 * @param {PayDayEntry[]} schedule @param {string} today @param {number} payDay 1-28 or 31
 * @returns {{ now: { startStr: string, endStr: string }, next: { startStr: string, endStr: string } }}
 */
export function payDayPreview(schedule, today, payDay) {
  const nowFrom = thisCycleStart(schedule, today),
    nextFrom = nextCycleStart(schedule, today);
  const now = cycleFor(parseLocalDate(today), [...schedule, { payDay, from: nowFrom, applies: "now", madeOn: today }]);
  const next = cycleFor(parseLocalDate(nextFrom), [...schedule, { payDay, from: nextFrom, applies: "next" }]);
  return {
    now: { startStr: now.startStr, endStr: now.endStr },
    next: { startStr: next.startStr, endStr: next.endStr },
  };
}

/**
 * Plan changes chosen for a later cycle that haven't started yet, by field ("Starts 1 Dec").
 * @param {{ plan_changes?: PlanChange[] | null } | null} settings @param {string} today
 * @returns {Partial<Record<PlanField, string>>} field -> effective_from
 */
export function pendingPlan(settings, today) {
  /** @type {Partial<Record<PlanField, string>>} */
  const out = {};
  for (const r of settings?.plan_changes ?? [])
    if (r.applies === "next" && !r.superseded_at && r.effective_from > today) out[r.field] = r.effective_from;
  return out;
}

/**
 * Plan history rows, newest first. The onboarding ("start") rows become one "created" row.
 * `date` is the day the change was made.
 * @param {{ plan_changes?: PlanChange[] | null } | null} settings
 * @returns {{ key: string, date: string, field: PlanField | "created", from: number | null, to: number | null,
 *   fromText: string | null, toText: string | null, applies: "start" | "now" | "next", superseded: boolean }[]}
 */
export function planHistory(settings) {
  const rows = settings?.plan_changes ?? [];
  const made = (/** @type {PlanChange} */ r) =>
    r.created_at ? toLocalDateString(new Date(r.created_at)) : r.effective_from;
  const start = rows.filter((r) => r.applies === "start");
  const changes = rows
    .filter((r) => r.applies !== "start")
    .map((r, i) => ({
      key: `${r.created_at ?? r.effective_from}-${r.field}-${i}`,
      at: r.created_at ?? r.effective_from,
      date: made(r),
      field: /** @type {PlanField} */ (r.field),
      from: r.from_value ?? null,
      to: r.to_value ?? null,
      // Currency rows (and the salary row a base switch writes): the currencies on each side.
      fromText: r.from_text ?? null,
      toText: r.to_text ?? null,
      applies: /** @type {"now" | "next"} */ (r.applies),
      superseded: !!r.superseded_at,
    }))
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .map(({ at, ...r }) => r);
  if (!start.length) return changes;
  const first = start.reduce((a, b) =>
    String(a.created_at ?? a.effective_from) < String(b.created_at ?? b.effective_from) ? a : b,
  );
  return [
    ...changes,
    {
      key: "created",
      date: made(first),
      field: "created",
      from: null,
      to: null,
      fromText: null,
      toText: null,
      applies: "start",
      superseded: false,
    },
  ];
}

// ---------------------------------------------------------------- profile photo

export const AVATAR_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

/** What's wrong with a chosen photo, or null. @param {{ type: string, size: number }} file */
export const avatarProblem = (file) =>
  !AVATAR_TYPES.includes(file.type)
    ? "Choose a PNG, JPG or WebP image."
    : file.size > AVATAR_MAX_BYTES
      ? "That photo is over 2 MB. Choose a smaller one."
      : null;

/**
 * Remove the user's photo files (avatars/<user id>/…).
 * @param {any} supabase @param {string} userId
 * @returns {Promise<{ error: any }>}
 */
export async function removeAvatarFiles(supabase, userId) {
  const store = supabase.storage.from("avatars");
  while (true) {
    const { data, error } = await store.list(userId, { limit: 100 });
    if (error || !data?.length) return { error: error ?? null };
    const paths = data.map((/** @type {{ name: string }} */ file) => `${userId}/${file.name}`);
    const removed = await store.remove(paths);
    if (removed.error) return { error: removed.error };
    if (!removed.data?.length) return { error: new Error("Profile photo cleanup did not remove any files") };
  }
}

/**
 * Upload a new profile photo, save its storage path, then remove the old file.
 * @param {any} supabase @param {string} userId @param {File} file
 * @param {{ onlyIfEmpty?: boolean }} [options]
 * @returns {Promise<{ url: string | null, error: any }>}
 */
export async function uploadAvatar(supabase, userId, file, { onlyIfEmpty = false } = {}) {
  const problem = avatarProblem(file);
  if (problem) return { url: null, error: { message: problem } };
  const { data: settings, error } = await supabase
    .from("user_settings")
    .select("avatar_url")
    .eq("user_id", userId)
    .single();
  if (error) return { url: null, error };
  if (onlyIfEmpty && settings?.avatar_url) return { url: settings.avatar_url, error: null };
  const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[file.type];
  const path = `${userId}/${crypto.randomUUID()}.${ext}`;
  const store = supabase.storage.from("avatars");
  const up = await store.upload(path, file, { contentType: file.type, cacheControl: "0", upsert: false });
  if (up.error) return { url: null, error: up.error };
  const saved = onlyIfEmpty
    ? await supabase
        .from("user_settings")
        .update({ avatar_url: path, updated_at: new Date().toISOString() })
        .eq("user_id", userId)
        .is("avatar_url", null)
        .select("avatar_url")
        .maybeSingle()
    : await savePreferences(supabase, { avatar_url: path });
  if (saved.error) {
    await store.remove([path]);
    return { url: null, error: saved.error };
  }
  if (onlyIfEmpty && !saved.data) {
    await store.remove([path]);
    const latest = await supabase.from("user_settings").select("avatar_url").eq("user_id", userId).single();
    return { url: latest.data?.avatar_url ?? null, error: latest.error };
  }
  // Only remove the photo this request replaced. Another upload may already be in progress.
  const previous = settings?.avatar_url;
  if (typeof previous === "string" && previous.startsWith(`${userId}/`)) await store.remove([previous]);
  return { url: path, error: null };
}

/** Remove the profile photo: unlink it from the account, then delete the files. @param {any} supabase @param {string} userId */
export async function removeAvatar(supabase, userId) {
  const { error } = await savePreferences(supabase, { avatar_url: null });
  return error ? { error } : removeAvatarFiles(supabase, userId);
}

/** @param {"import" | "use_offer" | "dismiss"} action @returns {Promise<{ url?: string }>} */
export async function googleAvatarAction(action) {
  const response = await fetch("/api/account/avatar/google", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || (action !== "dismiss" && typeof result?.url !== "string")) {
    throw new Error(result?.error || "We couldn’t update your profile photo. Try again.");
  }
  return result ?? {};
}

/**
 * Every transaction of the signed-in user (with category names and income types), newest first, fetched
 * page by page so large histories are not cut off at the API's row limit.
 * @param {any} supabase
 * @returns {Promise<{ data: any[], error: any }>}
 */
export async function fetchAllTransactions(supabase) {
  const result = await fetchAll(() =>
    supabase
      .from("transactions")
      .select("*, category:categories(name, type), income:income_sources(type, name)")
      .order("date", { ascending: false })
      .order("id", { ascending: true }),
  );
  // Show clean notes while the database migration is pending or during a rolling deployment.
  return {
    ...result,
    data: result.data.map((entry) => {
      const name = Array.isArray(entry.income) ? entry.income[0]?.name : entry.income?.name;
      return entry.type === "income" && entry.source === "manual" && name && entry.note === `Income: ${name}`
        ? { ...entry, note: name }
        : entry;
    }),
  };
}

/**
 * All transactions as CSV text (the same columns as the dashboard export).
 * @param {any} supabase
 * @returns {Promise<{ csv: string, count: number, error: any }>}
 */
export async function exportAllCsv(supabase) {
  const { data, error } = await fetchAllTransactions(supabase);
  return error ? { csv: "", count: 0, error } : { csv: transactionsToCsv(data), count: data.length, error: null };
}

/**
 * Every entry as JSON (Settings › Data › Export entries › JSON), amounts in paise.
 * @param {any} supabase
 * @returns {Promise<{ json: string, count: number, error: any }>}
 */
export async function exportAllJson(supabase) {
  const { data, error } = await fetchAllTransactions(supabase);
  if (error) return { json: "", count: 0, error };
  const entries = data.map(({ user_id, category, income, ...t }) => ({ ...t, category: category?.name ?? null }));
  return {
    json: JSON.stringify({ amountsIn: "minor units", currency: baseCurrency(), entries }, null, 2),
    count: data.length,
    error: null,
  };
}

/**
 * Account export: profile, plan, plan history, preferences, categories, entries,
 * recurring items and goals, as one JSON document (export_my_data).
 * @param {any} supabase
 * @returns {Promise<{ json: string, error: any }>}
 */
export async function exportMyData(supabase) {
  const { data, error } = await supabase.rpc("export_my_data");
  return error ? { json: "", error } : { json: JSON.stringify(data, null, 2), error: null };
}

/**
 * Save checked CSV rows (lib/csvImport.mjs withCards) and any new cards from the Cards step in
 * one go; all or nothing.
 * @param {any} supabase @param {object[]} rows
 * @param {Array<{ key: string, name: string, statement_day: number, due_day: number }>} [cards]
 * @returns {Promise<{ added: number, duplicates: number, cards: number, error: any }>}
 */
export async function importEntries(supabase, rows, cards = []) {
  const { data, error } = await supabase.rpc("import_transactions", { p_rows: rows, p_cards: cards });
  return error
    ? { added: 0, duplicates: 0, cards: 0, error }
    : { added: data.added, duplicates: data.duplicates, cards: data.cards ?? 0, error: null };
}

// ---------------------------------------------------------------- devices and sign-ins

/**
 * "Chrome on macOS" from a browser's user agent; "Unknown browser" when it can't tell.
 * @param {string | null | undefined} ua
 */
export function deviceName(ua) {
  if (!ua) return "Unknown browser";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : null;
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Mac OS X|Macintosh/.test(ua)
          ? "macOS"
          : /Windows/.test(ua)
            ? "Windows"
            : /Linux/.test(ua)
              ? "Linux"
              : null;
  if (!browser) return os ? `Browser on ${os}` : "Unknown browser";
  return os ? `${browser} on ${os}` : browser;
}
/** Phone or tablet (for the device icon). @param {string | null | undefined} ua */
export const isMobile = (ua) => /iPhone|iPad|Android|Mobile/.test(ua ?? "");

/** The signed-in user's devices, newest activity first (list_my_sessions). @param {any} supabase */
export const listSessions = (supabase) => supabase.rpc("list_my_sessions");
/** Sign one other device out. @param {any} supabase @param {string} id */
export const revokeSession = (supabase, id) => supabase.rpc("revoke_my_session", { p_session_id: id });
/** Sign out every device except this one. @param {any} supabase */
export const signOutOthers = (supabase) => supabase.auth.signOut({ scope: "others" });
/** Latest sign-in attempts, newest first. @param {any} supabase @param {number} [limit] */
export const signInHistory = (supabase, limit = 50) =>
  supabase
    .from("sign_in_events")
    .select("id, created_at, method, success, user_agent, city")
    .order("created_at", { ascending: false })
    .limit(limit);

/** Notification switches (Settings › Notifications). Email ones stay hidden in the app for now. */
export const NOTIFY_TOGGLES = /** @type {const} */ ([
  ["notify_due", "Bills and recurring items due", "A notice when something is about to be due"],
  ["notify_warn", "Category reaches 80%", "Warns before a spending limit runs out"],
  ["notify_over", "Over a limit", "When a category goes past its limit"],
]);

/** 0 -> "12:00 am", 13 -> "1:00 pm". @param {number} h */
export const hourLabel = (h) => `${h % 12 || 12}:00 ${h < 12 ? "am" : "pm"}`;
/** Length of a quiet-hours window that may wrap past midnight. @param {number} from @param {number} to */
export const quietLength = (from, to) => (to - from + 24) % 24 || 24;

/** Settings › Delete account: optional reasons, stored by key with no link to the account. */
export const DELETE_REASONS = /** @type {const} */ ([
  ["stopped", "I’ve stopped budgeting"],
  ["other_app", "Moved to another app"],
  ["effort", "Too much effort to log"],
  ["privacy", "Privacy worries"],
  ["other", "Something else"],
]);

/**
 * Permanently delete the signed-in account and all its data, then end the session.
 * The profile photo goes first: storage files can't be removed from SQL, and after the
 * account is gone nothing could remove them.
 * @param {any} supabase @param {string} userId @param {string | null} [reason] a DELETE_REASONS key
 * @returns {Promise<{ error: any }>}
 */
export async function deleteAccount(supabase, userId, reason = null) {
  const photo = await removeAvatarFiles(supabase, userId);
  if (photo.error) return photo;
  const { error } = await supabase.rpc("delete_my_account", { p_reason: reason });
  if (error) return { error };
  await supabase.auth.signOut();
  return { error: null };
}
