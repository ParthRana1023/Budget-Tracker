import { expect, test } from "@playwright/test";
import { asAdmin, isPhone, setUpAccount } from "./helpers";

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
    await page.getByLabel("Invite as").selectOption("teen");
    await expect(recipient).toHaveValue(invitedEmail);
    await expect(page.getByLabel("Date of birth")).toBeVisible();
    await page.getByLabel("Invite as").selectOption("adult");
    await expect(recipient).toHaveValue(invitedEmail);
    await expect(page.getByLabel("Date of birth")).toHaveCount(0);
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
    await expect(visitor.getByLabel("Invite as").getByRole("option", { name: "Adult", exact: true })).toHaveCount(0);
    await expect(notice).toHaveCount(0);
    await expect(visitor.getByText(/Everyone.s budget stays private/)).toBeVisible();
    await visitor.getByRole("button", { name: "Leave family" }).click();
    await visitor.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(visitor.getByRole("heading", { name: "Test family" })).toHaveCount(0);
  } finally {
    await visitorContext.close();
  }
});

test("a supervised teen sees the sharing notice and can record a private card purchase", async ({ page, browser }) => {
  const guardianEmail = await setUpAccount(page);
  const { admin, userId } = await asAdmin(guardianEmail);
  await page.getByRole("button", { name: /^Account menu/ }).click();
  await page.getByRole("menuitem", { name: "Family", exact: true }).click();
  await page.getByLabel("Family name").fill("Supervised test family");
  await page.getByRole("button", { name: "Create family" }).click();
  await expect(page.getByRole("heading", { name: "Supervised test family" })).toBeVisible();
  const family = await admin.from("families").select("id").eq("organizer_id", userId).single();
  if (!family.data) throw family.error;

  const email = `teen-${userId}@example.com`;
  const password = "test-teen-password-123";
  const adultOn = new Date();
  adultOn.setUTCFullYear(adultOn.getUTCFullYear() + 2);
  const reservation = await admin.rpc("reserve_supervised_enrollment", {
    p_guardian: userId,
    p_family: family.data.id,
    p_email: email,
    p_name: "Test teen",
    p_adult_on: adultOn.toISOString().slice(0, 10),
    p_verification: "local-test:playwright",
  });
  if (reservation.error) throw reservation.error;
  const provisioned = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { supervised_invitation: reservation.data },
  });
  if (provisioned.error) throw provisioned.error;

  const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const teen = await context.newPage();
    await teen.goto("/login");
    await teen.locator("#email").fill(email);
    await teen.locator("#password").fill(password);
    await teen.locator("#login-submit-btn").click();
    await expect(teen).toHaveURL(/\/teen$/);
    await expect(teen.getByRole("heading", { name: "What your guardians can see" })).toBeVisible();
    await expect(teen.getByRole("heading", { name: "Family invitation" })).toBeVisible();
    await teen.getByRole("button", { name: "Accept family invitation" }).click();
    await expect(teen).toHaveURL(/\/family$/);
    await expect(teen.getByRole("heading", { name: "Supervised test family" })).toBeVisible();
    await teen.getByRole("link", { name: "Back to your budget" }).click();
    await teen.getByLabel("Amount (₹)", { exact: true }).fill("125");
    await teen.getByLabel("Paid with").selectOption("guardian_card");
    await teen.getByLabel("Private note").fill("Private purchase note");
    await teen.getByRole("button", { name: "Save entry" }).click();
    await expect(teen.getByText("Private purchase note")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Spending by category" })).toBeVisible();
    await expect(page.getByText("Private purchase note")).toHaveCount(0);
    await teen.goto("/debts");
    await expect(teen).toHaveURL(/\/teen$/);
  } finally {
    await context.close();
  }
});
