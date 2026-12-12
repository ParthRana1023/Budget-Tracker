import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount, show } from "./helpers";

// v10: Safe to spend shows the no-spend streak; a recurring bill doesn't break it.

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

test("no-spend streak: counts days since the last flexible spend, bills don't break it", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const { data: cat } = await admin
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("name", "Groceries")
    .single();
  const now = new Date();
  const ago = (n: number) => ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
  const { error } = await admin.from("transactions").insert([
    { user_id: userId, type: "expense", amount: 4000, date: ago(3), note: "Veg", category_id: cat!.id },
    // A bill posted yesterday, even in a flexible category, keeps the streak going.
    {
      user_id: userId,
      type: "expense",
      amount: 20000,
      date: ago(1),
      note: "Gym",
      category_id: cat!.id,
      external_id: `recurring:00000000-0000-0000-0000-000000000000:${ago(1)}`,
    },
  ]);
  expect(error).toBeNull();
  await page.reload();
  await show(page, "Home");
  await expect(page.getByTestId("no-spend-streak").filter({ visible: true })).toHaveText(
    "2-day no-spend streak · best 2 this cycle",
  );

  // Reports › Spending habits calendar marks the finished no-spend days (when they're in this cycle).
  if (ago(2).slice(0, 7) === ymd(now).slice(0, 7)) {
    await page.goto("/reports");
    await page.getByRole("tab", { name: /Spending habits/ }).click();
    const day = (d: string) => `${Number(d.slice(8))} ${MON[Number(d.slice(5, 7)) - 1]}`;
    await expect(page.getByRole("button", { name: `${day(ago(1))}: no-spend day` })).toHaveAttribute(
      "data-no-spend",
      "true",
    );
    await expect(page.getByRole("button", { name: `${day(ago(3))}: no-spend day` })).toHaveCount(0);
    await expect(page.getByTestId("no-spend-line")).toContainText("best streak 2 · on a 2-day streak");
  }
});
