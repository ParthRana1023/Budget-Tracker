import { test, expect } from "@playwright/test";
import { isPhone, setUpAccount } from "./helpers";

// Handoff v9 §1: five pills in one app shell. Switching keeps the page (no reload), pushes
// history, and Back, Forward and refresh restore the view.

test("the five pills switch in place, with Back, Forward and refresh", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  const pills = page.getByRole("navigation", { name: "Main" });
  await expect(pills.getByRole("button")).toHaveText(["Dashboard", "Reports", "Trips", "Investments", "People"]);

  // A marker on window survives in-place switches but not a reload.
  await page.evaluate(() => ((window as unknown as { shell: number }).shell = 1));
  for (const [name, path] of [
    ["Reports", "/reports"],
    ["Trips", "/trips"],
    ["Investments", "/investments"],
    ["People", "/people"],
  ]) {
    await pills.getByRole("button", { name }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(pills.getByRole("button", { name })).toHaveAttribute("aria-current", "page");
  }
  expect(await page.evaluate(() => (window as unknown as { shell?: number }).shell)).toBe(1);

  await page.goBack();
  await expect(page).toHaveURL(/\/investments$/);
  await expect(pills.getByRole("button", { name: "Investments" })).toHaveAttribute("aria-current", "page");
  await page.goForward();
  await expect(pills.getByRole("button", { name: "People" })).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(pills.getByRole("button", { name: "People" })).toHaveAttribute("aria-current", "page");

  // The old Reports address still works and moves to /reports.
  await page.goto("/dashboard?view=reports");
  await expect(page).toHaveURL(/\/reports$/);
  await expect(pills.getByRole("button", { name: "Reports" })).toHaveAttribute("aria-current", "page");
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
