import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount } from "./helpers";

// Handoff v4.1 C and v6 §10: the review saves how this cycle's leftover is placed at payday (carry it
// all, save it all, a goal, or split it with Money Split) as shares; the payday job applies them.

test("cycle review includes spending without category limits", async ({ page }) => {
  const { admin, userId } = await asAdmin(await setUpAccount(page));
  const groceries = await admin.from("categories").select("id").eq("user_id", userId).eq("name", "Groceries").single();
  expect(groceries.error).toBeNull();
  expect(
    (await admin.from("categories").update({ monthly_limit: 0 }).eq("user_id", userId).eq("type", "flexible")).error,
  ).toBeNull();
  const today = await page.evaluate(() => new Date().toLocaleDateString("sv-SE"));
  const { error } = await admin.from("transactions").insert([
    { user_id: userId, type: "expense", amount: 7000, date: today, category_id: groceries.data!.id, note: "Groceries" },
    { user_id: userId, type: "expense", amount: 5000, date: today, note: "Uncategorized expense" },
  ]);
  expect(error).toBeNull();

  await page.goto("/dashboard?modal=review");
  const flexible = page.getByRole("dialog").getByText("Flexible", { exact: true }).locator("..");
  await expect(flexible).toContainText("₹120");
  await expect(flexible).toContainText("no category limits set");
});

test("cycle review: carry, save or split the leftover; a split must add up", async ({ page }) => {
  const email = await setUpAccount(page);
  // Pay this cycle and a goal, so there is a leftover to place and a goal to add.
  const { admin, userId } = await asAdmin(email);
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  for (const r of [
    admin
      .from("transactions")
      .insert({ user_id: userId, type: "income", amount: 10000000, date: today, note: "Salary" }),
    admin.from("savings_goals").insert({ user_id: userId, name: "Goa trip", target_amount: 5000000 }),
  ])
    expect((await r).error).toBeNull();

  await page.goto("/dashboard?modal=review");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: /^Review / })).toBeVisible();
  // ₹1,00,000 pay − 20% savings − ₹28,000 rent, nothing spent yet.
  await expect(dialog.getByText(/₹52,000 (available now|left by payday)/)).toBeVisible();
  // Never chosen: it all carries over.
  await expect(dialog.getByRole("radio", { name: /^Carry it all to/ })).toHaveAttribute("aria-checked", "true");

  await dialog.getByRole("radio", { name: /^Split it/ }).click();
  // Money Split (handoff v6 §10): pick the places, then how to share it.
  const chip = (name: RegExp) => dialog.getByRole("button", { name });
  await chip(/safe to spend$/).click();
  await dialog.getByRole("button", { name: /^Start / }).click();
  await expect(dialog.getByRole("alert")).toContainText("Pick at least two places");
  await chip(/^Savings$/).click();
  await chip(/^Goa trip$/).click();
  await dialog.getByRole("radio", { name: "Custom amounts" }).click();
  await dialog.getByLabel(/safe to spend$/).fill("26000");
  await dialog.getByLabel("Savings", { exact: true }).fill("15600");
  // The row not set by hand takes the rest.
  await expect(dialog.getByLabel("Goa trip", { exact: true })).toHaveValue("10,400");
  await expect(dialog).toContainText("Adjusts automatically");
  await dialog.getByRole("button", { name: /^Start / }).click();
  await expect(page.getByRole("status").filter({ hasText: /is set up · your leftover choice is saved/ })).toBeVisible();
  await expect(dialog).toHaveCount(0);

  // Opening it again starts from the saved split, as parts (50% / 30% / 20%).
  await page.goto("/dashboard?modal=review");
  const again = page.getByRole("dialog");
  await expect(again.getByRole("radio", { name: /^Split it/ })).toHaveAttribute("aria-checked", "true");
  await expect(again.getByRole("radio", { name: "By ratio" })).toHaveAttribute("aria-checked", "true");
  await expect(again.getByLabel("Goa trip", { exact: true })).toHaveValue("2");
  await expect(again).toContainText("Goa trip ₹10,400");
});
