import { expect, test } from "@playwright/test";
import { asAdmin, setUpAccount, show } from "./helpers";

test("group trip: record and undo a simplified payment between friends", async ({ page }) => {
  test.setTimeout(60_000);
  const email = await setUpAccount(page);
  await page.goto("/trips");
  await page.getByRole("button", { name: "New trip" }).click();
  const form = page.getByRole("dialog", { name: "Where are you going?" });
  await expect(form.getByRole("status").filter({ hasText: "1 person (you)" })).toBeVisible();
  await form.getByLabel("Trip name").fill("Goa group");
  for (const name of ["Asha", "Rohan"]) {
    await form.getByPlaceholder("Add a name").fill(name);
    await form.getByRole("button", { name: "Add", exact: true }).click();
  }
  await expect(form.getByRole("status").filter({ hasText: "3 people including you" })).toBeVisible();
  await form.getByRole("button", { name: "Remove Rohan" }).click();
  await expect(form.getByRole("status").filter({ hasText: "2 people including you" })).toBeVisible();
  await form.getByPlaceholder("Add a name").fill("Rohan");
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await form.getByLabel("Trip limit").fill("5000");
  await form.getByRole("button", { name: "Add trip" }).click();
  const settle = page.getByRole("region", { name: "Settle up" });
  await expect(settle).toBeVisible();
  await page.getByRole("button", { name: "Edit trip", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Goa group" }).getByText("3 people including you")).toBeVisible();
  await page.keyboard.press("Escape");

  for (const bill of [
    { note: "Taxi for Asha", payer: "You", sharedBy: "Asha" },
    { note: "Ferry for me", payer: "Rohan", sharedBy: "You" },
  ]) {
    await page.getByRole("button", { name: "Add expense" }).click();
    const expense = page.getByRole("dialog", { name: "Add expense" });
    await expense.getByLabel("Note").fill(bill.note);
    await expense.getByLabel("Amount", { exact: true }).fill("500");
    await expense.getByLabel("Paid by").selectOption({ label: bill.payer });
    const groceries = expense.getByRole("group", { name: "Category" }).getByRole("button", { name: "Groceries" });
    await groceries.click();
    await expect(groceries).toHaveAttribute("aria-pressed", "true");
    await expect(groceries).toHaveAttribute("style", /--focus-color: var\(--palette-category-/);
    if (bill.sharedBy === "Asha") {
      const all = expense.getByRole("button", { name: "Select all participants" });
      await all.click();
      await expect(all).toBeDisabled();
      await expect(expense.getByRole("button", { name: "✓ Asha", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expense.getByRole("button", { name: "✓ Rohan", exact: true }).click();
      await expense.getByRole("button", { name: "✓ You", exact: true }).click();
    }
    await expense.getByRole("button", { name: "Add expense", exact: true }).click();
    await expect(expense).toHaveCount(0);
  }

  await expect(settle).toContainText("Asha pays Rohan ₹500");
  await settle.getByRole("button", { name: "Record payment", exact: true }).click();
  const payment = page.getByRole("dialog", { name: "Record group payment" });
  await payment.getByLabel("Amount (INR)").fill("325");
  await payment.getByRole("button", { name: "Record payment" }).click();
  await expect(settle).toContainText("Asha paid Rohan ₹325");
  await expect(settle).toContainText("Asha pays Rohan ₹175");

  const { admin, userId } = await asAdmin(email);
  const ledger = await admin
    .from("transactions")
    .select("type")
    .eq("user_id", userId)
    .not("group_entry_id", "is", null);
  expect(ledger.error).toBeNull();
  expect(ledger.data?.map(({ type }) => type)).toEqual(["expense", "expense"]);

  await settle.getByRole("button", { name: "Undo payment" }).click();
  await page.getByRole("dialog", { name: "Undo group payment?" }).getByRole("button", { name: "Undo payment" }).click();
  await expect(settle).toContainText("Asha pays Rohan ₹500");
  await expect(settle).not.toContainText("Asha paid Rohan ₹325");

  await show(page, "Home");
  const taxi = page.locator("#ledger-body").getByRole("button", { name: /^Edit Taxi for Asha/ });
  await expect(taxi).toContainText("Trip · Goa group");
  await taxi.click();
  await expect(page.getByRole("dialog", { name: "Edit expense" }).getByLabel("Note")).toHaveValue("Taxi for Asha");
});
