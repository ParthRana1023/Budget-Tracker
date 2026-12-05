import { test, expect, type Page } from "@playwright/test";
import { asAdmin, openLogExpense, openRecordIncome, setUpAccount, show } from "./helpers";

// Handoff v6 §2, §4, §5: cash in hand. Start tracking, withdraw, spend and receive cash, then a
// count that comes up short logs the gap as a cash expense; a low reminder shows on the tile.

const tile = (page: Page) => page.getByRole("region", { name: "Cash in hand" });
const bank = (page: Page) => page.getByRole("region", { name: "Account balance" });
const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const toast = (page: Page, text: string | RegExp) => page.getByRole("status").filter({ hasText: text });

test("cash in hand: start, withdraw, cash spending and income, a short count, low reminder", async ({ page }) => {
  test.setTimeout(120_000);
  const email = await setUpAccount(page);
  await show(page, "Home");

  await tile(page).getByRole("button", { name: "Add my cash" }).click();
  let dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Cash in hand" })).toBeVisible();
  await dialog.getByLabel("Cash in your wallet now").fill("1500");
  await dialog.getByRole("button", { name: "Start tracking" }).click();
  await expect(toast(page, "Cash in hand set to ₹1,500")).toBeVisible();
  await expect(tile(page)).toContainText("₹1,500");
  await expect(tile(page)).toContainText("Counted today.");

  // Withdraw with no starting balance: the line says the balance goes down.
  await tile(page).getByRole("button", { name: "Withdraw" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "₹2,000" }).click();
  await expect(dialog).toContainText(
    "Your account balance goes down by the same amount · Safe to spend stays the same",
  );

  // With a balance of ₹10,000: a withdrawal takes it to ₹8,000; cash spending and income don't touch it.
  const { admin, userId } = await asAdmin(email);
  const set = await admin
    .from("user_settings")
    .update({ balance_amount: 1000000, balance_as_of: ymd(new Date()) })
    .eq("user_id", userId);
  expect(set.error).toBeNull();
  await page.reload();
  await expect(bank(page)).toContainText("₹10,000");
  await tile(page).getByRole("button", { name: "Withdraw" }).click();
  dialog = page.getByRole("dialog");
  // Cash is whole rupees: the decimal point can't be typed.
  await dialog.locator("#wd-amt").fill("500.50");
  await expect(dialog.locator("#wd-amt")).toHaveValue("500");
  await dialog.getByRole("button", { name: "₹2,000" }).click();
  await expect(dialog).toContainText("Account balance ₹10,000 → ₹8,000 · Safe to spend stays the same");
  await expect(dialog.getByRole("status").filter({ hasText: "Cash in hand after" })).toContainText("₹3,500");
  await dialog.getByRole("button", { name: "Withdraw ₹2,000" }).click();
  await expect(toast(page, "₹2,000 moved to cash")).toBeVisible();
  await expect(tile(page)).toContainText("₹3,500");
  await expect(bank(page)).toContainText("₹8,000");

  // A cash expense comes off it; the Cash box shows the wallet now and after.
  await openLogExpense(page);
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill("1620");
  await dialog.getByRole("button", { name: /^Groceries/ }).click();
  await dialog.getByRole("radio", { name: "Cash" }).click();
  const box = dialog.getByRole("status").filter({ hasText: "Cash in hand" });
  await expect(box).toContainText("₹3,500");
  await expect(box).toContainText("After this ₹1,880");
  await dialog.getByLabel("Amount").fill("5000");
  await expect(box).toContainText("After this −₹1,500");
  await expect(box).toContainText("That’s ₹1,500 more than the cash you have.");
  // Paise in a cash expense: Log stays off and says why.
  await dialog.getByLabel("Amount").fill("1620.50");
  await expect(dialog.getByRole("button", { name: /^Log ₹/ })).toBeDisabled();
  await expect(dialog.getByRole("alert")).toHaveText("Cash comes in whole amounts. Leave out the decimals.");
  await dialog.getByLabel("Amount").fill("1620");
  await dialog.getByRole("button", { name: /^Log ₹/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(tile(page)).toContainText("₹1,880");
  await expect(tile(page)).toContainText("₹1,620 spent in cash since");

  // Cash income goes into it.
  await openRecordIncome(page);
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill("500");
  await dialog.getByRole("radio", { name: "Other income" }).click();
  await dialog.getByRole("switch", { name: "Received in cash" }).click();
  await dialog.getByRole("button", { name: /^Save ₹/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(tile(page)).toContainText("₹2,380");

  // Count: ₹730 short, logged in a category; reminder raised above what's left.
  await tile(page).getByRole("button", { name: "Count my cash" }).click();
  dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Expected ₹2,380");
  await dialog.getByLabel("Cash in your wallet now").fill("1650");
  await expect(dialog).toContainText("₹730 less than expected. Where did it go?");
  await dialog.getByRole("button", { name: "Save count" }).click();
  await expect(dialog).toContainText("Pick where the cash went.");
  await dialog.getByRole("radio", { name: "Groceries" }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "Safe to spend after" })).toBeVisible();
  await dialog.getByLabel("Remind me when cash drops below").fill("2000");
  await dialog.getByRole("button", { name: "Save count" }).click();
  await expect(toast(page, "Logged ₹730 of cash spending")).toBeVisible();
  await expect(tile(page)).toContainText("₹1,650");
  await expect(tile(page)).toContainText("Running low. Below your ₹2,000 reminder.");
  await expect(bank(page)).toContainText("₹8,000");

  // Ledger: the withdrawal is a transfer, found by the Cash filter; the gap is a cash expense.
  await show(page, "Ledger");
  await expect(page.getByRole("button", { name: /^Edit ATM withdrawal, ⇄ ₹2,000/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit Unrecorded cash spending, − ₹730/ })).toBeVisible();
});
