import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount, show } from "./helpers";

// v5 Phase 3 (handoff §4 "Use this money"): a reached goal's money pays for an expense that stays
// out of safe to spend; the goal stays reached and shows what was used. Undo gives it back.

test("use a reached goal's money: Log expense paid from the goal", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const { data: goal, error } = await admin
    .from("savings_goals")
    .insert({ user_id: userId, name: "Holiday", target_amount: 6000000 })
    .select("id")
    .single();
  expect(error).toBeNull();
  expect(
    (await admin.from("goal_contributions").insert({ user_id: userId, goal_id: goal!.id, amount: 6000000 })).error,
  ).toBeNull();
  await page.reload();
  await show(page, "Goals");

  // A reached goal sits under "Show 1 finished goal" (v8 §1.5).
  const row = page.locator('[data-testid="goal-row"][data-name="Holiday"]');
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "Show 1 finished goal" }).click();
  await expect(row).toContainText("Goal reached");
  await row.getByRole("button", { name: "Use the ₹60,000 in Holiday" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Paid from Holiday · ₹60,000 in it");
  await expect(dialog).toContainText("Comes out of the goal, not your safe to spend.");
  await expect(dialog.getByLabel("Amount")).toHaveValue("60,000");
  await dialog
    .getByRole("button", { name: /^Groceries/ })
    .first()
    .click();

  // More than the goal holds is refused.
  await dialog.getByLabel("Amount").fill("70000");
  await dialog.getByRole("button", { name: /^Log ₹/ }).click();
  await expect(
    dialog.getByText("That’s more than the ₹60,000 in Holiday. Lower the amount or remove the goal."),
  ).toBeVisible();

  await dialog.getByLabel("Amount").fill("45000");
  await expect(dialog).toContainText("₹15,000 stays in Holiday.");
  await dialog.getByRole("button", { name: /^Log ₹/ }).click();

  const toast = page.getByRole("status").filter({ hasText: "Paid ₹45,000 from Holiday · safe to spend unchanged" });
  await expect(toast).toBeVisible();
  await expect(row).toContainText("₹15,000 left of ₹60,000");
  await expect(row).toContainText("Goal reached · ₹45,000 used");
  await expect(row.getByRole("button", { name: "Use the ₹15,000 in Holiday" })).toBeVisible();

  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(row).toContainText("₹60,000 of ₹60,000");
});

test("add money to a goal from savings I already have: safe to spend unchanged", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  expect(
    (await admin.from("savings_goals").insert({ user_id: userId, name: "Car", target_amount: 50000000 })).error,
  ).toBeNull();
  await page.reload();
  const hero = page.getByTestId("safe-to-spend");
  const before = await hero.textContent();
  await show(page, "Goals");

  const row = page.locator('[data-testid="goal-row"][data-name="Car"]');
  await row.getByRole("button", { name: "Add money to Car" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill("100000");
  await dialog.getByRole("radio", { name: "Savings I already have" }).click();
  await expect(dialog).toContainText("Safe to spend and this cycle’s savings don’t change");
  await dialog.getByRole("button", { name: "Move ₹1,00,000" }).click();

  await expect(
    page.getByRole("status").filter({ hasText: "Moved ₹1,00,000 of earlier savings to Car · safe to spend unchanged" }),
  ).toBeVisible();
  await expect(row).toContainText("₹1,00,000 of ₹5,00,000");
  await show(page, "Home");
  await expect(hero).toHaveText(before ?? "");
});
