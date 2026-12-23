import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount, openLogExpense, show } from "./helpers";

// Design handoff, Reports. A brand-new account has no closed cycle yet.

test("Reports: tabs, keyboard, empty states, and habits after one expense", async ({ page }) => {
  await setUpAccount(page);
  await show(page, "Reports");
  await expect(page.getByRole("heading", { name: /Reports & analysis/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your first report arrives after a few entries." })).toBeVisible();

  await page.getByRole("tab", { name: /Overview/ }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: /Spending habits/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "Patterns need a few weeks of entries." })).toBeVisible();
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: /Plan ahead/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "Forecasts start after your first cycle." })).toBeVisible();

  // One flexible expense fills the habits tab.
  await show(page, "Home");
  await openLogExpense(page);
  await page.getByRole("dialog").getByLabel("Amount").fill("640");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Groceries/ })
    .click();
  await page.getByRole("dialog").getByLabel("Payee").fill("Swiggy");
  await page.getByRole("dialog").getByRole("button", { name: "Log ₹640" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await show(page, "Reports");
  await page.getByRole("tab", { name: /Spending habits/ }).click();
  await expect(page.getByRole("heading", { name: "Spending pace" })).toBeVisible();
  await page.getByRole("button", { name: "Swiggy: ₹640" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toContainText("Swiggy");
  await expect(drawer).toContainText("₹640");
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
});

test("Reports range updates payee comparisons and category history", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const today = new Date();
  const date = (offset: number) => {
    const month = new Date(today.getFullYear(), today.getMonth() + offset, 1);
    return `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-01`;
  };
  const settings = await admin.from("user_settings").update({ month_start_day: 1 }).eq("user_id", userId);
  expect(settings.error).toBeNull();
  const { error } = await admin.from("transactions").insert(
    [
      ["Market", 15000, 0],
      ["Market", 10000, -1],
      ["Market", 40000, -3],
      ["Bakery", 10200, 0],
      ["Bakery", 10000, -1],
      ["Cafe", 5000, 0],
      ["Cafe", 10000, -1],
    ].map(([payee, amount, offset]) => ({
      user_id: userId,
      type: "expense",
      payee,
      amount,
      date: date(Number(offset)),
    })),
  );
  expect(error).toBeNull();
  await page.reload();
  await show(page, "Reports");
  await page.getByRole("tab", { name: /Spending habits/ }).click();
  await page.getByRole("button", { name: "1M", exact: true }).click();
  const row = (name: string) => page.getByRole("button", { name: new RegExp(`^${name}:`) });
  await expect(row("Market").locator("[data-grow]")).toHaveAttribute("style", /var\(--spent\)/);
  await expect(row("Bakery").locator("[data-grow]")).toHaveAttribute("style", /var\(--warn\)/);
  await expect(row("Cafe").locator("[data-grow]")).toHaveAttribute("style", /var\(--savings\)/);
  await page.getByRole("button", { name: "3M", exact: true }).click();
  await expect(row("Market").locator("[data-grow]")).toHaveAttribute("style", /var\(--savings\)/);
  await page.getByRole("tab", { name: /Categories/ }).click();
  await expect(page.getByRole("heading", { name: /against 3-month average/ })).toBeVisible();
});
