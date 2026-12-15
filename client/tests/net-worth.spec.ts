import { test, expect } from "@playwright/test";
import { setUpAccount } from "./helpers";

// v12 UI-3 (handoff Net worth): before a bank balance there's no total, only what it would be
// without the bank; a month that wasn't tracked can be filled in by hand, and made a gap again.

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

test("net worth: no bank balance yet, then fill a gap and make it a gap again", async ({ page }) => {
  test.setTimeout(90_000);
  await setUpAccount(page);
  await page.goto("/net-worth");
  await expect(page.getByRole("heading", { name: "Net worth", level: 1 })).toBeVisible();
  await expect(page.getByText("Add what’s in your bank and your net worth fills in.")).toBeVisible();
  await expect(page.getByText(/^Without the bank it’s .*, so it isn’t shown yet\.$/)).toBeVisible();
  await expect(page.getByText("Waiting for your bank balance")).toBeVisible();

  // Last month wasn't tracked: fill it in.
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  const month = `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  const short = MONTHS[d.getMonth()].slice(0, 3);
  await page.getByRole("radio", { name: `${month}, not tracked` }).click();
  await expect(page).toHaveURL(/\?m=\d{4}-\d{2}/);
  await page.getByRole("button", { name: `Add ${short} balances` }).click();
  const sheet = page.getByRole("dialog", { name: month });
  await sheet.getByRole("button", { name: `Save ${short}` }).click();
  await expect(sheet.getByText("Add at least what was in your bank that month.")).toBeVisible();
  await sheet.getByLabel("Bank").fill("50000");
  await sheet.getByLabel("Card dues").fill("2000");
  await expect(sheet).toContainText("₹48,000");
  await sheet.getByRole("button", { name: `Save ${short}` }).click();
  await expect(page.getByRole("status").filter({ hasText: `${month} added` })).toBeVisible();
  await expect(page.getByText(`${month} · filled in by you`)).toBeVisible();
  await expect(page.getByText("₹48,000", { exact: true })).toBeVisible();

  // Change it: make it a gap again.
  await page.getByRole("button", { name: `Change ${short} balances` }).click();
  await page.getByRole("dialog", { name: month }).getByRole("button", { name: "Make it a gap again" }).click();
  await expect(page.getByRole("status").filter({ hasText: `${month} is a gap again` })).toBeVisible();
  await expect(page.getByRole("button", { name: `Add ${short} balances` })).toBeVisible();

  // The Dashboard tile: no total yet; "Add my balance" opens the Account balance sheet.
  await page.goto("/dashboard");
  const tile = page.getByRole("region", { name: "Net worth" });
  await expect(tile).toContainText("Add your bank balance and your net worth fills in.");
  await tile.getByRole("button", { name: "Add my balance" }).click();
  await expect(page.getByRole("dialog", { name: "Add my starting balance" })).toBeVisible();
});
