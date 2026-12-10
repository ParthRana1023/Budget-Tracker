import { test, expect } from "@playwright/test";
import { openLogExpense, setUpAccount } from "./helpers";

// v7 Phase 4 (handoff "App-wide changes"): the landing page shows the app navbar when signed in,
// and a popup closes only when both the press and the release land on the scrim.

test("landing: signed in shows the app navbar and Open dashboard; signing out stays on it", async ({ page }) => {
  await setUpAccount(page);
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Create free account" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open dashboard" }).first()).toBeVisible();
  await page.getByRole("button", { name: /Account menu/ }).click();
  await expect(page.getByRole("menuitem", { name: "Settings" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.getByRole("dialog", { name: "Sign out?" }).getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL((u) => u.pathname === "/");
  await expect(page.getByRole("link", { name: "Create free account" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Account menu/ })).toHaveCount(0);
});

test("scrim: a drag that starts inside a dialog and ends outside it doesn't close it", async ({ page }) => {
  await setUpAccount(page);
  await openLogExpense(page);
  const dialog = page.getByRole("dialog");
  const box = (await dialog.getByLabel("Amount").boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(4, 4, { steps: 5 });
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await page.mouse.click(4, 4);
  await expect(dialog).toBeHidden();
});
