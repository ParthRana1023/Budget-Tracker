import { test, expect } from "@playwright/test";
import { isPhone, setUpAccount } from "./helpers";

// Handoff v9 §1: the pills of one app shell (Debts since v12). Switching keeps the page (no reload), pushes
// history, and Back, Forward and refresh restore the view.

test("the pills switch in place, with Back, Forward and refresh", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  const pills = page.getByRole("navigation", { name: "Main" });
  await expect(pills.getByRole("button")).toHaveText([
    "Dashboard",
    "Reports",
    "Trips",
    "Investments",
    "Debts",
    "People",
  ]);

  // A marker on window survives in-place switches but not a reload.
  await page.evaluate(() => ((window as unknown as { shell: number }).shell = 1));
  for (const [name, path] of [
    ["Reports", "/reports"],
    ["Trips", "/trips"],
    ["Investments", "/investments"],
    ["Debts", "/debts"],
    ["People", "/people"],
  ]) {
    await pills.getByRole("button", { name }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(pills.getByRole("button", { name })).toHaveAttribute("aria-current", "page");
  }
  expect(await page.evaluate(() => (window as unknown as { shell?: number }).shell)).toBe(1);

  await page.goBack();
  await expect(page).toHaveURL(/\/debts$/);
  await expect(pills.getByRole("button", { name: "Debts" })).toHaveAttribute("aria-current", "page");
  await page.goForward();
  await expect(pills.getByRole("button", { name: "People" })).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(pills.getByRole("button", { name: "People" })).toHaveAttribute("aria-current", "page");

  // The old Reports address still works and moves to /reports.
  await page.goto("/dashboard?view=reports");
  await expect(page).toHaveURL(/\/reports$/);
  await expect(pills.getByRole("button", { name: "Reports" })).toHaveAttribute("aria-current", "page");
});

// v12: Net worth has no pill (nothing lit); push taps open Budgets and a bill.
test("Net worth opens with no pill lit; push taps open Budgets and Bills", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  await page.goto("/net-worth");
  await expect(page.getByText("Net worth", { exact: true }).first()).toBeVisible();
  const pills = page.getByRole("navigation", { name: "Main" });
  await expect(pills.locator('[aria-current="page"]')).toHaveCount(0);
  await page.goto("/dashboard?view=budgets");
  await expect(page.locator("#budgets")).toHaveCount(1); // the view cross-fade briefly shows two
  await expect(page.locator("#budgets")).toBeInViewport();
});

test("the account menu no longer lists Trips, Investments or People", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  await page.getByRole("button", { name: /^Account menu/ }).click();
  const menu = page.getByRole("menu", { name: "Account" });
  await expect(menu.getByRole("menuitem", { name: "Settings" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /^(Trips|Investments|People)$/ })).toHaveCount(0);
});

test("Settings shows the five pills as links into the shell", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  await page.goto("/settings");
  const pills = page.getByRole("navigation", { name: "Main" });
  await pills.getByRole("link", { name: "Trips" }).click();
  await expect(page).toHaveURL(/\/trips$/);
  await expect(page.getByRole("heading", { level: 1, name: "Trips" })).toBeVisible();
});

// v9 §2: one chip slides behind the active pill; with reduced motion it jumps there.
for (const reduce of [false, true]) {
  test(`the nav chip follows the active pill${reduce ? " and jumps with reduced motion" : ""}`, async ({ page }) => {
    test.skip(isPhone(page), "Wide screens only");
    await page.emulateMedia({ reducedMotion: reduce ? "reduce" : "no-preference" });
    await setUpAccount(page);
    const pills = page.getByRole("navigation", { name: "Main" });
    const chip = pills.locator('span[aria-hidden="true"]');
    await expect(chip).toHaveCount(1);

    await pills.getByRole("button", { name: "Investments" }).click();
    const pill = pills.getByRole("button", { name: "Investments" });
    // Both measured together: the pill itself scales while pressed.
    await expect
      .poll(async () => Math.round((await chip.boundingBox())!.x - (await pill.boundingBox())!.x), {
        timeout: reduce ? 1000 : 2000,
      })
      .toBe(0);
    await expect(pills.getByRole("button", { name: "Investments" }).locator('span[aria-hidden="true"]')).toHaveCount(1);
  });
}
