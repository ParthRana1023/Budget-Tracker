import { expect, test } from "@playwright/test";
import { asAdmin, openLogExpense, setUpAccount, show } from "./helpers";

test("link Ledger expenses and move only your share of a shared purchase", async ({ page }) => {
  test.setTimeout(80_000);
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  await page.goto("/trips");
  await page.getByRole("button", { name: "New trip" }).click();
  const trip = page.getByRole("dialog", { name: "Where are you going?" });
  await trip.getByLabel("Trip name").fill("Pune");
  await trip.getByLabel("Trip limit").fill("5000");
  await trip.getByRole("button", { name: "Add trip" }).click();
  await expect(page.getByRole("region", { name: "Settle up" })).toBeVisible();
  await show(page, "Home");

  await openLogExpense(page);
  const log = page.getByRole("dialog", { name: "Log expense" });
  await expect(log.getByLabel("Log to", { exact: true })).toHaveCount(0);
  await log.getByLabel("Amount", { exact: true }).fill("400");
  await log.getByRole("button", { name: /^Groceries/ }).click();
  await log.getByLabel("Note").fill("Travel booking");
  await log.getByRole("button", { name: "Log ₹400" }).click();
  await expect(log).toHaveCount(0);
  const original = await admin
    .from("transactions")
    .select("id, date, category_id")
    .eq("user_id", userId)
    .eq("note", "Travel booking")
    .single();
  expect(original.error).toBeNull();

  const ledger = page.locator("#ledger-body");
  await ledger.getByRole("button", { name: /^Edit Travel booking/ }).click();
  await page.getByRole("button", { name: "Link to Pune" }).click();
  const link = page.getByRole("dialog", { name: "Link to trip" });
  await expect(link.getByLabel("Amount", { exact: true })).toHaveValue("400");
  await link.getByRole("group", { name: "Trip category" }).getByRole("button", { name: "Shopping" }).click();
  await link.getByRole("button", { name: "Link expense", exact: true }).click();
  await expect(ledger.getByRole("button", { name: /^Edit Travel booking/ })).toContainText("Trip · Pune");
  await expect(page).toHaveURL(/\/dashboard$/);
  const linked = await admin
    .from("transactions")
    .select("id, amount, trip_id")
    .eq("user_id", userId)
    .eq("note", "Travel booking")
    .single();
  expect(linked.data).toMatchObject({ id: original.data!.id, amount: 40000, trip_id: expect.any(String) });

  const receipt = await admin
    .from("transactions")
    .insert({
      user_id: userId,
      type: "expense",
      date: original.data!.date,
      category_id: original.data!.category_id,
      amount: 50000,
      note: "Shared taxi",
      payment_method: "upi",
      shares: { Asha: 38000 },
    })
    .select("id")
    .single();
  expect(receipt.error).toBeNull();
  await page.goto("/trips");
  await page.getByRole("button", { name: "Add expense", exact: true }).click();
  await page.getByRole("dialog", { name: "Add expense" }).getByRole("button", { name: "Link from Ledger" }).click();
  const picker = page.getByRole("dialog", { name: "Link from Ledger" });
  const shared = picker.getByRole("button", { name: /Shared taxi/ });
  await expect(shared).toContainText("Your share ₹120");
  await expect(shared).not.toContainText("₹500");
  await shared.click();
  const share = page.getByRole("dialog", { name: "Link booking" });
  await expect(share.getByLabel("Your share", { exact: true })).toHaveValue("120");
  await share.getByRole("button", { name: "Link my share" }).click();
  await expect(page.getByTestId("trip-row").filter({ hasText: "Shared taxi" })).toContainText("₹120");
  const everyday = await admin
    .from("transactions")
    .select("amount, trip_id, shares")
    .eq("id", receipt.data!.id)
    .single();
  expect(everyday.data).toEqual({ amount: 38000, trip_id: null, shares: { Asha: 38000 } });
});

test("group trip: record and undo a simplified payment between friends", async ({ page }) => {
  test.setTimeout(90_000);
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
  await page.keyboard.press("Escape");
  await show(page, "Home");
  await openLogExpense(page);
  const normal = page.getByRole("dialog", { name: "Log expense" });
  await normal.getByLabel("Amount", { exact: true }).fill("500");
  await normal.getByRole("button", { name: /^Groceries/ }).click();
  await normal.getByLabel("Note").fill("Mixed receipt");
  await normal.getByRole("button", { name: /Log ₹500/ }).click();

  await expect(normal).toHaveCount(0);
  await page.goto("/trips");
  await page.getByRole("button", { name: "Add expense", exact: true }).click();
  await page.getByRole("dialog", { name: "Add expense" }).getByRole("button", { name: "Link from Ledger" }).click();
  const picker = page.getByRole("dialog", { name: "Link from Ledger" });
  await picker.getByRole("searchbox", { name: "Search Ledger expenses" }).fill("Mixed receipt");
  await picker.getByRole("button", { name: /Mixed receipt/ }).click();
  const mixed = page.getByRole("dialog", { name: "Link booking" });
  await mixed.getByRole("checkbox", { name: "Only part of this purchase was for the trip" }).check();
  await mixed.getByLabel("Trip amount").fill("120");
  await mixed.getByLabel("Note").fill("Trip snacks");
  await mixed.getByRole("group", { name: "Trip category" }).getByRole("button", { name: "Dining out" }).click();
  await mixed.getByRole("button", { name: "Asha", exact: true }).click();
  await mixed.getByRole("button", { name: "✓ You", exact: true }).click();
  await expect(mixed.getByText(/₹380 stays in everyday spending/)).toBeVisible();
  await mixed.getByRole("button", { name: "Add trip portion" }).click();
  await expect(page.getByTestId("trip-row").filter({ hasText: "Trip snacks" })).toContainText("₹120");

  await settle
    .getByRole("listitem")
    .filter({ hasText: "Asha pays You ₹120" })
    .getByRole("button", { name: "Record payment" })
    .click();
  await payment.getByLabel("Amount (INR)").fill("150");
  await expect(payment.getByRole("status").filter({ hasText: "You’ll owe Asha ₹30 back." })).toBeVisible();
  await payment.getByRole("button", { name: "Record payment" }).click();
  await expect(settle.getByText("You owe Asha ₹30")).toBeVisible();
  await settle.getByRole("button", { name: "Record refund" }).click();
  const refund = page.getByRole("dialog", { name: "Record refund" });
  await refund.getByLabel("Amount (INR)").fill("10");
  await refund.getByRole("button", { name: "Record refund" }).click();
  await expect(settle.getByText("You owe Asha ₹20")).toBeVisible();

  await show(page, "Home");
  await expect(page.locator("#ledger-body").getByRole("button", { name: /^Edit Mixed receipt/ })).toContainText("₹380");
});
