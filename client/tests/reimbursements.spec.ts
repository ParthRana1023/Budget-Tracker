import { test, expect } from "@playwright/test";
import { asAdmin, openLogExpense, setUpAccount, show } from "./helpers";

// v7 handoff update (Dashboard: money others owe you): an everyday expense split with people, its
// repayments under it in the Ledger (not rows of their own), Record reimbursement spilling past one
// person's share, Undo, and Edit keeping a share at least what was paid back.

test("everyday expense others owe part of: record, spill over, undo, edit", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const repayments = async () =>
    (await admin.from("transactions").select("id").eq("user_id", userId).eq("type", "repayment")).data?.length;
  await openLogExpense(page);
  const ex = page.getByRole("dialog", { name: "Log expense" });
  await ex.getByLabel("Amount").fill("2400");
  await ex.getByRole("button", { name: /^Groceries/ }).click();
  await ex.getByLabel("Note").fill("Dinner");
  await ex.getByRole("switch", { name: "Others owe me part of this" }).click();
  for (const name of ["Riya", "Arjun"]) {
    await ex.getByLabel("Add a person").fill(name);
    await ex.getByRole("button", { name: "Add", exact: true }).click();
  }
  await expect(ex).toContainText("Your share ₹800 · Riya ₹800 · Arjun ₹800");
  await ex.getByRole("button", { name: "Log ₹2,400" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Logged ₹2,400 to Groceries · ₹1,600 to get back" }),
  ).toBeVisible();

  await show(page, "Ledger");
  await expect(page.getByRole("button", { name: /^Edit Dinner, − ₹2,400/ })).toContainText("Yours ₹800");
  const sub = page.getByTestId("owed-sub");
  await expect(sub).toHaveCount(2);
  await expect(sub.filter({ hasText: "Riya" })).toContainText("Owes ₹800");

  // ₹1,000 from Riya: her ₹800, the other ₹200 for Arjun.
  await page.getByRole("button", { name: "Record reimbursement · ₹1,600" }).click();
  const rd = page.getByRole("dialog", { name: "Record reimbursement" });
  await expect(rd.getByRole("radiogroup", { name: "Direction" })).toHaveCount(0);
  await expect(rd.getByLabel("Amount received")).toHaveValue("800");
  await rd.getByLabel("Amount received").fill("1000");
  await expect(rd.getByRole("radio", { name: /^Arjun/ })).toContainText("−₹200");
  await rd.getByRole("button", { name: "Record ₹1,000" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Got ₹1,000 from Riya · covers their own ₹800, Arjun ₹200" }),
  ).toBeVisible();
  await expect(sub.filter({ hasText: "Riya" })).toContainText("₹800 back");
  await expect(sub.filter({ hasText: "Arjun" })).toContainText("₹200 of ₹800 back");
  // Repayments live under the expense only.
  await expect(page.getByRole("button", { name: /paid you back/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Record reimbursement · ₹600" })).toBeVisible();

  // Arjun's rest from his row, then Undo it.
  await page.getByRole("button", { name: "Record Arjun’s payment" }).click();
  const one = page.getByRole("dialog", { name: "From Arjun" });
  await expect(one.getByLabel("Amount received")).toHaveValue("600");
  await one.getByRole("button", { name: "Record ₹600" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Arjun is settled" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Record reimbursement/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo Arjun’s last payment" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Removed Arjun’s ₹600 payment" })).toBeVisible();
  await expect(sub.filter({ hasText: "Arjun" })).toContainText("₹200 of ₹800 back");

  // Edit: saved shares come back as custom amounts; Riya's can't drop below the ₹800 she paid.
  await page.getByRole("button", { name: /^Edit Dinner, − ₹2,400/ }).click();
  const ed = page.getByRole("dialog", { name: "Edit entry" });
  await expect(ed.getByRole("switch", { name: "Others owe me part of this" })).toHaveAttribute("aria-checked", "true");
  await expect(ed.getByRole("radio", { name: "Custom amounts" })).toHaveAttribute("aria-checked", "true");
  await ed.getByRole("textbox", { name: "Riya", exact: true }).fill("500");
  await expect(ed).toContainText("Riya already paid back ₹800, so their share can’t be less.");
  await ed.getByRole("textbox", { name: "Riya", exact: true }).fill("1000");
  // Arjun's share adjusts automatically to what's left.
  await ed.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Entry updated" })).toBeVisible();
  await expect(sub.filter({ hasText: "Riya" })).toContainText("₹800 of ₹1,000 back");

  // Deleting the expense takes its repayments with it; Undo brings both back.
  await page.getByRole("button", { name: /^Edit Dinner, − ₹2,400/ }).click();
  await page.getByRole("dialog", { name: "Edit entry" }).getByRole("button", { name: "Delete this entry" }).click();
  const toast = page.getByRole("status").filter({ hasText: "Deleted Dinner" });
  await expect(toast).toBeVisible();
  await expect(sub).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Record reimbursement/ })).toHaveCount(0);
  await expect.poll(repayments).toBe(0);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(sub.filter({ hasText: "Riya" })).toContainText("₹800 of ₹1,000 back");
  await expect(sub.filter({ hasText: "Arjun" })).toContainText("₹200 of ₹700 back");
  await expect.poll(repayments).toBe(2);
});
