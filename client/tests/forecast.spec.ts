import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount, show } from "./helpers";
import { cycleFor, paySchedule } from "../src/lib/periods.mjs";
import { addDaysStr } from "../src/lib/cycle.mjs";

// v13: forecast UI (one-cycle limits, Until payday band, insight cards, ranked suggestions).

test("one-cycle limit: changes this cycle's limit only and says so", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const { data: settings } = await admin.from("user_settings").select("*").eq("user_id", userId).single();
  const start = cycleFor(new Date(), paySchedule(settings)).startStr;
  const { data: cat } = await admin
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("name", "Groceries")
    .single();

  // One for this cycle, one for a cycle long gone that must not apply, plus one prior-cycle entry
  // so Reports shows both this cycle's overridden budget and next cycle's unchanged base limit.
  const { error } = await admin.from("category_cycle_limits").insert([
    { user_id: userId, category_id: cat!.id, cycle_start: start, monthly_limit: 600000 },
    { user_id: userId, category_id: cat!.id, cycle_start: "2020-01-01", monthly_limit: 100 },
  ]);
  expect(error).toBeNull();
  const { error: txErr } = await admin
    .from("transactions")
    .insert({ user_id: userId, type: "expense", category_id: cat!.id, amount: 150000, date: addDaysStr(start, -5) });
  expect(txErr).toBeNull();

  await page.reload();
  await show(page, "Budgets");
  await expect(page.getByTestId("cycle-only")).toHaveText("₹6,000 for this cycle only · usually ₹10,000");

  await show(page, "Reports");
  await expect(page.getByText(/of ₹6,000 budget/)).toBeVisible();
  await page.getByRole("tab", { name: /Plan ahead/ }).click();
  await expect(page.getByText("Your flexible limits").locator("..")).toContainText("₹10,000");

  // The plan itself is untouched.
  const { data: base } = await admin.from("categories").select("monthly_limit").eq("id", cat!.id).single();
  expect(Number(base!.monthly_limit)).toBe(1000000);
});

/** Four finished monthly cycles of everyday spending, an entry every 3 days, amounts that vary. */
async function seedHistory(email: string) {
  const { admin, userId } = await asAdmin(email);
  const { data: cat } = await admin
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("name", "Groceries")
    .single();
  const flex = cat!.id;
  const t = new Date();
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const rows = [];
  for (let m = 1; m <= 4; m++)
    for (let d = 1; d <= 28; d += 3)
      rows.push({
        user_id: userId,
        type: "expense",
        category_id: flex,
        amount: 50000 + ((d * 37 + m * 11) % 40) * 2500,
        date: iso(new Date(t.getFullYear(), t.getMonth() - m, d)),
      });
  const { error } = await admin.from("transactions").insert(rows);
  if (error) throw error;
  return { admin, userId, flex };
}

test("Until payday: no range in the first cycle", async ({ page }) => {
  await setUpAccount(page);
  const run = page.locator("#run");
  await expect(run.getByText(/Learning your pattern · cycle \d/)).toBeVisible();
  await expect(run.getByTestId("run-range")).toContainText("No range yet");
  await expect(run.getByText("Big buys aren’t predicted")).toBeVisible();
  await expect(run.getByTestId("run-band")).toHaveCount(0);
  await expect(run.getByText("Likely range")).toHaveCount(0);
});

test("Until payday: a likely range from past cycles, and likely short with its marker", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId, flex } = await seedHistory(email);
  await page.goto("/dashboard?scroll=run");
  const run = page.locator("#run");
  await expect(run.getByTestId("run-band")).toHaveCount(1);
  await expect(run.getByText("Likely range")).toBeVisible();
  await expect(run.getByTestId("run-range")).toContainText(/Likely to end between|Likely short by/);
  await expect(run.getByText(/Forecasts within ±\d+% for you/)).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard$/);

  // A big spend today: the most likely line goes below ₹0.
  const t = new Date();
  const today = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  const { error } = await admin
    .from("transactions")
    .insert({ user_id: userId, type: "expense", category_id: flex, amount: 6000000, date: today });
  if (error) throw error;
  await page.reload();
  await expect(run.getByText(/^Likely short around/)).toBeVisible();
  await expect(run.getByTestId("run-mark")).toContainText(/Likely short from/);
  await expect(run.getByTestId("run-range")).toContainText("a day less closes the gap");
  await expect(run.getByText("Burning fast")).toBeVisible();
});
