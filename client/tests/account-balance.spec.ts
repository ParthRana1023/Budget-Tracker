import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount } from "./helpers";

// v5 Phase 2 (handoff §4, §4a): the account balance, checked against the bank. A gap is closed by
// fixing an entry's amount, never by a correction entry; Undo puts it back.

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

test("account balance: add it, check against the bank, fix an old entry, undo", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const { error } = await admin.from("transactions").insert({
    user_id: userId,
    type: "expense",
    amount: 200000,
    date: ymd(new Date()),
    note: "Coffee beans",
    payment_method: "upi",
  });
  expect(error).toBeNull();
  await page.reload();

  const card = page.getByRole("region", { name: "Account balance" });
  // No starting balance yet: the net of what's logged.
  await expect(card).toContainText("−₹2,000.00");
  await expect(card).toContainText(/Net since you started logging on \d{1,2} [A-Z][a-z]{2}:/);
  await card.getByRole("button", { name: "Add my starting balance" }).click();
  const dialog = page.getByRole("dialog", { name: "Add my starting balance" });
  await dialog.getByLabel("Balance", { exact: true }).fill("50000");
  await dialog.getByRole("button", { name: "Save balance" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Balance set to ₹50,000.00" })).toBeVisible();
  // Today's ₹2,000 spend is counted from the "as of" day.
  await expect(card).toContainText("₹48,000.00");

  // The bank shows ₹500 less: on to fixing entries.
  await card.getByRole("button", { name: "Check against my bank" }).click();
  const check = page.getByRole("dialog", { name: "Check against my bank" });
  await expect(check).toContainText("From your entries, you should have ₹48,000.00.");
  await check.getByLabel("Balance your bank shows").fill("47500");
  await expect(check.getByRole("status").filter({ hasText: "Difference" })).toContainText("−₹500.00");
  await check.getByRole("button", { name: "Next: fix entries" }).click();

  const fix = page.getByRole("dialog", { name: "Fix old entries" });
  await expect(fix).toContainText("₹500.00 went out, not logged");
  await fix.getByRole("checkbox", { name: /^Coffee beans/ }).click();
  await expect(fix.getByLabel("Correct amount")).toHaveValue("2,500");
  await expect(fix).toContainText("Takes ₹500.00 from your balance");
  await expect(fix.getByText("Matches your bank")).toBeVisible();
  await fix.getByRole("button", { name: "Save 1 change" }).click();

  const toast = page.getByRole("status").filter({ hasText: "Updated 1 entry · matches your bank" });
  await expect(toast).toBeVisible();
  await expect(card).toContainText("₹47,500.00");
  await expect(card).toContainText("Matches your bank (checked today)");

  // Undo: the old amount is back, and so is the gap.
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(card).toContainText("₹48,000.00");
  await expect(card).toContainText("Your bank showed ₹47,500.00 today, ₹500.00 less than your entries.");
  await expect(card.getByRole("button", { name: "Fix old entries" })).toBeVisible();

  // Spending logged after the check moves the balance, not the gap with the bank.
  const later = await admin.from("transactions").insert({
    user_id: userId,
    type: "expense",
    amount: 100000,
    date: ymd(new Date()),
    note: "Lunch",
    payment_method: "upi",
  });
  expect(later.error).toBeNull();
  await page.reload();
  await expect(card).toContainText("₹47,000.00");
  await expect(card).toContainText("Your bank showed ₹47,500.00 today, ₹500.00 less than your entries.");
});

test("account balance: a weekly reminder to check against the bank", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 8);
  const { error } = await admin
    .from("user_settings")
    .update({ balance_amount: 1000000, balance_as_of: ymd(weekAgo) })
    .eq("user_id", userId);
  expect(error).toBeNull();
  await page.reload();

  const card = page.getByRole("region", { name: "Account balance" });
  await expect(card.getByTestId("bank-reminder")).toHaveText(
    "You haven’t checked this against your bank yet. A weekly check catches anything you missed logging.",
  );
  await card.getByRole("button", { name: "Check against my bank" }).click();
  const check = page.getByRole("dialog", { name: "Check against my bank" });
  await check.getByLabel("Balance your bank shows").fill("10000");
  await check.getByRole("button", { name: "Done" }).click();
  await expect(card).toContainText("Matches your bank (checked today)");
  await expect(card.getByTestId("bank-reminder")).toHaveCount(0);
});
