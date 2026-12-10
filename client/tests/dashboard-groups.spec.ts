import { test, expect } from "@playwright/test";
import { asAdmin, openLogExpense, setUpAccount } from "./helpers";

// v8 handoff §1.1–1.3: the Dashboard's tiles in three titled groups, the People tile, and the
// Investments tile's stale-value nudge.

test("Dashboard groups, People tile and the stale-value nudge", async ({ page }) => {
  const email = await setUpAccount(page);
  for (const name of ["Money you have", "Money elsewhere", "Coming up"])
    await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();

  const people = page.getByRole("region", { name: "People" });
  await expect(people).toContainText("Split an expense or a trip and who owes what shows up here");
  await people.getByRole("button", { name: "Add someone" }).click();
  await expect(page).toHaveURL(/\/people$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/dashboard$/);

  await openLogExpense(page);
  const ex = page.getByRole("dialog", { name: "Log expense" });
  await ex.getByLabel("Amount").fill("1200");
  await ex.getByRole("button", { name: /^Groceries/ }).click();
  await ex.getByRole("switch", { name: "Others owe me part of this" }).click();
  await ex.getByLabel("Add a person").fill("Riya");
  await ex.getByRole("button", { name: "Add", exact: true }).click();
  await ex.getByRole("button", { name: "Log ₹1,200" }).click();
  await expect(people).toContainText("₹600owed to you, net");
  await expect(people.getByTitle("Most: Riya ₹600")).toContainText("₹600");
  await expect(people.getByRole("button", { name: "Open People" })).toBeVisible();

  // A fund with no value entered yet: the nudge asks for one until "Not now", for this cycle.
  const { admin, userId } = await asAdmin(email);
  const start = new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10);
  expect(
    (
      await admin
        .from("investments")
        .insert({ user_id: userId, kind: "mf", name: "Index fund", amount: 5000000, start_date: start })
    ).error,
  ).toBeNull();
  await page.reload();
  const inv = page.getByRole("region", { name: "Investments" });
  await expect(inv).toContainText("Update what your funds and stocks are worth");
  await inv.getByRole("button", { name: "Not now" }).click();
  await expect(inv).not.toContainText("Update what your funds and stocks are worth");
  await page.reload();
  await expect(inv).toContainText("₹50,000");
  await expect(inv).not.toContainText("Update what your funds and stocks are worth");
});
