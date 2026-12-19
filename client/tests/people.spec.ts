import { test, expect, Page } from "@playwright/test";
import { openLogExpense, setUpAccount } from "./helpers";

// v8 handoff §2: the People page. One balance per person, settle up against items, add a person
// (near-match warning, duplicate error), keep apart, notes, and a recurring split's month chips,
// one-tap settle and Pause a month.

const toast = (page: Page, text: string | RegExp) => page.getByRole("status").filter({ hasText: text });

async function splitExpense(page: Page, amount: string, note: string, name: string, repeat = false) {
  await openLogExpense(page);
  const ex = page.getByRole("dialog", { name: "Log expense" });
  await ex.getByLabel("Amount").fill(amount);
  await ex.getByRole("button", { name: /^Groceries/ }).click();
  await ex.getByLabel("Note").fill(note);
  if (repeat) {
    await ex.getByRole("switch", { name: "Repeat every month" }).click();
    await ex.getByLabel("Due on day").fill("1");
  }
  await ex.getByRole("switch", { name: "Others owe me part of this" }).click();
  await ex.getByLabel("Add a person").fill(name);
  await ex.getByRole("button", { name: "Add", exact: true }).click();
  await ex.getByRole("button", { name: /^Log ₹/ }).click();
  await expect(ex).toHaveCount(0);
}

test("People: balances, settle up, add, keep apart and notes", async ({ page }) => {
  await setUpAccount(page);
  await splitExpense(page, "1200", "Dinner", "Riya");
  await page.getByRole("region", { name: "People" }).getByRole("button", { name: "Open People" }).click();
  await page.waitForURL("**/people");

  const list = page.getByRole("list", { name: "Everyone" });
  await expect(list.getByRole("button", { name: /^Riya/ })).toHaveAttribute("aria-current", "true");
  const person = page.getByTestId("person");
  await expect(person.getByRole("heading", { name: "Riya" })).toBeVisible();
  await expect(person.getByRole("region", { name: "Everyday" })).toContainText("Their share of ₹1,200");

  // Part of it back: the rest stays open.
  await person.getByRole("button", { name: "Settle up" }).click();
  const settle = page.getByRole("dialog", { name: "Settle up with Riya" });
  await settle.getByRole("button", { name: "Record payment" }).click();
  await expect(settle.getByRole("alert")).toContainText("Pick what this payment is for.");
  await settle.getByRole("checkbox", { name: /Dinner/ }).click();
  await settle.getByLabel("Amount for Dinner").fill("200");
  await expect(settle).toContainText("₹400 stays open");
  await settle.getByRole("button", { name: "Record ₹200" }).click();
  await expect(toast(page, "Got ₹200 from Riya")).toBeVisible();
  await expect(list.getByRole("button", { name: /^Riya/ })).toContainText("+₹400");
  await expect(person.getByRole("region", { name: "Everyday" })).toContainText("Riya paid you");

  // A near name warns; the exact one is refused.
  await page.getByRole("button", { name: "Add person" }).click();
  const add = page.getByRole("dialog", { name: "Add person" });
  await add.getByLabel("Name").fill("Riya");
  await add.getByRole("button", { name: "Add person" }).click();
  await expect(add.getByRole("alert")).toContainText("Riya is already in People.");
  await add.getByLabel("Name").fill("Riya S");
  await expect(add).toContainText("Riya is already here. Add this name only if it’s someone else.");
  await add.getByRole("button", { name: "Add person" }).click();
  await expect(toast(page, "Added Riya S")).toBeVisible();

  const card = page.getByRole("status").filter({ hasText: "looks like Riya." });
  await expect(card).toContainText("“Riya S”");
  await card.getByRole("button", { name: "Keep separate" }).click();
  await expect(card).toHaveCount(0);

  await list.getByRole("button", { name: /^Riya S/ }).click();
  await expect(page).toHaveURL(/\/people\?p=/);
  const notes = page.getByLabel("Notes");
  await notes.fill("Colleague. Pays back by UPI");
  await notes.blur();
  await expect(toast(page, "Note saved")).toBeVisible();
  await expect(person.locator(".eyebrow").first()).toHaveText("Colleague");
});

