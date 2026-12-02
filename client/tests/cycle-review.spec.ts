import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount } from "./helpers";

// Handoff v4.1 C: the review saves how this cycle's leftover is placed at payday (carry it all,
// save it all, or split it: carry + savings + goals = 100%); the payday job applies it.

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
  await expect(dialog.getByText("About ₹52,000 left by payday")).toBeVisible();
  // Never chosen: it all carries over.
  await expect(dialog.getByRole("radio", { name: /^Carry it all to/ })).toHaveAttribute("aria-checked", "true");

  await dialog.getByRole("radio", { name: /^Split it/ }).click();
  const carry = dialog.getByLabel("Next cycle’s safe to spend, percent of the leftover");
  await expect(carry).toHaveValue("100");
  await carry.fill("50");
  await dialog.getByLabel("Savings, percent of the leftover").fill("30");
  await expect(dialog.getByRole("status").filter({ hasText: "20% left" })).toBeVisible();
  await dialog.getByRole("button", { name: /^Start / }).click();
  await expect(dialog.getByRole("alert")).toContainText("Place the last 20% before saving.");

  await dialog.getByRole("button", { name: "+ Add a goal" }).click();
  await dialog.getByRole("button", { name: "Goa trip" }).click();
  await dialog.getByLabel("Goa trip, percent of the leftover").fill("20");
  await expect(dialog.getByRole("status").filter({ hasText: "All placed" })).toBeVisible();
  await expect(dialog).toContainText("₹10,400");
  await dialog.getByRole("button", { name: /^Start / }).click();
  await expect(page.getByRole("status").filter({ hasText: /is set up · your leftover choice is saved/ })).toBeVisible();
  await expect(dialog).toHaveCount(0);

  // Opening it again starts from the saved split.
  await page.goto("/dashboard?modal=review");
  await expect(page.getByRole("dialog").getByRole("radio", { name: /^Split it/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(page.getByRole("dialog").getByLabel("Goa trip, percent of the leftover")).toHaveValue("20");
});
