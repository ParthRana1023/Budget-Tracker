import { test, expect } from "@playwright/test";
import { isPhone, setUpAccount } from "./helpers";

// Handoff v9 §4: a dialog locks <html>, not <body>, and moves focus without scrolling, so
// opening and closing one never jumps the page.

test("opening and closing a dialog keeps the scroll position", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.evaluate(() => window.scrollTo(0, 300));
  const y = await page.evaluate(() => window.scrollY);
  expect(y).toBeGreaterThan(0);

  // Focus and press the opener from the keyboard, so nothing scrolls it into view first.
  const opener = page.getByRole("button", { name: "Log expense" }).first();
  await opener.evaluate((el: HTMLElement) => el.focus({ preventScroll: true }));
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Log expense" });
  await expect(dialog.getByLabel("Amount")).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("hidden");
  expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
  expect(await page.evaluate(() => window.scrollY)).toBe(y);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("");
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
});
