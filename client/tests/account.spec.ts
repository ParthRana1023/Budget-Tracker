import { test, expect, Page } from "@playwright/test";
import { asAdmin, freshIp, setUpAccount, openLogExpense } from "./helpers";

// Design handoff v2, Settings.dc.html: Notifications, Data, Security and the Account flows.
// Sign-in history needs SUPABASE_SECRET_KEY in the server's env (the local stack's SECRET_KEY).
// Every test starts from setUpAccount (₹1,00,000 pay, ₹28,000 rent, ₹10,000 groceries limit).

const PASSWORD = "e2e-password-123";
const toast = (page: Page, text: string | RegExp) => page.getByRole("status").filter({ hasText: text });
const warning = /Groceries has reached 90% of its limit/;

async function signOut(page: Page) {
  await page.getByRole("button", { name: /^Account menu/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/login");
}
/** The Sign in link of the newest email to `email` in the local stack's Mailpit inbox. */
async function linkFromInbox(email: string) {
  const mailpit = process.env.MAILPIT_URL ?? "http://127.0.0.1:55324";
  for (let i = 0; i < 40; i++) {
    const found = await (await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`)).json();
    const id = found.messages?.[0]?.ID;
    if (id) {
      const { HTML } = await (await fetch(`${mailpit}/api/v1/message/${id}`)).json();
      return (HTML as string).match(/href="([^"]*\/auth\/v1\/verify[^"]*)"/)![1].replaceAll("&amp;", "&");
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No email to ${email} in Mailpit`);
}
async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.click("#login-submit-btn");
}

test.describe("Account and data", () => {
  test("notification switches hide Notices on the Dashboard", async ({ page }) => {
    await setUpAccount(page);
    // ₹9,000 of a ₹10,000 limit: the 80% warning shows.
    await openLogExpense(page);
    await page.getByRole("dialog").getByLabel("Amount").fill("9000");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Groceries/ })
      .click();
    await page.getByRole("dialog").getByRole("button", { name: "Log ₹9,000" }).click();
    await expect(page.getByText(warning)).toBeVisible();

    await page.goto("/settings?s=notif");
    await expect(page.getByText("Weekly summary email")).toHaveCount(0); // email stays hidden
    await page.getByRole("switch", { name: "Category reaches 80%" }).click();
    await expect(page.getByText("✓ Saved")).toBeVisible();
    await page.goto("/dashboard");
    await expect(
      page
        .getByRole("heading", { name: /Safe to spend/i })
        .or(page.getByTestId("safe-to-spend"))
        .first(),
    ).toBeVisible();
    await expect(page.getByText(warning)).toHaveCount(0);
  });

  test("download all data, and import a CSV after its preview", async ({ page }) => {
    await setUpAccount(page);
    await page.goto("/settings?s=data");
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "JSON", exact: true }).first().click(),
    ]);
    expect(file.suggestedFilename()).toBe("savefirst-my-data.json");
    // The same, as one CSV for a spreadsheet: a section per part, amounts in rupees.
    const [sheet] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "CSV for Excel" }).click(),
    ]);
    expect(sheet.suggestedFilename()).toBe("savefirst-my-data.csv");
    const sheetText = await new Promise<string>((done) =>
      sheet.createReadStream().then((s) => {
        let text = "";
        s.on("data", (c) => (text += c));
        s.on("end", () => done(text));
      }),
    );
    expect(sheetText).toContain("Plan\r\nField,Value\r\n");
    expect(sheetText).toContain("\r\nsalary,100000.00\r\n"); // rows follow the database's key order

    const today = await page.evaluate(() => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    });
    const csv = Buffer.from(
      [
        "Date,Type,Category,Amount (INR),Note",
        `${today},expense,Groceries,450,Imported milk`,
        "2026-11-02,expense,Gym,100,b",
      ].join("\r\n"),
    );
    // Import (handoff v5 §7): choose file, check rows, done.
    await page.getByRole("button", { name: "Import CSV" }).click();
    const dialog = page.getByRole("dialog", { name: "Import entries" });
    const input = dialog.getByLabel("CSV file to import");
    await input.setInputFiles({ name: "entries.csv", mimeType: "text/csv", buffer: csv });
    await expect(dialog).toContainText("2 entries ready");
    await expect(dialog).toContainText("1 entry uses a category you don’t have. It goes to Uncategorised");
    await dialog.getByRole("button", { name: "Import 2" }).click();
    await expect(dialog).toContainText("Imported 2 entries");
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toHaveCount(0);

    // The same file again: already saved, so nothing new.
    await page.getByRole("button", { name: "Import CSV" }).click();
    await dialog
      .getByLabel("CSV file to import")
      .setInputFiles({ name: "entries.csv", mimeType: "text/csv", buffer: csv });
    await expect(dialog).toContainText("Everything in this file is already saved.");
    await page.keyboard.press("Escape");
    await page.goto("/ledger"); // phones: the Ledger page; wide screens: /dashboard#ledger
    // A ledger row (the Dashboard also offers it as a Log again chip). By role: while the page streams
    // in, React can hold a hidden second copy (div#S:0[hidden]), which the accessibility tree skips.
    await expect(page.getByRole("button", { name: /^Edit Imported milk/ })).toBeVisible();
  });

  test("an emailed sign-in link lands in sign-in history", async ({ page }) => {
    const email = await setUpAccount(page);
    await page.context().clearCookies({ name: /^sb-/ });
    await page.goto("/login");
    await page.getByRole("tab", { name: "Email link" }).click();
    await page.locator("#email").fill(email);
    await page.locator("#login-submit-btn").click();
    await expect(page.locator("#login-submit-btn")).not.toHaveText("Email me a sign-in link");

    // The email's Sign in link, from the local stack's inbox. It goes to Supabase's verify, which
    // sends back a PKCE ?code= (to site_url locally: config.toml doesn't allow this test server).
    const link = await linkFromInbox(email);
    const verified = await fetch(link, { redirect: "manual" });
    const code = new URL(verified.headers.get("location")!).searchParams.get("code");
    expect(code).toBeTruthy();
    await page.goto(`/auth/confirm?code=${code}&next=/dashboard`);
    await expect(page).toHaveURL(/\/dashboard/);

    const { admin, userId } = await asAdmin(email);
    const { data } = await admin.from("sign_in_events").select("method, success").eq("user_id", userId);
    expect(data).toContainEqual({ method: "link", success: true });
  });

  test("security: this device, sign-in history with a failed attempt, password change", async ({ page }) => {
    test.setTimeout(90_000); // three sign-ins and a password change
    await freshIp(page);
    const email = await setUpAccount(page);
    await signOut(page);
    await signIn(page, email, "wrong-password");
    await expect(page.getByText(/don’t match/)).toBeVisible();
    await signIn(page, email, PASSWORD);
    await page.waitForURL("**/dashboard");

    await page.goto("/settings?s=sec");
    await expect(page.getByTestId("session-row").filter({ hasText: "This device" })).toBeVisible();
    await expect(page.getByText("Failed attempt")).toBeVisible();
    await expect(page.getByText("Signed in", { exact: true }).first()).toBeVisible();

    await page.getByRole("button", { name: "Change your password" }).click();
    await page.waitForURL("**/settings/account**");
    await page.getByLabel("Current password").fill("not-it-at-all");
    await page.getByLabel("New password", { exact: true }).fill("brand-new-pass-1");
    await page.getByLabel("Confirm new password").fill("brand-new-pass-1");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("Your current password isn’t right.")).toBeVisible();
    await page.getByLabel("Current password").fill(PASSWORD);
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("✓ Password changed.")).toBeVisible();

    await signOut(page);
    await signIn(page, email, "brand-new-pass-1");
    await page.waitForURL("**/dashboard");
  });

  test("change email asks to confirm by link", async ({ page }) => {
    await setUpAccount(page);
    await page.goto("/settings/account");
    await page.getByRole("button", { name: "Change", exact: true }).click();
    await page.getByLabel("New email address").fill("not-an-email");
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await page.getByLabel("New email address").fill(`moved-${Date.now()}@example.com`);
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByText(/Check moved-\d+@example.com for a link/)).toBeVisible();
  });
});
