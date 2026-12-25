import { expect, test } from "@playwright/test";
import { asAdmin, isPhone, setUpAccount } from "./helpers";

test("adult Family invites are bound to the recipient and separate from the ledger", async ({ page, browser }) => {
  await setUpAccount(page);
  const visitorContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const visitor = await visitorContext.newPage();
    const invitedEmail = await setUpAccount(visitor);
    if (isPhone(page)) await page.getByRole("navigation", { name: "Main" }).getByText("More", { exact: true }).click();
    await page.getByRole("link", { name: "Family", exact: true }).click();
    await page.getByLabel("Family name").fill("Test family");
    await page.getByRole("button", { name: "Create family" }).click();
    await expect(page.getByRole("heading", { name: "Test family" })).toBeVisible();
    await page.getByLabel("Invite an adult").fill(invitedEmail);
    await page.getByRole("button", { name: "Create invite" }).click();
    const link = page.getByRole("textbox", { name: "Invitation link" });
    await expect(link).toBeVisible();
    const invitation = await link.inputValue();

    await page.goto(invitation);
    await page.getByRole("button", { name: "Accept", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("different email address");

    await visitor.goto(invitation);
    await visitor.getByRole("button", { name: "Accept", exact: true }).click();
    await expect(visitor).toHaveURL(/\/family$/);
    await expect(visitor.getByRole("heading", { name: "Test family" })).toBeVisible();
    await expect(visitor.getByLabel("Invite an adult")).toHaveCount(0);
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
  if (isPhone(page)) await page.getByRole("navigation", { name: "Main" }).getByText("More", { exact: true }).click();
  await page.getByRole("link", { name: "Family", exact: true }).click();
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
    await teen.getByRole("button", { name: "Accept supervised account" }).click();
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
