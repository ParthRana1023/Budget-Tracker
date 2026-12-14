import { createHash } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { asAdmin, setUpAccount } from "./helpers";

// v11 sign-in lockout (migration 20261230000000_sign_in_lockout.sql, /api/auth/sign-in, /auth/unlock).
// Each test gets its own made-up IP so the per-IP limit (20 in 15 minutes) never spills into others.
const freshIp = (page: Page) =>
  page.setExtraHTTPHeaders({
    "x-forwarded-for": `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
  });
// Next's route announcer is an empty role="alert" too.
const alertOf = (page: Page) => page.getByRole("alert").filter({ hasText: /\S/ });

async function signedOutUser(page: Page) {
  await freshIp(page);
  const email = await setUpAccount(page);
  await page.context().clearCookies({ name: /^sb-/ });
  await page.goto("/login");
  return email;
}

async function tryPassword(page: Page, email: string, password: string) {
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("#login-submit-btn").click();
}

test.describe("Sign-in lockout", () => {
  test("five wrong passwords in 15 minutes pause tries for that email", async ({ page }) => {
    const email = await signedOutUser(page);
    const alert = alertOf(page);
    for (let i = 0; i < 5; i++) {
      await tryPassword(page, email, `wrong-${i}`);
      await expect(alert).toContainText("don’t match");
    }
    // Even the right password waits now.
    await tryPassword(page, email, "e2e-password-123");
    await expect(alert).toContainText("Too many tries. Wait 15 minutes, or reset your password to sign in now.");
    await alert.getByRole("button", { name: "Reset password" }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
  });

  test("ten failures in a day lock the account; Get help goes to Contact", async ({ page }) => {
    const email = await signedOutUser(page);
    const { admin } = await asAdmin(email);
    const hash = createHash("sha256").update(email.toLowerCase()).digest("hex");
    const hourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
    await admin
      .from("sign_in_failures")
      .insert(Array.from({ length: 9 }, () => ({ email_hash: hash, created_at: hourAgo })));
    await tryPassword(page, email, "wrong-again");
    const alert = alertOf(page);
    await expect(alert).toContainText("Sign-in to this account is paused after unusual activity.");
    await tryPassword(page, email, "e2e-password-123");
    await expect(alert).toContainText("paused after unusual activity");
    await alert.getByRole("button", { name: "Get help" }).click();
    await expect(page).toHaveURL(/\/contact\?topic=question$/);
  });

  test("Account › Password counts wrong current passwords like sign-in does", async ({ page }) => {
    await freshIp(page);
    await setUpAccount(page);
    const change = (current: string) =>
      page.request.post("/api/account/password", { data: { current, next: "brand-new-pass-1" } });
    for (let i = 0; i < 5; i++) expect((await change(`wrong-${i}`)).status()).toBe(400);
    // Even the right password waits now, so a stolen session can't keep guessing.
    const res = await change("e2e-password-123");
    expect(res.status()).toBe(429);
    expect((await res.json()).error.message).toBe("Too many tries. Wait 15 minutes, then try again.");
  });

  test("the unlock link clears the lock and opens Choose a new password; a used link fails", async ({ page }) => {
    const email = await signedOutUser(page);
    const { admin, userId } = await asAdmin(email);
    const token = "unlock-token-for-e2e-" + Math.random().toString(36).slice(2, 12);
    await admin.from("account_locks").insert({
      user_id: userId,
      locked_until: new Date(Date.now() + 24 * 3_600_000).toISOString(),
      token_hash: createHash("sha256").update(token).digest("hex"),
      token_expires: new Date(Date.now() + 3_600_000).toISOString(),
    });
    await page.goto(`/auth/unlock?t=${token}`);
    await expect(page).toHaveURL(/\/reset-password/);
    await expect(page.getByRole("heading", { name: /Choose a\s*new one\./ })).toBeVisible();
    expect((await admin.from("account_locks").select("user_id").eq("user_id", userId)).data).toEqual([]);

    await page.context().clearCookies({ name: /^sb-/ });
    await page.goto(`/auth/unlock?t=${token}`);
    await expect(page).toHaveURL(/\/login\?error=unlock_expired$/);
    await expect(alertOf(page)).toContainText("That unlock link has expired or was already used.");
  });
});