test("People can waive a fractional remainder and undo the whole settlement", async ({ page }) => {
  await setUpAccount(page);
  await splitExpense(page, "200.40", "Dinner", "Riya");
  await page.goto("/people?p=Riya");
  const person = page.getByTestId("person");
  await person.getByRole("button", { name: "Settle up" }).click();
  const settle = page.getByRole("dialog", { name: "Settle up with Riya" });
  await settle.getByRole("checkbox", { name: /Dinner.*₹100\.20/ }).click();
  await settle.getByLabel("Amount for Dinner").fill("100");
  await expect(settle).toContainText("₹0.20 stays open");
  const waive = settle.getByRole("switch", { name: "Waive the remaining ₹0.20" });
  await expect(waive).toHaveAttribute("aria-checked", "false");
  await waive.click();
  await settle.getByRole("button", { name: "Record ₹100" }).click();
  const saved = toast(page, "Got ₹100 from Riya · ₹0.20 waived");
  await expect(saved).toBeVisible();
  await expect(person.getByRole("button", { name: "All settled" })).toBeDisabled();
  await saved.getByRole("button", { name: "Undo" }).click();
  await expect(person.getByRole("button", { name: "Settle up" })).toBeEnabled();
});

test("People: a recurring split's months, one-tap settle and Pause a month", async ({ page }) => {
  await setUpAccount(page);
  await splitExpense(page, "1500", "Gym", "Rohan", true);
  await page.goto("/people?p=Rohan");

  const rule = page.locator('[data-testid="rule"][data-name="Gym"]');
  await expect(rule).toContainText("You pay · ₹1,500 on the 1st · Rohan’s share ₹750");
  await expect(rule).toContainText("· ₹750 open");

  await rule.getByRole("button", { name: /^Mark .+ paid$/ }).click();
  await expect(toast(page, /^Rohan paid for Gym/)).toBeVisible();
  await expect(rule).toContainText("· Paid");
  await expect(page.getByTestId("person").getByRole("button", { name: "All settled" })).toBeDisabled();

  // This month is recorded, so it can't be paused; next month can.
  await rule.getByRole("button", { name: "More for Gym" }).click();
  await page.getByRole("menuitem", { name: "Pause a month" }).click();
  const pause = page.getByRole("dialog", { name: "Pause Gym for a month" });
  await pause.getByRole("button", { name: /^Pause / }).click();
  await expect(pause.getByRole("alert")).toContainText("is already recorded. Pick a later month.");
  await pause.getByRole("radio").nth(1).click();
  await pause.getByRole("button", { name: /^Pause / }).click();
  await expect(toast(page, /^Gym isn’t split in/)).toBeVisible();
  await expect(rule).toContainText("· paused in");
});

test("People: merge two names into one, and Undo", async ({ page }) => {
  await setUpAccount(page);
  await splitExpense(page, "1000", "Lunch", "Meera");
  await splitExpense(page, "600", "Coffee", "Meera S");
  await page.goto("/people");

  const list = page.getByRole("list", { name: "Everyone" });
  const card = page.getByRole("status").filter({ hasText: "looks like Meera." });
  await expect(card).toContainText("“Meera S” on Coffee looks like Meera.");
  await card.getByRole("button", { name: "Merge into Meera" }).click();
  await expect(toast(page, "Merged Meera S into Meera")).toBeVisible();
  await expect(list.getByRole("button")).toHaveCount(1);
  await expect(list.getByRole("button", { name: /^Meera/ })).toContainText("+₹800");

  await toast(page, "Merged Meera S into Meera").getByRole("button", { name: "Undo" }).click();
  await expect(list.getByRole("button")).toHaveCount(2);
  await expect(list.getByRole("button", { name: /^Meera S/ })).toContainText("+₹300");
});
