import { test, expect } from "@playwright/test";
import { openRecordIncome, setUpAccount } from "./helpers";

// v5 Phase 4 (handoff §5): investments kept apart from safe to spend. Add one, record interest
// (paid out, split), close it with a gain; market-linked types have no rate. Only free savings
// (saved since logging began, less goals and investments) can be invested.

test("investments: add an FD, record interest, close it; a SIP has no rate", async ({ page }) => {
  await setUpAccount(page);
  const card = page.getByRole("region", { name: "Investments" });
  await card.getByRole("button", { name: "Add an investment" }).click();
  await page.waitForURL("**/investments");
  await expect(page.getByText("No investments yet")).toBeVisible();

  await page.getByRole("button", { name: "Add investment" }).first().click();
  const add = page.getByRole("dialog", { name: "Add investment" });
  await expect(add.getByRole("radio", { name: /Fixed deposit/ })).toHaveAttribute("aria-checked", "true");
  await add.getByRole("button", { name: "Add investment" }).click();
  await expect(add.getByText("Give it a name, like SBI fixed deposit.")).toBeVisible();
  await add.getByLabel("Name").fill("SBI fixed deposit");
  await add.getByLabel("Amount put in").fill("20000");
  await expect(add).toContainText("₹20,000 is more than the ₹0 of your savings that’s free to invest.");
  await add.getByRole("button", { name: "Add investment" }).click();
  await expect(add.getByRole("alert")).toHaveText(
    "That’s more than the ₹0 of your savings that’s free to invest. Lower the amount, or start it later. Money in goals stays there.",
  );
  await add.getByRole("button", { name: "Close" }).first().click();

  // A salary this cycle sets aside 20% (₹20,000): that's free to invest.
  await page.getByRole("button", { name: "Dashboard" }).first().click();
  await openRecordIncome(page);
  await page.getByRole("dialog").getByLabel("Amount").fill("100000");
  await page.getByRole("dialog").getByRole("button", { name: "Save ₹1,00,000" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Added ₹1,00,000" })).toBeVisible();
  await page.goto("/investments");
  await expect(page.getByTestId("free-savings")).toHaveText(
    "₹20,000 of your savings is free to invest. Money in goals stays there.",
  );

  await page.getByRole("button", { name: "Add investment" }).first().click();
  await add.getByLabel("Name").fill("SBI fixed deposit");
  await add.getByLabel("Amount put in").fill("20000");
  await add.getByLabel(/^Interest rate/).fill("6");
  await add.getByLabel("Interest paid").selectOption("quarterly");
  await expect(add).toContainText("About ₹300 interest every quarter.");
  await expect(add).toContainText(
    "₹20,000 comes out of your savings, leaving ₹0. Your account balance goes down by the same amount.",
  );
  await add.getByRole("button", { name: "Add investment" }).click();

  await expect(
    page.getByRole("status").filter({ hasText: "SBI fixed deposit added · not counted in safe to spend" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("₹20,000");
  await expect(page.getByTestId("free-savings")).toContainText("₹0 of your savings is free to invest.");
  const row = page.locator('[data-testid="inv-row"][data-name="SBI fixed deposit"]');
  await row.getByRole("button", { name: /SBI fixed deposit/ }).click();
  await expect(row).toContainText("Interest paid");
  await expect(row).toContainText("Every quarter");

  // Interest paid out, all to safe to spend (Money Split, handoff v6 §8).
  await row.getByRole("button", { name: "Record interest" }).click();
  const rec = page.getByRole("dialog", { name: "Record interest" });
  await rec.getByLabel("Interest received").fill("1500");
  await expect(rec.getByRole("radio", { name: /^Keep it invested/ })).toHaveAttribute("aria-checked", "true");
  await rec.getByRole("radio", { name: /^Safe to spend/ }).click();
  await expect(rec).toContainText("Safe to spend+₹1,500");
  await rec.getByRole("button", { name: "Record ₹1,500" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "₹1,500 interest recorded · ₹1,500 to safe to spend" }),
  ).toBeVisible();
  await expect(row).toContainText("₹1,500");

  // Close early with ₹1,000 above what was put in.
  await row.getByRole("button", { name: "Close early" }).click();
  const close = page.getByRole("dialog", { name: "Close investment" });
  await expect(close.getByLabel("Amount received")).toHaveValue("20,000");
  await close.getByLabel("Amount received").fill("21000");
  await expect(close).toContainText("₹1,000 of it is more than you put in, so it counts as income.");
  // Split it: ₹5,000 to safe to spend, the rest back to savings.
  await close.getByRole("radio", { name: /^Split it/ }).click();
  await close.getByRole("button", { name: /^Savings$/ }).click();
  await close.getByRole("button", { name: /^Safe to spend$/ }).click();
  await close.getByRole("radio", { name: "Custom amounts" }).click();
  await close.getByLabel("Safe to spend", { exact: true }).fill("5000");
  await expect(close.getByLabel("Savings", { exact: true })).toHaveValue("16,000");
  await close.getByRole("button", { name: "Close it" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "SBI fixed deposit closed · ₹16,000 to savings · ₹5,000 to safe to spend" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Closed" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("₹0");
  // ₹1,000 gain is income in safe to spend; ₹4,000 of what was put in moved there from savings.
  await expect(page.getByTestId("free-savings")).toContainText("₹16,000 of your savings is free to invest.");

  // Market-linked: no rate, the monthly amount label, the note.
  await page.getByRole("button", { name: "Add investment" }).first().click();
  const sip = page.getByRole("dialog", { name: "Add investment" });
  await sip.getByRole("radio", { name: /Mutual fund SIP/ }).click();
  await expect(sip.getByLabel("Monthly SIP amount")).toBeVisible();
  await expect(sip.getByLabel(/^Interest rate/)).toHaveCount(0);
  await expect(sip).toContainText("Market-linked, so there’s no fixed rate.");
  await sip.getByRole("button", { name: "Close" }).first().click();

  // Reports › Overview: interest this financial year.
  await page.goto("/dashboard?view=reports");
  const rep = page.getByRole("region", { name: "Investments" });
  await expect(rep).toContainText("Interest this year");
  await expect(rep).toContainText("₹1,500");

  // Delete the closed one: it and its interest go, no Undo.
  await page.goto("/investments");
  await row.getByRole("button", { name: /SBI fixed deposit/ }).click();
  await row.getByRole("button", { name: "Delete" }).click();
  const del = page.getByRole("dialog", { name: "Delete investment" });
  // Cancel and Delete investment share one row (no empty hint pushing Delete to a new line).
  const [cancelBox, delBox] = await Promise.all([
    del.getByRole("button", { name: "Cancel" }).boundingBox(),
    del.getByRole("button", { name: "Delete investment" }).boundingBox(),
  ]);
  if (cancelBox && delBox && cancelBox.width > 0) expect(Math.abs(cancelBox.y - delBox.y)).toBeLessThan(4);
  await expect(del).toContainText(
    "SBI fixed deposit will be removed. The money you put in goes back where it came from.",
  );
  await expect(del).toContainText("The 1 interest payment and the gain from closing itRemoved too");
  await del.getByRole("button", { name: "Delete investment" }).click();
  await expect(page.getByRole("status").filter({ hasText: "SBI fixed deposit deleted" })).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Closed" })).toHaveCount(0);
});
