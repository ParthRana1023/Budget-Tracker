import { expect, test } from "@playwright/test";
import { isPhone, setUpAccount } from "./helpers";

test("adult Family invites are bound to the recipient and separate from the ledger", async ({ page, browser }) => {
  await setUpAccount(page);
  const visitorContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const visitor = await visitorContext.newPage();
    const invitedEmail = await setUpAccount(visitor);
    if (isPhone(page)) await page.getByRole("navigation", { name: "Main" }).getByText("More", { exact: true }).click();
    await expect(page.getByRole("link", { name: "Family", exact: true })).toHaveCount(0);
    const previousUrl = page.url();
    const header = page.locator("[data-app-header]");
    await header.evaluate((element) => element.setAttribute("data-test-shell", "same"));
    const avatar = page.getByRole("button", { name: /^Account menu/ });
    const familyItem = page
      .getByRole("menu", { name: "Account" })
      .getByRole("menuitem", { name: "Family", exact: true });
    await avatar.click();
    await familyItem.click();
    await expect(page).toHaveURL(/\/family$/);
    await expect(header).toHaveAttribute("data-test-shell", "same");
    await page.goBack();
    await expect(page).toHaveURL(previousUrl);
    await expect(page.getByRole("heading", { name: "Family", exact: true })).toHaveCount(0);
    await page.goForward();
    await expect(page).toHaveURL(/\/family$/);
    await expect(page.getByRole("heading", { name: "Family", exact: true })).toBeVisible();
    await expect(header).toHaveAttribute("data-test-shell", "same");
    await avatar.click();
    await expect(familyItem).toHaveAttribute("aria-current", "page");
    await familyItem.press("Escape");
    await page.getByLabel("Family name").fill("Test family");
    await page.getByRole("button", { name: "Create family" }).click();
    await expect(page.getByRole("heading", { name: "Test family" })).toBeVisible();
    const recipient = page.getByLabel("Email address", { exact: true });
    await recipient.fill(invitedEmail);
    await page.getByRole("button", { name: "Send invitation" }).click();
    const link = page.getByRole("textbox", { name: "Invitation link" });
    await expect(link).toBeVisible();
    const invitation = await link.inputValue();

    await page.goto(invitation);
    await page.getByRole("button", { name: "Review invitation" }).click();
    await expect(page.getByRole("status")).toContainText("different email address");
    await expect(page.getByRole("heading", { name: "Test family" })).toHaveCount(0);

    await visitor.goto(invitation);
    await visitor.getByRole("button", { name: "Review invitation" }).click();
    await expect(visitor.getByRole("heading", { name: "Test family" })).toBeVisible();
    await visitor.goto("/dashboard");
    const notice = visitor.getByRole("region", { name: "Notices", exact: true });
    await expect(notice).toContainText("Test family");
    await expect(visitor.getByRole("region", { name: "Family invitations" })).toHaveCount(0);
    await expect(visitor.getByRole("button", { name: /Account menu, 1 pending family invitation/ })).toBeVisible();
    const visitorHeader = visitor.locator("[data-app-header]");
    await visitorHeader.evaluate((element) => element.setAttribute("data-test-shell", "same"));
    await notice.getByRole("button", { name: "Accept invitation to Test family" }).click();
    await expect(visitor).toHaveURL(/\/family$/);
    await expect(visitorHeader).toHaveAttribute("data-test-shell", "same");
    await expect(visitor.getByRole("heading", { name: "Test family" })).toBeVisible();
    await expect(visitor.getByRole("button", { name: "Send invitation" })).toHaveCount(0);
    await expect(notice).toHaveCount(0);
    await expect(visitor.getByText(/Everyone.s budget stays private/)).toBeVisible();
    await visitor.getByRole("button", { name: "Leave family" }).click();
    await visitor.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(visitor.getByRole("heading", { name: "Test family" })).toHaveCount(0);
  } finally {
    await visitorContext.close();
  }
});
