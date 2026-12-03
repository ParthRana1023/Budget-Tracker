import { test, expect, type Page } from "@playwright/test";
import { openLogExpense, setUpAccount, show } from "./helpers";

// Handoff v6 §3: reorder entries within a day with the grip's arrow keys or a drag; the order is
// saved (reorder_day), has Undo, and survives a reload. Hidden while searching.

const toast = (page: Page, text: string | RegExp) => page.getByRole("status").filter({ hasText: text });
const grip = (page: Page, note: string) => page.getByRole("button", { name: new RegExp(`^Reorder ${note},`) });
const at = (page: Page, note: string, n: number) =>
  expect(grip(page, note)).toHaveAccessibleName(new RegExp(`^Reorder ${note}, position ${n} of 3 on Today\\.`));

async function logExpense(page: Page, amount: string, note: string) {
  await openLogExpense(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill(amount);
  await dialog.getByRole("button", { name: /^Groceries/ }).click();
  await dialog.getByLabel("Note").fill(note);
  await dialog.getByRole("button", { name: /^Log ₹/ }).click();
  await expect(dialog).toHaveCount(0);
}

test("ledger: reorder a day with the keyboard and a drag, Undo, kept after reload", async ({ page }) => {
  test.setTimeout(120_000);
  await setUpAccount(page);
  await logExpense(page, "100", "Alpha");
  await logExpense(page, "200", "Bravo");
  await logExpense(page, "300", "Charlie");
  await show(page, "Ledger");

  // Never placed: newest first.
  await at(page, "Charlie", 1);
  await at(page, "Bravo", 2);
  await at(page, "Alpha", 3);

  // Keyboard: ↓ moves one place, focus stays on the moved grip; Undo puts it back.
  await grip(page, "Charlie").focus();
  await page.keyboard.press("ArrowDown");
  await expect(toast(page, "Order saved for Today")).toBeVisible();
  await at(page, "Charlie", 2);
  await at(page, "Bravo", 1);
  await expect(grip(page, "Charlie")).toBeFocused();
  await toast(page, "Order saved for Today").getByRole("button", { name: "Undo" }).click();
  await at(page, "Charlie", 1);
  await at(page, "Bravo", 2);

  // Drag Alpha's grip above Charlie.
  const from = await grip(page, "Alpha").boundingBox();
  const top = await grip(page, "Charlie").boundingBox();
  if (!from || !top) throw new Error("no grip");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++)
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + ((top.y - 10 - from.y) * i) / 10);
  await page.mouse.up();
  await expect(toast(page, "Order saved for Today").last()).toBeVisible();
  await at(page, "Alpha", 1);
  await at(page, "Charlie", 2);
  await at(page, "Bravo", 3);

  await page.reload();
  await show(page, "Ledger");
  await at(page, "Alpha", 1);
  await at(page, "Bravo", 3);

  // A row tap after all that still opens the entry.
  await page.getByRole("button", { name: /^Edit Bravo/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");

  // No grips while searching.
  await page.getByLabel("Search the ledger").fill("Alpha");
  await expect(page.getByRole("button", { name: /^Reorder / })).toHaveCount(0);
});
