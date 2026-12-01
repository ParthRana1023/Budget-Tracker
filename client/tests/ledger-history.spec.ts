import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount, show } from "./helpers";

// v5 Phase 0d: the Ledger shows every entry ever logged, in pay-day cycles. This and last cycle
// start open, older ones closed; entries before last cycle are read-only.

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

test("ledger: earlier cycles in their own sections, older ones closed and read-only", async ({ page }) => {
  const email = await setUpAccount(page); // pay day 1
  const { admin, userId } = await asAdmin(email);
  const now = new Date();
  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 10);
  const older = new Date(now.getFullYear(), now.getMonth() - 2, 10);
  const endOf = (d: Date) => ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  for (const r of [
    admin.from("transactions").insert([
      { user_id: userId, type: "expense", amount: 45000, date: ymd(lastMonth), note: "Last month fuel" },
      { user_id: userId, type: "expense", amount: 30000, date: ymd(older), note: "Older lunch" },
    ]),
    // Two paydays done, so the older cycle is locked.
    admin.from("cycle_rollovers").insert([
      { user_id: userId, cycle_end: endOf(older), leftover: 0, rule_source: "default", seen_at: now.toISOString() },
      { user_id: userId, cycle_end: endOf(lastMonth), leftover: 0, rule_source: "default", seen_at: now.toISOString() },
    ]),
  ])
    expect((await r).error).toBeNull();

  await page.reload();
  await show(page, "Ledger");
  const ledger = page.locator("#ledger-body");

  // Last cycle starts closed (only this cycle is open); opened, it's editable and says so.
  const lastHead = ledger.getByRole("button", { name: /, last cycle\./ });
  await expect(lastHead).toHaveAttribute("aria-expanded", "false");
  await lastHead.click();
  await expect(lastHead).toHaveAttribute("aria-expanded", "true");
  await expect(ledger.getByText("Changes here come off this cycle’s safe to spend.")).toBeVisible();
  await expect(ledger.getByRole("button", { name: /^Edit Last month fuel/ })).toBeVisible();

  // The older cycle is read-only: its rows show why when tapped.
  const olderHead = ledger.getByRole("button", { name: /, read-only\./ });
  await expect(olderHead).toHaveAttribute("aria-expanded", "false");
  await olderHead.click();
  await expect(ledger.getByText("Entries before last cycle can’t be changed.")).toBeVisible();
  const oldRow = ledger.getByRole("button", { name: /^Older lunch.*Read-only, from a closed cycle/ });
  await expect(oldRow).toContainText("Closed cycle");
  await oldRow.click();
  await expect(ledger.getByRole("status").filter({ hasText: "from a cycle that’s closed" })).toBeVisible();
  await expect(ledger.getByRole("button", { name: /^Edit Older lunch/ })).toHaveCount(0);

  // The choice is remembered across a reload.
  await page.reload();
  await show(page, "Ledger");
  await expect(ledger.getByRole("button", { name: /, last cycle\./ })).toHaveAttribute("aria-expanded", "true");

  // Search reaches every cycle, and shows matches per cycle.
  await page.getByLabel("Search the ledger").fill("lunch");
  await expect(ledger.getByRole("button", { name: /, read-only\. 1 match/ })).toBeVisible();
  await expect(ledger.getByRole("button", { name: /^Older lunch/ })).toBeVisible();
});
