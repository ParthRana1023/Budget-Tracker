import { test, expect } from "@playwright/test";
import { asAdmin, openLogExpense, setUpAccount } from "./helpers";

// v8 handoff §5 "Yourself is never a person": you're the fixed You row in every split and trip, so
// me, you, myself… and the profile's full or first name are refused in every name field.

test("yourself is never a person: split, trip and People refuse your names", async ({ page }) => {
  test.setTimeout(90_000);
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  expect(
    (await admin.from("user_settings").update({ display_name: "Asha Verma" }).eq("user_id", userId)).error,
  ).toBeNull();
  await page.reload();

  // Log expense › Others owe me part of this.
  await openLogExpense(page);
  const ex = page.getByRole("dialog", { name: "Log expense" });
  await ex.getByRole("switch", { name: "Others owe me part of this" }).click();
  await ex.getByLabel("Add a person").fill("Me");
  await ex.getByRole("button", { name: "Add", exact: true }).click();
  await expect(ex.getByRole("alert")).toHaveText("You’re already included. Your share is the You row.");
  await ex.getByLabel("Add a person").fill("asha");
  await ex.getByRole("button", { name: "Add", exact: true }).click();
  await expect(ex.getByRole("alert")).toHaveText("You’re already included. Your share is the You row.");
  await ex.getByLabel("Add a person").fill("Riya");
  await expect(ex.getByRole("alert")).toHaveCount(0);
  await ex.getByRole("button", { name: "Add", exact: true }).click();
  await expect(ex.getByRole("button", { name: "✓ Riya" })).toBeVisible();

  // New trip: a fixed ✓ You chip, and your names are refused.
  await page.goto("/trips");
  await page.getByRole("button", { name: "New trip" }).click();
  const form = page.getByRole("dialog", { name: "Where are you going?" });
  await expect(form.getByTitle("You’re on every trip")).toHaveText("You");
  await expect(form.getByRole("button", { name: "Remove You" })).toHaveCount(0);
  await expect(form).toContainText("You’re always included. Add the others;");
  await form.getByPlaceholder("Add a name").fill("myself");
  await form.getByPlaceholder("Add a name").press("Enter");
  await expect(form.getByRole("alert")).toHaveText("You’re already on this trip.");
  await expect(form.getByRole("button", { name: "Remove myself" })).toHaveCount(0);

  // People › Add person.
  await page.goto("/people");
  await page.getByRole("button", { name: "Add person" }).click();
  const add = page.getByRole("dialog", { name: "Add person" });
  await add.getByLabel("Name").fill("Asha Verma");
  await add.getByRole("button", { name: "Add person" }).click();
  await expect(add.getByRole("alert")).toHaveText("That’s you. People is for the others you split with.");
});
