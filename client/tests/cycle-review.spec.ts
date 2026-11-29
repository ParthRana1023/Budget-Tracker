import { test, expect } from "@playwright/test";
import { setUpAccount } from "./helpers";

// Handoff v4 §8, as agreed: the review saves how this cycle's leftover is placed at payday
// (carry + savings + goals = 100%); the payday job (functions/cycle-rollover) applies it.

test("cycle review: the leftover split must add up, and is saved for payday", async ({ page }) => {
  await setUpAccount(page);
  await page.goto("/dashboard?modal=review");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: /^Review / })).toBeVisible();
  // Never chosen: it all carries over.
  await expect(dialog.getByLabel("Carry to next cycle, percent of the leftover")).toHaveValue("100");
  await expect(dialog.getByRole("status").filter({ hasText: "All placed" })).toBeVisible();

  await dialog.getByLabel("Carry to next cycle, percent of the leftover").fill("50");
  await dialog.getByLabel("Move to savings, percent of the leftover").fill("30");
  await expect(dialog.getByRole("status").filter({ hasText: "20% left" })).toBeVisible();
  await dialog.getByRole("button", { name: /^Start / }).click();
  await expect(dialog.getByRole("alert")).toContainText("Place the last 20% before saving.");

  await dialog.getByLabel("Move to savings, percent of the leftover").fill("50");
  await dialog.getByRole("button", { name: /^Start / }).click();
  await expect(
    page.getByRole("status").filter({ hasText: /is set up · 50% carries over · 50% to savings/ }),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);

  // Opening it again starts from the saved split.
  await page.goto("/dashboard?modal=review");
  await expect(page.getByRole("dialog").getByLabel("Move to savings, percent of the leftover")).toHaveValue("50");
});
