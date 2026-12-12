import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount } from "./helpers";

// v10: Reports lists finished cycles; each opens its recap page with what was saved and spent.

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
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

test("recaps: Reports lists last cycle, and its page shows saved, rate and top payee", async ({ page }) => {
  const email = await setUpAccount(page); // pay day 1: cycles are calendar months
  const { admin, userId } = await asAdmin(email);
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const on = (day: number) => ymd(new Date(last.getFullYear(), last.getMonth(), day));
  const { data: cat } = await admin
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("name", "Groceries")
    .single();
  const { error } = await admin.from("transactions").insert([
    { user_id: userId, type: "income", amount: 10000000, date: on(1), note: "Salary" },
    { user_id: userId, type: "savings_transfer", amount: 2000000, date: on(1), note: "Save first" },
    { user_id: userId, type: "expense", amount: 50000, date: on(10), payee: "Swiggy", category_id: cat!.id },
  ]);
  expect(error).toBeNull();

  const label = `${MONTHS[last.getMonth()]} ${last.getFullYear()}`;
  await page.goto("/reports");
  await page.getByTestId("recap-list").getByRole("link", { name: label }).click();
  await expect(page).toHaveURL(new RegExp(`/recap/cycle-${on(1)}$`));
  const recap = page.getByTestId("recap");
  await expect(recap.getByRole("heading", { name: label })).toBeVisible();
  const saved = recap.getByTestId("recap-card").filter({ hasText: "Saved" });
  await expect(saved).toContainText("₹20,000");
  await expect(saved).toContainText("20% of ₹1,00,000 income");
  await expect(recap.getByTestId("recap-card").filter({ hasText: "Top payee" })).toContainText("Swiggy");
});

test("recaps: a key that isn't a cycle's first day or a year is not found", async ({ page }) => {
  await setUpAccount(page);
  const res = await page.goto("/recap/cycle-2026-11-05");
  expect(res?.status()).toBe(404);
});
