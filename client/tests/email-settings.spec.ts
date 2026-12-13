import { test, expect, type Page } from "@playwright/test";
import { asAdmin, setUpAccount } from "./helpers";
import { emailToken } from "../src/lib/emails.mjs";

// Design handoff v11, Email Settings: the link in an optional email's footer changes the three
// email switches without signing in; "Unsubscribe from …" and one-click turn one off.
const SECRET = process.env.EMAIL_TOKEN_SECRET || "e2e-email-secret";
const COLS = "email_notifications, weekly_summary, recaps";

async function account(page: Page) {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  await admin.from("user_settings").update({ email_notifications: true, weekly_summary: true }).eq("user_id", userId);
  await page.context().clearCookies();
  const prefs = async () => (await admin.from("user_settings").select(COLS).eq("user_id", userId).single()).data;
  return { token: await emailToken(userId, SECRET), prefs, email };
}

test.describe("Email settings", () => {
  test("an email's unsubscribe link turns that email off, and Undo turns it back on", async ({ page }) => {
    const { token, prefs, email } = await account(page);
    await page.goto(`/email-settings?t=${encodeURIComponent(token)}&u=weekly`);
    await expect(page.getByRole("heading", { name: "No more weekly summaries." })).toBeVisible();
    await expect(page.getByText(`You won’t get weekly summaries at ${email[0]}•••@example.com.`)).toBeVisible();
    await expect.poll(async () => (await prefs())?.weekly_summary).toBe(false);

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("heading", { name: "Choose what lands in your inbox." })).toBeVisible();
    await expect(page.getByRole("switch", { name: "Weekly summary" })).toHaveAttribute("aria-checked", "true");
    await expect.poll(async () => (await prefs())?.weekly_summary).toBe(true);
  });

  test("switches save, and Unsubscribe from all turns every optional email off", async ({ page }) => {
    const { token, prefs } = await account(page);
    await page.goto(`/email-settings?t=${encodeURIComponent(token)}`);
    await expect(page.getByText("Always on")).toBeVisible();
    await page.getByRole("switch", { name: "Recaps" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    expect(await prefs()).toEqual({ email_notifications: true, weekly_summary: true, recaps: false });

    await page.getByRole("button", { name: "Unsubscribe from all" }).click();
    await expect(page.getByRole("heading", { name: "You’re unsubscribed from everything." })).toBeVisible();
    expect(await prefs()).toEqual({ email_notifications: false, weekly_summary: false, recaps: false });
    await page.getByRole("button", { name: "Resubscribe" }).click();
    await expect(page.getByRole("switch", { name: "Bill reminders" })).toHaveAttribute("aria-checked", "true");
    expect(await prefs()).toEqual({ email_notifications: true, weekly_summary: true, recaps: false });
  });

  test("one-click unsubscribe works without the page, and a bad link changes nothing", async ({ page }) => {
    const { token, prefs } = await account(page);
    const res = await page.request.post(`/api/email/unsubscribe?t=${encodeURIComponent(token)}&u=bills`, {
      form: { "List-Unsubscribe": "One-Click" },
    });
    expect(res.status()).toBe(200);
    expect((await prefs())?.email_notifications).toBe(false);

    const bad = await page.request.post(`/api/email/unsubscribe?t=${encodeURIComponent(token)}x&u=weekly`);
    expect(bad.status()).toBe(400);
    expect((await prefs())?.weekly_summary).toBe(true);

    await page.goto(`/email-settings?t=nonsense&u=weekly`);
    await expect(page.getByRole("heading", { name: "This link doesn’t work." })).toBeVisible();
  });
});
