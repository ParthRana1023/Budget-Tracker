import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount, signUpFreshUser } from "./helpers";
import { longDate, shortDate } from "../src/lib/appNotices.mjs";
import { RELEASES } from "../src/lib/changelog.mjs";
import { POLICY_POINTS, POLICY_VERSION } from "../src/lib/policy.mjs";

// Design handoff v11: policy acceptance at sign-up, and the Dashboard's policy / what's new notices.
const latest = RELEASES[0];

test.describe("Policy acceptance and notices", () => {
  test("email sign-up shows the agreement line and records the policy version", async ({ page }) => {
    await page.goto("/signup");
    await page.getByRole("checkbox", { name: "I’m 18 or older", exact: true }).check();
    await expect(page.getByRole("checkbox", { name: /I agree to the Terms of service/ })).not.toBeChecked();
    await expect(page.getByRole("link", { name: "Terms of service" })).toHaveAttribute("href", "/terms");
    const email = await signUpFreshUser(page);
    const { admin, userId } = await asAdmin(email);
    const { data } = await admin
      .from("user_settings")
      .select("policy_version, policy_accepted_at, display_name")
      .eq("user_id", userId)
      .single();
    expect(data?.policy_version).toBe(POLICY_VERSION);
    expect(data?.policy_accepted_at).toBeTruthy();
    expect(data?.display_name).toBe("Test User");
  });

  test("a new account sees no notice", async ({ page }) => {
    await setUpAccount(page);
    await page.waitForTimeout(900);
    await expect(page.getByRole("dialog", { name: /updated our Privacy policy/ })).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: latest.headline })).toHaveCount(0);
  });

  test("an older account sees the policy update, then what's new, each once", async ({ page }) => {
    const email = await setUpAccount(page);
    const { admin, userId } = await asAdmin(email);
    await admin
      .from("user_settings")
      .update({ policy_version: null, policy_accepted_at: "2026-11-01T10:00:00Z" })
      .eq("user_id", userId);
    await page.reload();

    const policy = page.getByRole("dialog", { name: "We’ve updated our Privacy policy", exact: true });
    await expect(policy).toBeVisible();
    await expect(policy).toContainText(`Policy update · ${shortDate(POLICY_VERSION)}`);
    await expect(policy).toContainText(`Applies from ${longDate(POLICY_VERSION)}.`);
    for (const point of POLICY_POINTS) await expect(policy).toContainText(point);
    await expect(policy.getByRole("link", { name: "Read the policy" })).toHaveAttribute("href", "/privacy");
    await policy.getByRole("button", { name: "Got it" }).click();

    const news = page.getByRole("dialog", { name: latest.headline });
    await expect(news).toBeVisible();
    await expect(news).toContainText(`What’s new · ${shortDate(latest.date)}`);
    await expect(news.getByRole("link", { name: "See what’s new" })).toHaveAttribute("href", "/whats-new");
    await news.getByRole("button", { name: "Dismiss" }).first().click();
    await expect(news).toHaveCount(0);

    await expect
      .poll(
        async () =>
          (await admin.from("user_settings").select("policy_version").eq("user_id", userId).single()).data
            ?.policy_version,
      )
      .toBe(POLICY_VERSION);
    await page.reload();
    await page.waitForTimeout(900);
    await expect(policy).toHaveCount(0);
    await expect(news).toHaveCount(0);
  });
});
