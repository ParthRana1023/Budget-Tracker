import { test, expect, Page } from "@playwright/test";
import { openLogExpense, setUpAccount } from "./helpers";

// v8 handoff, Recurring splits: a recurring bill split every month, either paid by you (others owe
// you their share each time it's recorded) or paid by someone else (your share is what you owe them).

const dialog = (page: Page) => page.getByRole("dialog");
const toast = (page: Page, text: string | RegExp) => page.getByRole("status").filter({ hasText: text });
const row = (page: Page, name: string) => page.locator(`[data-testid="recurring-row"][data-name="${name}"]`);

async function addPerson(d: ReturnType<typeof dialog>, name: string) {
  await d.getByLabel("Add a person").fill(name);
  await d.getByRole("button", { name: "Add", exact: true }).click();
}

/** A ₹1,500 monthly item due on the 1st, logged now, then this month's entry removed so it's due. */
async function dueGym(page: Page, split?: (d: ReturnType<typeof dialog>) => Promise<void>) {
  await openLogExpense(page);
  const d = dialog(page);
  await d.getByLabel("Amount").fill("1500");
  await d.getByRole("button", { name: /^Dining out/ }).click();
  await d.getByLabel("Note").fill("Gym");
  await d.getByRole("switch", { name: "Repeat every month" }).click();
  await d.getByLabel("Due on day").fill("1");
  if (split) await split(d);
  await d.getByRole("button", { name: /^Log ₹1,500/ }).click();
  await expect(row(page, "Gym")).toContainText("Recorded");
  await page.getByRole("button", { name: /Edit Gym, − ₹1,500/ }).click();
  await dialog(page).getByRole("button", { name: "Delete this entry" }).click();
}

test("Recurring split, I pay: Log expense saves the split and Record adds their share to People", async ({ page }) => {
  await setUpAccount(page);
  await dueGym(page, async (d) => {
    await d.getByRole("switch", { name: "Others owe me part of this" }).click();
    await addPerson(d, "Rohan");
    await expect(d).toContainText("It’ll be split the same way every month.");
  });

  const notices = page.getByRole("region", { name: "Notices" });
  await notices.getByRole("button", { name: "Record Gym" }).click();
  await expect(toast(page, "Recorded Gym · ₹1,500 · Rohan’s ₹750 added to People")).toBeVisible();
  await expect(row(page, "Gym")).toContainText("Recorded");
});

test("Recurring split, someone else pays: Record adds my share to what I owe", async ({ page }) => {
  await setUpAccount(page);
  await dueGym(page);

  await page.getByRole("button", { name: "Edit Gym", exact: true }).click();
  const d = dialog(page);
  await d.getByRole("switch", { name: "Split this every month" }).click();
  await d
    .getByRole("radiogroup", { name: "Who pays the bill" })
    .getByRole("radio", { name: "Someone else pays" })
    .click();
  await addPerson(d, "Rohan");
  await expect(d).toContainText("Your share is added to what you owe Rohan");
  await d.getByRole("button", { name: "Save changes" }).click();
  // The toast comes after the refresh, so Record sees the saved split.
  await expect(toast(page, "Gym updated")).toBeVisible();

  const notices = page.getByRole("region", { name: "Notices" });
  await notices.getByRole("button", { name: "Record Gym" }).click();
  await expect(toast(page, "Your ₹750 for Gym is added to what you owe Rohan.")).toBeVisible();
  await expect(row(page, "Gym")).toContainText("Added to People");
});
