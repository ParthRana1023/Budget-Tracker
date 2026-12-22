import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount, show } from "./helpers";
import { cycleFor, paySchedule, toLocalDateString } from "../src/lib/periods.mjs";
import { addDaysStr } from "../src/lib/cycle.mjs";
import { buildCycleModel } from "../src/lib/cycleModel.mjs";
import { learnForecast } from "../src/lib/forecast.mjs";
import { projectUntilPayday } from "../src/lib/untilPayday.mjs";
import { SETTINGS_SELECT } from "../src/lib/settings.mjs";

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
        amount: 30000 + ((d * 37 + m * 11) % 40) * 1200,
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

test("Until payday shows fine, tight, and short with a learned range", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const now = new Date();
  const today = toLocalDateString(now);
  // Keep future days available even if the suite runs at the end of a calendar month.
  const payday = Math.min(28, now.getDate());
  const planUpdate = await admin
    .from("plan_changes")
    .update({ to_value: payday })
    .eq("user_id", userId)
    .eq("field", "payday")
    .eq("applies", "start");
  expect(planUpdate.error).toBeNull();
  const settingsUpdate = await admin.from("user_settings").update({ month_start_day: payday }).eq("user_id", userId);
  expect(settingsUpdate.error).toBeNull();
  const { data: settings, error: settingsError } = await admin
    .from("user_settings")
    .select(SETTINGS_SELECT)
    .eq("user_id", userId)
    .single();
  const { data: categories, error: catsError } = await admin.from("categories").select("*").eq("user_id", userId);
  expect(settingsError).toBeNull();
  expect(catsError).toBeNull();
  const period = cycleFor(now, paySchedule(settings));
  const flex = categories!.find((c) => c.name === "Groceries")!;
  const rent = categories!.find((c) => c.name === "Rent")!;
  const transactions = [4, 3, 2, 1].flatMap((m) => {
    const start = toLocalDateString(new Date(now.getFullYear(), now.getMonth() - m, payday, 12));
    return Array.from({ length: 9 }, (_, i) => ({
      id: crypto.randomUUID(),
      user_id: userId,
      type: "expense",
      category_id: flex.id,
      date: addDaysStr(start, i * 3),
      amount: i < 4 ? 30000 : 50000 + 12000 * m,
    }));
  });
  transactions.push({
    id: crypto.randomUUID(),
    user_id: userId,
    type: "income",
    category_id: null,
    amount: 10000000,
    date: period.startStr,
  });
  expect((await admin.from("transactions").insert(transactions)).error).toBeNull();
  const input = { settings, categories: categories!, transactions, recurringItems: [], today, period };
  const learned = learnForecast({ ...input, entries: transactions });
  const baseline = projectUntilPayday({ ...input, model: buildCycleModel(input), learned });
  expect(baseline.worstFinal).toBeGreaterThan(0);
  const width = baseline.finalValue - baseline.worstFinal!;
  expect(width).toBeGreaterThan(2);
  const changeRent = async (extra: number) => {
    const { error } = await admin
      .from("categories")
      .update({ monthly_limit: Number(rent.monthly_limit) + extra })
      .eq("id", rent.id);
    expect(error).toBeNull();
    await page.reload();
  };

  await page.goto("/dashboard?scroll=run");
  const run = page.locator("#run");
  await expect(run.getByTestId("run-band")).toHaveCount(1);
  await expect(run.getByText("Likely range")).toBeVisible();
  await expect(run.getByTestId("run-range")).toContainText("replaying past cycles");
  await expect(run.getByTestId("run-mark")).toHaveCount(0);
  await expect(run.getByText(/Typical past error ±\d+%/)).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard$/);

  // Raising an unpaid fixed bill shifts the range without changing the learned everyday pace.
  await changeRent(Math.round(baseline.finalValue - width / 2));
  await expect(run.getByTestId("run-mark")).toContainText(/Could get tight from/);
  await expect(run.getByTestId("run-range")).toContainText("On a heavy week it could run out around");
  await expect(run.getByText("Forecast short")).toHaveCount(0);

  await changeRent(Math.ceil(baseline.finalValue) + 500);
  await expect(run.getByText(/^Likely short around/)).toBeVisible();
  await expect(run.getByTestId("run-mark")).toContainText(/Likely short from/);
  await expect(run.getByTestId("run-range")).toContainText("a day less closes the gap");
  await expect(run.getByText("Forecast short")).toBeVisible();
});

