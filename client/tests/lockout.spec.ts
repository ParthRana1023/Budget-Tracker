import { createHash } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { asAdmin, freshIp, setUpAccount } from "./helpers";

// v11 sign-in lockout (migration 20261230000000_sign_in_lockout.sql, /api/auth/sign-in, /auth/unlock),
// and the security review (20270102000000_security_review.sql): a pause stops passwords only, and
// answers the same whether or not the account exists.
// Each test gets its own made-up IP (helpers.ts freshIp) so the per-IP limit never spills into others.
// Next's route announcer is an empty role="alert" too.
const alertOf = (page: Page) => page.getByRole("alert").filter({ hasText: /\S/ });

async function signedOutUser(page: Page) {
  await freshIp(page);
  const email = await setUpAccount(page);
  await page.context().clearCookies({ name: /^sb-/ });
  await page.goto("/login");
  return email;
}

const TOO_MANY = "Too many tries with a password.";
const hashOf = (email: string) => createHash("sha256").update(email.toLowerCase()).digest("hex");
/** Failed tries from an hour ago: inside the day, outside the 15-minute throttle. */
const seedFailures = (admin: Awaited<ReturnType<typeof asAdmin>>["admin"], email: string, n: number) =>
  admin.from("sign_in_failures").insert(
    Array.from({ length: n }, () => ({
      email_hash: hashOf(email),
      created_at: new Date(Date.now() - 3_600_000).toISOString(),
    })),
  );
const signIn = (page: Page, data: Record<string, string>) => page.request.post("/api/auth/sign-in", { data });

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
    await expect(alert).toContainText(TOO_MANY);
    await alert.getByRole("button", { name: "Reset password" }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
  });

  test("ten failures in a day pause passwords only; an email code still gets through", async ({ page }) => {
    const email = await signedOutUser(page);
    const { admin, userId } = await asAdmin(email);
    await seedFailures(admin, email, 9);
    await tryPassword(page, email, "wrong-again");
    const alert = alertOf(page);
    // The try that locks answers like any wrong password.
    await expect(alert).toContainText("don’t match");
    expect((await admin.from("account_locks").select("user_id").eq("user_id", userId)).data).toHaveLength(1);
    await tryPassword(page, email, "e2e-password-123");
    await expect(alert).toContainText(TOO_MANY);
    // A code isn't refused by the pause: a wrong one gets Supabase's own answer, not 429.
    const code = await signIn(page, { method: "code", email, token: "000000" });
    expect(code.status()).not.toBe(429);
  });

  test("a made-up email answers exactly like a paused account", async ({ page }) => {
    const email = await signedOutUser(page);
    const { admin } = await asAdmin(email);
    const nobody = `nobody-${Date.now()}@example.com`;
    await seedFailures(admin, email, 9);
    await seedFailures(admin, nobody, 9);
    const answers = async (who: string) => {
      const res = await signIn(page, { method: "password", email: who, password: "wrong-again" });
      return [res.status(), (await res.json()).error.code];
    };
    expect(await answers(nobody)).toEqual(await answers(email));
    expect(await answers(nobody)).toEqual([429, "too_many_attempts"]);
    expect(await answers(email)).toEqual([429, "too_many_attempts"]);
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

  test("the unlock button clears the lock and opens Choose a new password; a used link fails", async ({ page }) => {
    const email = await signedOutUser(page);
    const { admin, userId } = await asAdmin(email);
    const token = "unlock-token-for-e2e-" + Math.random().toString(36).slice(2, 12);
    await admin.from("account_locks").insert({
      user_id: userId,
      locked_until: new Date(Date.now() + 24 * 3_600_000).toISOString(),
      token_hash: createHash("sha256").update(token).digest("hex"),
      token_expires: new Date(Date.now() + 3_600_000).toISOString(),
    });
    // Opening the link changes nothing: only the button unlocks.
    await page.goto(`/unlock?t=${token}`);
    expect((await admin.from("account_locks").select("user_id").eq("user_id", userId)).data).toHaveLength(1);
    await page.getByRole("button", { name: "Unlock my account" }).click();
    await expect(page).toHaveURL(/\/reset-password/);
    await expect(page.getByRole("heading", { name: /Choose a\s*new one\./ })).toBeVisible();
    expect((await admin.from("account_locks").select("user_id").eq("user_id", userId)).data).toEqual([]);

    await page.context().clearCookies({ name: /^sb-/ });
    await page.goto(`/unlock?t=${token}`);
    await page.getByRole("button", { name: "Unlock my account" }).click();
    await expect(page).toHaveURL(/\/login\?error=unlock_expired$/);
    await expect(alertOf(page)).toContainText("That unlock link has expired or was already used.");
  });
});
