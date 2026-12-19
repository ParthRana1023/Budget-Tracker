import { test, expect, Page } from "@playwright/test";
import { asAdmin, openLogExpense, setUpAccount, show } from "./helpers";

// Design handoff v3, Payment: how an expense was paid. Tracking only; safe to spend doesn't change.

/** Pick a method by name, or keep the default. */
async function logExpense(page: Page, amount: string, note: string, method?: string) {
  await openLogExpense(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill(amount);
  await dialog.getByRole("button", { name: /^Groceries/ }).click();
  await dialog.getByLabel("Note").fill(note);
  if (method) await dialog.getByRole("radio", { name: method, exact: true }).click();
  await dialog.getByRole("button", { name: /^Log ₹/ }).click();
  await expect(dialog).toHaveCount(0);
}

test("payment method: pick, default to last used, filter in the URL, Reports, and edit", async ({ page }) => {
  test.setTimeout(90_000); // one long journey: sign-up, two entries, filters, a reload, Reports, an edit
  const email = await setUpAccount(page);
  await openLogExpense(page);
  await expect(page.getByRole("dialog").getByRole("radio", { name: "Other", exact: true })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(page.getByRole("button", { name: "Clear payment method" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await logExpense(page, "640", "Swiggy dinner", "UPI");

  // The next expense starts on the last method used.
  await openLogExpense(page);
  await expect(page.getByRole("dialog").getByRole("radio", { name: "UPI" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await logExpense(page, "300", "Corner shop", "Other");

  const ledger = page.locator("#ledger-body");
  const upiRow = ledger.getByRole("button", { name: /^Edit Swiggy dinner/ });
  const shopRow = ledger.getByRole("button", { name: /^Edit Corner shop/ });
  await expect(upiRow).toContainText("UPI");
  await expect(shopRow).toContainText("Other");

  const chips = page.getByRole("group", { name: "Filter Ledger entries" });
  await chips.getByRole("button", { name: /^UPI/ }).click();
  await expect(page).toHaveURL(/[?&]method=upi\b/);
  await expect(upiRow).toBeVisible();
  await expect(shopRow).toHaveCount(0);
  await expect(page.getByText("1 entry · UPI · − ₹640")).toBeVisible();

  // Kept across a reload; Other can be selected alongside it.
  await page.reload();
  await expect(chips.getByRole("button", { name: /^UPI/ })).toHaveAttribute("aria-pressed", "true");
  await expect(chips.getByRole("button", { name: /^Not set/ })).toHaveCount(0);
  await chips.getByRole("button", { name: /^Other \d/ }).click();
  await expect(page).toHaveURL(/method=upi%2Cother|method=upi,other/);
  await expect(shopRow).toBeVisible();
  await chips.getByRole("button", { name: /^UPI/ }).click();
  await chips.getByRole("button", { name: /^Other \d/ }).click();
  await chips.getByRole("button", { name: /^Cash/ }).click();
  await expect(page.getByText("Nothing paid with Cash yet.")).toBeVisible();
  // Income chips sit after the methods (handoff v6 §3).
  await chips.getByRole("button", { name: /^Cash/ }).click();
  await chips.getByRole("button", { name: /^Other income/ }).click();
  await expect(page).toHaveURL(/method=in(%3A|:)other/);
  await expect(page.getByText("No other income yet.")).toBeVisible();
  await chips.getByRole("button", { name: "All" }).click();
  await expect(page).not.toHaveURL(/method=/);

  await show(page, "Reports");
  await page.getByRole("tab", { name: /Spending habits/ }).click();
  const card = page.locator("#pm-card");
  await expect(card.getByRole("heading", { name: "Spend by payment method" })).toBeVisible();
  await expect(card.getByRole("button", { name: /^UPI: ₹640/ })).toBeVisible();
  await expect(card.getByRole("button", { name: /^Other: ₹300/ })).toBeVisible();

  // Change it to a credit card in Edit entry. Card spend needs a card (v5 Phase 0a); with one, it's used.
  const { admin, userId } = await asAdmin(email);
  const added = await admin
    .from("credit_cards")
    .insert({ user_id: userId, name: "HDFC", statement_day: 20, due_day: 5 });
  expect(added.error).toBeNull();
  await page.reload();
  await show(page, "Home");
  await upiRow.click();
  const edit = page.getByRole("dialog");
  await expect(edit.getByRole("radio", { name: "UPI" })).toHaveAttribute("aria-checked", "true");
  await edit.getByRole("radio", { name: "Credit card" }).click();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toHaveCount(0);
  await expect(upiRow).toContainText("Credit");
});