test("monthly payment push actions confirm the matching candidate and persist", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const now = new Date();
  const rows = ["Cult.fit", "Music club"].flatMap((payee) =>
    [2, 1, 0].map((monthsAgo) => {
      const month = new Date(now.getFullYear(), now.getMonth() - monthsAgo, Math.min(now.getDate(), 28), 12);
      const date = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-${String(month.getDate()).padStart(2, "0")}`;
      return { user_id: userId, type: "expense", amount: 149900, payee, date };
    }),
  );
  expect((await admin.from("transactions").insert(rows)).error).toBeNull();

  await page.goto("/dashboard?scroll=ins&mp=cult%20fit&act=make");
  const make = page.getByRole("dialog", { name: "Make it recurring?" });
  await expect(make).toContainText("Cult.fit");
  await make.getByRole("button", { name: "Cancel" }).click();
  await page.reload();
  await expect(make).toHaveCount(0);
  expect((await admin.from("recurring_items").select("id").eq("user_id", userId).eq("name", "Cult.fit")).data).toEqual(
    [],
  );
  await page.goto("/dashboard?scroll=ins&mp=cult%20fit&act=make");
  await make.getByRole("button", { name: "Make recurring" }).click();
  await expect(make).toHaveCount(0);
  await expect(page.locator("#mp-card")).toContainText("Music club");
  await page.goto("/bills");
  await expect(page.locator("#mp-row")).toContainText("Music club");
  await expect(page.getByText("Cult.fit", { exact: true })).toBeVisible();

  await page.goto("/dashboard?scroll=ins&mp=music%20club&act=not");
  const dismiss = page.getByRole("dialog", { name: "Not recurring?" });
  await expect(dismiss).toContainText("Music club");
  await dismiss.getByRole("button", { name: "Not recurring" }).click();
  await expect(dismiss).toHaveCount(0);
  await page.reload();
  await expect(page.locator("#mp-card")).toHaveCount(0);
});

test("suggestions apply for one cycle, undo a permanent change, and restore a dismissal", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId, flex } = await seedHistory(email);
  await page.goto("/reports?rtab=plan&scroll=sugg");
  const area = page.locator("#sugg");
  const suggestion = area.locator('[data-name="Groceries"]');
  await suggestion.getByRole("button", { name: "Apply", exact: true }).click();
  await suggestion.getByRole("button", { name: / only$/ }).click();
  await expect(area.getByRole("status")).toContainText(/Groceries limit set to .* only/);
  expect((await admin.from("category_cycle_limits").select("id").eq("user_id", userId)).data).toHaveLength(1);
  await area.getByRole("button", { name: "Undo" }).click();
  await expect(suggestion).toBeVisible();

  await suggestion.getByRole("button", { name: "Apply", exact: true }).click();
  await suggestion.getByRole("button", { name: "Every month from now" }).click();
  await expect(area.getByRole("status")).toContainText("from now on");
  await area.getByRole("button", { name: "Undo" }).click();
  await expect
    .poll(async () =>
      Number((await admin.from("categories").select("monthly_limit").eq("id", flex).single()).data?.monthly_limit),
    )
    .toBe(1000000);
  await suggestion.getByRole("button", { name: "Not now", exact: true }).click();
  await area.getByRole("button", { name: "Not now · 1" }).click();
  await area.getByRole("button", { name: "Bring it back" }).click();
  await expect(suggestion).toBeVisible();
});

test("seasonal insights persist a dismissal and open a goal with the exact amount and date", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const { data: categories, error } = await admin.from("categories").select("id, name").eq("user_id", userId);
  expect(error).toBeNull();
  const grocery = categories!.find((c) => c.name === "Groceries")!;
  const dining = categories!.find((c) => c.name === "Dining out")!;
  const now = new Date();
  const coming = new Date(now.getFullYear(), now.getMonth() + 1, 20, 12);
  const compare = new Date(coming.getFullYear() - 1, coming.getMonth(), 1, 12);
  const history = Array.from({ length: 6 }, (_, m) => new Date(compare.getFullYear(), compare.getMonth() - m, 1, 12));
  const rows = history.flatMap((month) =>
    [grocery, dining].flatMap((c) =>
      [1, 6, 11, 16, 21, 26].map((day) => ({
        user_id: userId,
        type: "expense",
        category_id: c.id,
        amount: 20000,
        date: toLocalDateString(new Date(month.getFullYear(), month.getMonth(), day, 12)),
      })),
    ),
  );
  rows.push(
    ...[grocery, dining].map((c, i) => ({
      user_id: userId,
      type: "expense",
      category_id: c.id,
      amount: i === 0 ? 700000 : 500000,
      date: addDaysStr(toLocalDateString(compare), 13),
    })),
  );
  expect((await admin.from("transactions").insert(rows)).error).toBeNull();
  await page.goto("/dashboard?scroll=ins");
  const card = page.locator("#ss-card");
  await expect(card).toContainText("₹7,000 more on Groceries");
  await card.getByRole("button", { name: "Not now" }).click();
  await expect(card).toContainText("₹5,000 more on Dining out");
  await page.reload();
  await expect(card).toContainText("₹5,000 more on Dining out");
  await card.getByRole("button", { name: "Start a goal" }).click();
  await expect(page).toHaveURL(/\/goals$/);
  const name = `${coming.toLocaleDateString("en-GB", { month: "long" })} gifts & sales`;
  await expect(page.getByTestId("goal-row").filter({ hasText: name })).toBeFocused();
  const { data: goal } = await admin
    .from("savings_goals")
    .select("target_amount,target_date")
    .eq("user_id", userId)
    .eq("name", name)
    .single();
  expect(Number(goal?.target_amount)).toBe(500000);
  expect(goal?.target_date).toBe(toLocalDateString(new Date(coming.getFullYear(), coming.getMonth(), 13, 12)));
  await page.goto("/dashboard");
  await expect(card).toHaveCount(0);
});

test("Reports shows the highest scoring suggestion first", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId, flex } = await seedHistory(email);
  const { data: dining } = await admin
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("name", "Dining out")
    .single();
  expect((await admin.from("categories").update({ monthly_limit: 2000000 }).eq("id", dining!.id)).error).toBeNull();
  const now = new Date();
  expect(
    (
      await admin.from("transactions").insert(
        [1, 2, 3, 4].map((m) => ({
          user_id: userId,
          type: "expense",
          category_id: dining!.id,
          amount: 100000,
          date: toLocalDateString(new Date(now.getFullYear(), now.getMonth() - m, 10, 12)),
        })),
      )
    ).error,
  ).toBeNull();
  await page.goto("/reports?rtab=plan&scroll=sugg");
  await expect(page.locator("#sugg").getByTestId("suggestion").nth(0)).toHaveAttribute("data-name", "Dining out");
  await expect(page.locator("#sugg").getByTestId("suggestion").nth(1)).toHaveAttribute("data-name", "Groceries");
  const { data } = await admin.from("categories").select("monthly_limit").eq("id", flex).single();
  expect(Number(data?.monthly_limit)).toBe(1000000);
});
