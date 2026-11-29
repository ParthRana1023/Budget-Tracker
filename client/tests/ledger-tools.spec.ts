import { test, expect, type Page } from "@playwright/test";
import { openLogExpense, setUpAccount, show } from "./helpers";

// Handoff v4 §5-§7: ledger search, Select mode with bulk changes and Undo, split expenses.

const toast = (page: Page, text: string | RegExp) => page.getByRole("status").filter({ hasText: text });

async function logExpense(page: Page, amount: string, category: string, note: string) {
  await openLogExpense(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill(amount);
  await dialog.getByRole("button", { name: new RegExp(`^${category}`) }).click();
  await dialog.getByLabel("Note").fill(note);
  await dialog.getByRole("button", { name: /^Log ₹/ }).click();
  await expect(dialog).toHaveCount(0);
}

test("ledger: split an expense, search, bulk move / method / delete with Undo", async ({ page }) => {
  test.setTimeout(120_000);
  await setUpAccount(page);

  // A split expense: each part in its own category.
  await openLogExpense(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill("1000");
  await dialog.getByRole("button", { name: /^Groceries/ }).click();
  await dialog.getByRole("button", { name: "Split across categories" }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "₹1,000.00 left to assign" })).toBeVisible();
  await dialog.getByLabel("Part 1 amount").fill("600");
  await dialog.getByLabel("Part 2 category").selectOption({ label: "Dining out" });
  await dialog.getByLabel("Part 2 amount").fill("300");
  await dialog.getByRole("button", { name: /^Log ₹/ }).click();
  await expect(dialog.getByRole("alert")).toContainText("Assign the last ₹100.00 to a category.");
  await dialog.getByLabel("Part 2 amount").fill("400");
  await expect(dialog.getByText("Adds up to the total")).toBeVisible();
  await dialog.getByRole("button", { name: /^Log ₹/ }).click();
  await expect(toast(page, "Logged ₹1,000.00 across 2 categories")).toBeVisible();

  await logExpense(page, "450", "Fuel", "Petrol");
  await logExpense(page, "1450", "Shopping", "Shoes");

  await show(page, "Ledger");
  const split = page.getByRole("button", { name: /^Edit Groceries \+ Dining out/ });
  await expect(split).toContainText("Split · 2");

  // Search: split categories and amounts match; nothing found offers to clear.
  const search = page.getByLabel("Search the ledger");
  await search.fill("dining");
  await expect(page.getByText("1 entry match “dining” · ₹1,000.00 spent")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit Petrol/ })).toHaveCount(0);
  await search.fill("450");
  await expect(page.getByText(/^2 entries match “450”/)).toBeVisible();
  await search.fill("zzz");
  await expect(page.getByText("Nothing matches “zzz”.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).last().click();
  await expect(search).toHaveValue("");

  // Select mode: rows are checkboxes; a bulk move has one Undo.
  const selectButton = page.getByRole("button", { name: "Select", exact: true });
  await selectButton.click();
  await page.getByRole("checkbox", { name: /^Petrol/ }).click();
  await page.getByRole("checkbox", { name: /^Shoes/ }).click();
  await expect(page.getByText("2 entries selected")).toBeVisible();
  await page.getByLabel("Move to category").selectOption({ label: "Entertainment" });
  await expect(toast(page, "Moved 2 entries to Entertainment")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit Petrol/ })).toContainText("Entertainment");
  await toast(page, "Moved 2 entries").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: /^Edit Petrol/ })).toContainText("Fuel");

  await selectButton.click();
  await page.getByRole("button", { name: "Select all 3" }).click();
  await page.getByLabel("Set how it was paid").selectOption({ label: "Cash" });
  await expect(toast(page, "3 entries set to Cash")).toBeVisible();

  // Bulk delete of fewer than 5 runs at once, with Undo.
  await selectButton.click();
  await page.getByRole("button", { name: "Select all 3" }).click();
  await page.getByRole("toolbar").getByRole("button", { name: "Delete" }).click();
  await expect(toast(page, "Deleted 3 entries")).toBeVisible();
  await expect(split).toHaveCount(0);
  await toast(page, "Deleted 3 entries").getByRole("button", { name: "Undo" }).click();
  await expect(split).toContainText("Split · 2");
});
