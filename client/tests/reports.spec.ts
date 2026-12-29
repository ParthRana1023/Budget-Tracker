import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount, openLogExpense, show } from "./helpers";

// Design handoff, Reports. A brand-new account has no closed cycle yet.

test("Reports: tabs, keyboard, empty states, and habits after one expense", async ({ page }) => {
  await setUpAccount(page);
  await show(page, "Reports");
  await expect(page.getByRole("heading", { name: /Reports & analysis/ })).toBeVisible();
  await expect(page.getByRole("group", { name: "Range" }).getByRole("button")).toHaveText(["1M", "All time"]);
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
  const settings = await admin
    .from("user_settings")
    .update({ month_start_day: 1, savings_amount: 20000 })
    .eq("user_id", userId);
  expect(settings.error).toBeNull();
  const savingsChanges = await admin.from("plan_changes").delete().eq("user_id", userId).eq("field", "save_amt");
  expect(savingsChanges.error).toBeNull();
  const { error } = await admin.from("transactions").insert(
    [
      ["Market", 15000, 0],
      ["Market", 10000, -1],
      ["Market", 40000, -3],
      ["Market", 40000, -6],
      ["Market", 15000, -12],
      ["Market", 200000, -15],
      ["Bakery", 10200, 0],
      ["Bakery", 10000, -1],
      ["Cafe", 5000, 0],
      ["Cafe", 10000, -1],
      ...[-2, -4, -5, -7, -8, -9, -10, -11].map((offset) => ["Monthly entry", 100, offset]),
    ].map(([payee, amount, offset]) => ({
      user_id: userId,
      type: "expense",
      payee,
      amount,
      date: date(Number(offset)),
    })),
  );
  expect(error).toBeNull();
  const income = await admin
    .from("transactions")
    .insert({ user_id: userId, date: date(0), type: "income", amount: 100000 });
  expect(income.error).toBeNull();
  const secondDay = await admin.from("transactions").insert({
    user_id: userId,
    type: "expense",
    payee: "Calendar example",
    amount: 15000,
    date: `${date(-1).slice(0, -2)}02`,
  });
  expect(secondDay.error).toBeNull();
  const rollover = await admin.from("transactions").insert({
    user_id: userId,
    date: date(-1),
    type: "savings_transfer",
    source: "rollover",
    amount: 5000,
  });
  expect(rollover.error).toBeNull();
  await page.reload();
  await show(page, "Reports");
  const amounts = page.locator('dl[aria-label$=" amounts"]').last();
  await expect(amounts.locator("dt")).toHaveText(["Savings", "Invested", "Bills", "Debt", "Spent", "Income"]);
  await expect(amounts.getByText("₹302", { exact: true })).toBeVisible();
  await expect(amounts.locator(":scope > div").filter({ hasText: "Savings" }).locator("dd")).toHaveText("₹0");
  await expect(page.locator('dl[aria-label$=" amounts"]').nth(-2).getByText("₹50", { exact: true })).toBeVisible();
  const labels = page.locator("[data-month-row-labels] > div");
  await expect(labels).toHaveText(["Savings", "Invested", "Bills", "Debt", "Spent", "Income"]);
  await expect(labels.first()).toHaveCSS("border-bottom-width", "1px");
  await expect(page.locator("[data-month-column]").nth(1)).toHaveCSS("border-left-width", "1px");
  const [labelBox, amountBox] = await Promise.all([
    labels.first().boundingBox(),
    amounts.locator(":scope > div").first().boundingBox(),
  ]);
  expect(labelBox!.y).toBeCloseTo(amountBox!.y, 0);
  const stack = page.getByRole("button", { name: /^See entries for/ }).last();
  await expect(stack.locator('[data-month-stack] [data-grow="stack"]')).toHaveCount(5);
  await expect(stack.locator('[data-month-stack] [data-grow="stack"]').nth(3)).toHaveAttribute(
    "style",
    /var\(--debt\)/,
  );
  const incomeLine = stack.locator("[data-income-reference]");
  await expect(incomeLine).toBeVisible();
  await expect(incomeLine).toHaveCSS("border-top-style", "dashed");
  await expect(page.locator("[data-month-axis-tick]")).toHaveText(["₹0", "₹500", "₹1,000", "₹1,500", "₹2,000"]);
  const grid = page.locator("[data-month-gridline]");
  await expect(grid).toHaveCount(5);
  await expect(grid.nth(2)).toHaveCSS("opacity", "0.4");
  const [lineBox, chartBox] = await Promise.all([
    incomeLine.boundingBox(),
    stack.locator("[data-month-stack]").boundingBox(),
  ]);
  expect(lineBox!.y).toBeGreaterThan(chartBox!.y);
  expect(lineBox!.x).toBeCloseTo(chartBox!.x - 8, 0);
  expect(lineBox!.width).toBeCloseTo(chartBox!.width + 16, 0);
  await page.getByRole("tab", { name: /Spending habits/ }).click();
  await page.getByRole("button", { name: "1M", exact: true }).click();
  const row = (name: string) => page.getByRole("button", { name: new RegExp(`^${name}:`) });
  const spendBar = (name: string) => row(name).locator("[data-grow]:not([data-payee-average])");
  const averageBar = row("Market").locator("[data-payee-average]");
  await expect(spendBar("Market")).toHaveAttribute("style", /var\(--spent\)/);
  await expect(row("Market")).toContainText("Average ₹100");
  await expect(averageBar).toHaveAttribute("style", /width:\s*66\.67%/);
  await expect(row("Monthly entry")).toHaveCount(0);
  await expect(spendBar("Bakery")).toHaveAttribute("style", /var\(--warn\)/);
  await expect(spendBar("Cafe")).toHaveAttribute("style", /var\(--savings\)/);
  const calendar = page.getByRole("combobox", { name: "Spending calendar month" });
  await expect(calendar.getByRole("option")).toHaveCount(2);
  await calendar.selectOption(date(-1));
  const fills = page.locator('[data-grow="liquid"]');
  await expect(fills).toHaveCount(2);
  await expect(fills.nth(0)).toHaveAttribute("style", /height:\s*100%/);
  await expect(fills.nth(1)).toHaveAttribute("style", /height:\s*50%/);
  for (const [months, color, average] of [
    [3, "savings", "₹167"],
    [6, "warn", "₹150"],
    [12, "spent", "₹88"],
  ] as const) {
    const previousPanel = await page.locator("#rp-panel").elementHandle();
    await page.getByRole("button", { name: `${months}M`, exact: true }).click();
    await expect(page.getByText(`Previous ${months} months`, { exact: false })).toBeVisible();
    expect(await previousPanel?.evaluate((panel) => panel.isConnected)).toBe(false);
    await expect(spendBar("Market")).toHaveAttribute("style", new RegExp(`var\\(--${color}\\)`));
    await expect(row("Market")).toContainText(`Average ${average}`);
    await expect(calendar.getByRole("option")).toHaveCount(months + 1);
  }
  await page.getByRole("button", { name: "All time", exact: true }).click();
  await expect(spendBar("Market")).toHaveAttribute("style", /var\(--savings\)/);
  await expect(row("Market")).toContainText("Average ₹203");
  await expect(averageBar).toHaveAttribute("style", /width:\s*100%/);
  await expect(calendar.getByRole("option")).toHaveCount(16);
  await calendar.selectOption(date(-15));
  await calendar.selectOption(date(-12));
  await page.getByRole("button", { name: "1M", exact: true }).click();
  await expect(calendar).toHaveValue(date(0));
  await page.getByRole("button", { name: "3M", exact: true }).click();
  await page.getByRole("tab", { name: /Categories/ }).click();
  await expect(page.getByRole("heading", { name: /against 3-month average/ })).toBeVisible();

  const ranges = page.getByRole("group", { name: "Range" });
  const gap = await admin.from("transactions").delete().eq("user_id", userId).eq("date", date(-7));
  expect(gap.error).toBeNull();
  await page.reload();
  await expect(ranges.getByRole("button")).toHaveText(["1M", "3M", "6M", "All time"]);
  for (const [months, labels] of [
    [6, ["1M", "3M", "6M", "All time"]],
    [3, ["1M", "3M", "All time"]],
    [1, ["1M", "All time"]],
  ] as const) {
    const removed = await admin.from("transactions").delete().eq("user_id", userId).lt("date", date(-months));
    expect(removed.error).toBeNull();
    await page.reload();
    await expect(ranges.getByRole("button")).toHaveText([...labels]);
    await expect(ranges.getByRole("button", { name: `${months}M`, exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  }
});
