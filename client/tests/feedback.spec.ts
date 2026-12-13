import { test, expect, type Page } from "@playwright/test";
import { isPhone, setUpAccount } from "./helpers";

// Design handoff v11: the Contact page and the in-app feedback sheet, both posting to /api/feedback.
// Each test gets its own made-up IP so submit_feedback's hourly limit (5 per IP) never trips.
const freshIp = (page: Page) =>
  page.setExtraHTTPHeaders({
    "x-forwarded-for": `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
  });

test.describe("Contact and feedback", () => {
  test("Contact sends a bug report with device details and shows a reference", async ({ page }) => {
    await freshIp(page);
    await page.goto("/contact?topic=bug");
    await expect(page.getByRole("heading", { level: 1, name: /Tell us anything\./ })).toBeVisible();
    await expect(page.getByRole("radio", { name: "Something’s broken" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("checkbox", { name: /Include device details/ })).toBeChecked();
    await page.getByLabel("What happened?").fill("The weekly chart stays blank after logging.");
    await page.getByLabel("Name (optional)").fill("Asha Rao");
    await page.getByLabel("Email for the reply").fill("asha@example.com");
    await page.getByRole("button", { name: "Send message" }).click();
    const done = page.getByRole("status");
    await expect(done.getByRole("heading", { name: "Got it, Asha." })).toBeVisible();
    await expect(done).toContainText("We’ll reply to asha@example.com.");
    await expect(done.getByText(/^Reference SF-\d{6}$/)).toBeVisible();
    await done.getByRole("button", { name: "Send another" }).click();
    await expect(page.getByLabel("What happened?")).toHaveValue("");
  });

  test("Contact checks the message and email, and keeps the message when sending fails", async ({ page }) => {
    await page.goto("/contact");
    await expect(page.getByRole("radio", { name: "Feedback or an idea" })).toHaveAttribute("aria-checked", "true");
    const msg = page.getByLabel("What would make SaveFirst better?");
    await msg.fill("Too short");
    await expect(page.getByText("A few more words, please")).toBeVisible();
    await page.getByRole("button", { name: "Send feedback" }).click();
    await expect(page.locator("form").getByRole("alert")).toHaveText(/At least 10 characters\./);
    await expect(msg).toHaveAttribute("aria-invalid", "true");

    await msg.fill("A dark theme for the recap story, please.");
    await page.getByRole("button", { name: "Send feedback" }).click();
    await expect(page.locator("form").getByRole("alert")).toHaveText("Enter an email address so we can reply.");

    await page.route("**/api/feedback", (route) => route.abort());
    await page.getByLabel("Email for the reply").fill("asha@example.com");
    await page.getByRole("button", { name: "Send feedback" }).click();
    await expect(page.locator("form").getByRole("alert")).toHaveText(
      /We couldn’t send that\..*Your message is still here\./,
    );
    await expect(msg).toHaveValue("A dark theme for the recap story, please.");
  });

  test("the API refuses bad input", async ({ request }) => {
    const res = await request.post("/api/feedback", {
      data: { topic: "feedback", message: "short", source: "contact", email: "a@b.co" },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).error.code).toBe("short");
  });

  test("the account menu opens the feedback sheet, which sends and closes", async ({ page }) => {
    await freshIp(page);
    const email = await setUpAccount(page);
    if (isPhone(page)) {
      await page.goto("/dashboard#feedback");
    } else {
      await page.getByRole("button", { name: "Account menu" }).click();
      const menu = page.getByRole("menu", { name: "Account" });
      await expect(menu.getByRole("menuitem", { name: "Help" })).toHaveAttribute("href", "/help");
      await expect(menu.getByRole("menuitem", { name: "What’s new" })).toHaveAttribute("href", "/whats-new");
      await expect(menu.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");
      await menu.getByRole("menuitem", { name: "Send feedback" }).click();
    }
    const sheet = page.getByRole("dialog", { name: "Send feedback" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByLabel("What would make SaveFirst better?")).toBeFocused();
    await sheet.getByRole("radio", { name: "Great", exact: true }).click();
    await sheet.getByLabel("What would make SaveFirst better?").fill("ok");
    await sheet.getByRole("button", { name: "Send" }).click();
    await expect(sheet.getByRole("alert")).toHaveText("Add a little more detail. At least 10 characters.");
    await sheet.getByLabel("What would make SaveFirst better?").fill("Love the daily number. More chart colours?");
    await expect(sheet.getByText(/^\/dashboard · /)).toBeVisible();
    if (!isPhone(page)) await expect(sheet).toContainText(`If we have a question, we’ll reply to ${email}.`);
    await sheet.getByRole("button", { name: "Send" }).click();
    const done = page.getByRole("dialog", { name: "Thanks. Got it." });
    await expect(done.getByRole("status")).toContainText("Your message is on its way.");
    await done.locator("button[type=submit]").click();
    await expect(done).toBeHidden();
    await expect(page).toHaveURL(/\/dashboard$/);
  });
});
