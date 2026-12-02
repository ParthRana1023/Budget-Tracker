import { test, expect, Page } from "@playwright/test";
import { openLogExpense, openRecordIncome, setUpAccount } from "./helpers";

// Design handoff, Dashboard → Popups. Every test starts from setUpAccount:
// ₹1,00,000 pay, 20% savings, ₹28,000 rent, ₹10,000 groceries limit, no salary recorded yet.

const dialog = (page: Page) => page.getByRole("dialog");
const toast = (page: Page, text: string | RegExp) => page.getByRole("status").filter({ hasText: text });
const safe = (page: Page) => page.getByTestId("safe-to-spend");

async function logExpense(
  page: Page,
  amount: string,
  category: string,
  extra?: (d: ReturnType<typeof dialog>) => Promise<void>,
) {
  await openLogExpense(page);
  await dialog(page).getByLabel("Amount").fill(amount);
  await dialog(page)
    .getByRole("button", { name: new RegExp(`^${category}`) })
    .click();
  if (extra) await extra(dialog(page));
  await dialog(page)
    .getByRole("button", { name: /^Log ₹/ })
    .click();
  await expect(dialog(page)).toHaveCount(0);
}

test.describe("Popups", () => {
  test("Log expense: checks, preview, save and Undo", async ({ page }) => {
    await setUpAccount(page);
    await openLogExpense(page);
    await dialog(page).getByRole("button", { name: "Log expense" }).click();
    await expect(dialog(page).getByRole("alert")).toContainText("Enter an amount above ₹0.");
    await dialog(page).getByRole("button", { name: "+500" }).click();
    await expect(dialog(page).getByLabel("Amount")).toHaveValue("500");
    await dialog(page).getByRole("button", { name: "Log ₹500" }).click();
    await expect(dialog(page).getByRole("alert")).toContainText("Pick a category.");
    await dialog(page)
      .getByRole("button", { name: /^Groceries/ })
      .click();
    await expect(dialog(page).getByText("After this")).toBeVisible();
    // No income recorded yet, so safe to spend stays at ₹0.
    await expect(dialog(page)).toContainText("nothing left to spend this cycle");
    await dialog(page).getByLabel("Payee").fill("DMart");
    await dialog(page).getByRole("button", { name: "Log ₹500" }).click();

    await expect(toast(page, "Logged ₹500 to Groceries")).toBeVisible();
    await expect(page.locator('[data-testid="budget-row"][data-name="Groceries"]')).toContainText("₹500 / ₹10,000");
    await expect(page.getByRole("button", { name: /Edit Groceries, − ₹500/ })).toBeVisible();

    await toast(page, "Logged ₹500").getByRole("button", { name: "Undo" }).click();
    await expect(page.locator('[data-testid="budget-row"][data-name="Groceries"]')).toContainText("₹0 / ₹10,000");
  });

  test("Record income raises safe to spend; Salary or Other income, always received", async ({ page }) => {
    await setUpAccount(page);
    await openRecordIncome(page);
    await dialog(page).getByLabel("Amount").fill("100000");
    await expect(dialog(page)).toContainText("+₹1,00,000");
    await dialog(page).getByRole("button", { name: "Save ₹1,00,000" }).click();
    await expect(toast(page, "Added ₹1,00,000 to this cycle’s income")).toBeVisible();
    // 1,00,000 − 20,000 savings − 28,000 rent
    await expect(safe(page)).toHaveText("₹52,000", { timeout: 5_000 });

    // v5 §8: no variable pay, no Expected later, no on-hold or reserve cards.
    await openRecordIncome(page);
    await expect(dialog(page).getByRole("radio")).toHaveText(["Salary", "Other income"]);
    await expect(dialog(page).getByText("Expected later")).toHaveCount(0);
    await dialog(page).getByRole("radio", { name: "Other income" }).click();
    await dialog(page).getByLabel("Amount").fill("6000");
    await dialog(page).getByLabel("Source").fill("Annual bonus");
    await dialog(page).getByRole("button", { name: "Save ₹6,000" }).click();
    await expect(toast(page, "Added ₹6,000 to this cycle’s income")).toBeVisible();
    await expect(safe(page)).toHaveText("₹58,000", { timeout: 5_000 });
    await expect(page.getByText("On hold", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Annual bills reserve")).toHaveCount(0);
  });

  test("Edit entry and delete it", async ({ page }) => {
    await setUpAccount(page);
    await logExpense(page, "800", "Groceries");
    await page.getByRole("button", { name: /Edit Groceries, − ₹800/ }).click();
    await expect(dialog(page)).toContainText("Edit entry");
    await dialog(page).getByLabel("Amount").fill("650");
    await dialog(page).getByRole("button", { name: "Save changes" }).click();
    await expect(toast(page, "Entry updated")).toBeVisible();
    await page.getByRole("button", { name: /Edit Groceries, − ₹650/ }).click();
    // Deleted at once, with Undo (handoff v4 §9).
    await dialog(page).getByRole("button", { name: "Delete this entry" }).click();
    await expect(page.getByRole("button", { name: /Edit Groceries/ })).toHaveCount(0);
    await toast(page, "Deleted Groceries").getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("button", { name: /Edit Groceries, − ₹650/ })).toBeVisible();
  });

  test("Categories: changes apply on close, with Undo", async ({ page }) => {
    await setUpAccount(page);
    await page.getByRole("button", { name: "Manage" }).click();
    await dialog(page).getByLabel("Groceries name").fill("Food");
    await dialog(page).getByLabel("New category name").fill("Pets");
    await dialog(page).getByLabel("Monthly limit", { exact: true }).fill("2000");
    await dialog(page).getByRole("button", { name: "Add", exact: true }).click();
    await dialog(page)
      .getByRole("tab", { name: /Fixed bills/ })
      .click();
    await dialog(page).getByLabel("Rent monthly amount").fill("");
    await dialog(page).getByRole("button", { name: "Done" }).click();
    await expect(dialog(page).getByRole("alert")).toContainText("Rent needs a monthly amount above ₹0.");
    await dialog(page).getByLabel("Rent monthly amount").fill("30000");
    await page.keyboard.press("Escape");

    await expect(toast(page, "Categories updated")).toBeVisible();
    await expect(page.locator('[data-testid="budget-row"][data-name="Food"]')).toBeVisible();
    await expect(page.locator('[data-testid="budget-row"][data-name="Pets"]')).toContainText("₹0 / ₹2,000");
    await toast(page, "Categories updated").getByRole("button", { name: "Undo" }).click();
    await expect(page.locator('[data-testid="budget-row"][data-name="Groceries"]')).toBeVisible();
    await expect(page.locator('[data-testid="budget-row"][data-name="Pets"]')).toHaveCount(0);
  });

  test("Recurring: due items wait for Record, can be skipped, and edited", async ({ page }) => {
    await setUpAccount(page);
    // A monthly gym fee due on the 1st, then this month's entry removed: it is now due.
    await logExpense(page, "1500", "Dining out", async (d) => {
      await d.getByLabel("Note").fill("Gym");
      await d.getByRole("switch", { name: "Repeat every month" }).click();
      await d.getByLabel("Due on day").fill("1");
    });
    await expect(page.locator('[data-testid="recurring-row"][data-name="Gym"]')).toContainText("Recorded");
    await page.getByRole("button", { name: /Edit Gym, − ₹1,500/ }).click();
    await dialog(page).getByRole("button", { name: "Delete this entry" }).click();

    const notices = page.getByRole("region", { name: "Notices" });
    await expect(notices).toContainText("Gym");
    await notices.getByRole("button", { name: "Skip Gym this month" }).click();
    await expect(page.locator('[data-testid="recurring-row"][data-name="Gym"]')).toContainText("Skipped this month");
    await toast(page, "Skipped Gym").getByRole("button", { name: "Undo" }).click();
    await notices.getByRole("button", { name: "Record Gym" }).click();
    await expect(toast(page, "Recorded Gym · ₹1,500")).toBeVisible();
    await expect(page.locator('[data-testid="recurring-row"][data-name="Gym"]')).toContainText("Recorded");

    await page.getByRole("button", { name: "Edit Gym", exact: true }).click();
    await dialog(page).getByLabel("Name").fill("Gym membership");
    await dialog(page).getByRole("button", { name: "Save changes" }).click();
    await expect(page.locator('[data-testid="recurring-row"][data-name="Gym membership"]')).toBeVisible();
  });
});
