import { test, expect, type Page } from "@playwright/test";
import { isPhone, setUpAccount, show } from "./helpers";

// Handoff v9 §2 (v9.1): page entry on first and later visits, cross-page slides, menus, the main
// sheet, new rows, fades only with reduced motion, and press.

test.use({ reducedMotion: "no-preference" });

/** The transforms of every animation running now. */
const transforms = (page: Page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .flatMap((a) => (a.effect as KeyframeEffect).getKeyframes().map((k) => String(k.transform ?? k.scale ?? ""))),
  );

test("page entry: a first visit rises in, a later visit rises softly", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  const pills = page.getByRole("navigation", { name: "Main" });

  await pills.getByRole("button", { name: "Reports" }).click();
  expect(await transforms(page)).toContain("translateY(22px) scale(0.97)");

  await pills.getByRole("button", { name: "Dashboard" }).click();
  const later = await transforms(page);
  expect(later).toContain("translateY(14px) scale(0.99)");
  expect(later).not.toContain("translateY(22px) scale(0.97)");
});

test("reduced motion keeps fades only", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await setUpAccount(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Reports" }).click();
  expect((await transforms(page)).filter(Boolean)).toEqual([]);
  expect(await page.evaluate(() => document.getAnimations().length)).toBeGreaterThan(0);
});

test("a button presses in and springs back", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  const button = page.getByRole("button", { name: "Record income" }).first();
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  expect(
    await button.evaluate((el) =>
      el.getAnimations().flatMap((a) => (a.effect as KeyframeEffect).getKeyframes().map((k) => k.scale)),
    ),
  ).toContain("0.94");
  await page.mouse.up();
});

test("Settings → Account slides forward", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  await page.goto("/settings");
  await page.getByRole("button", { name: /^Account menu/ }).click();
  await page.getByRole("menuitem", { name: /Account profile/ }).click();
  await page.waitForURL("**/settings/account**");
  await expect.poll(() => transforms(page)).toContain("translateX(36px) scale(0.985)");
});

test("the account menu animates out", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  await page.getByRole("button", { name: /^Account menu/ }).click();
  const menu = page.getByRole("menu", { name: "Account" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  // Still there for a moment while it closes, then gone.
  expect(await page.locator('[role="menu"]').count()).toBe(1);
  await expect(menu).toHaveCount(0);
});

test("the Log expense sheet has its own motion, and a new ledger row gets the lime tint", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  await page.getByRole("button", { name: "Log expense" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Log expense" });
  await expect(sheet.getByLabel("Amount")).toBeFocused();
  expect(await sheet.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe("0.42s");

  await sheet.getByLabel("Amount").fill("500");
  await sheet.getByRole("button", { name: /^Groceries/ }).click();
  await sheet.getByRole("button", { name: "Log ₹500" }).click();
  await expect(sheet).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() =>
        document
          .getAnimations()
          .some((a) =>
            (a.effect as KeyframeEffect)
              .getKeyframes()
              .some((k) => String(k.backgroundColor ?? "").includes("color-mix")),
          ),
      ),
    )
    .toBe(true);
});

test("line charts sweep left to right: the actual line to today, then the projection", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  // A short window keeps the chart below the fold, so its draw-in waits, paused, to be read.
  await page.setViewportSize({ width: 1280, height: 120 });
  await setUpAccount(page);
  // Until payday: a solid line up to today and a dashed projection after it, in one stretched svg.
  const read = () => page.evaluate(() => {
    const dashed = [...document.querySelectorAll<SVGPathElement>("svg path")].find(
      (p) => getComputedStyle(p).strokeDasharray !== "none" && getComputedStyle(p).fill === "none",
    )!;
    const solid = [...dashed.ownerSVGElement!.querySelectorAll<SVGPathElement>("path")].find(
      (p) => getComputedStyle(p).strokeDasharray === "none" && getComputedStyle(p).fill === "none",
    )!;
    const t = (el: Element) => el.getAnimations()[0]?.effect?.getTiming();
    return { solid: t(solid), dashed: t(dashed) };
  });
  // Under load the chart may still be waiting for a size, so wait for its draw-in to be set up.
  await expect.poll(async () => (await read()).dashed?.delay).toBeGreaterThan(0);
  const timing = await read();
  expect(timing.solid?.delay).toBe(0);
  expect(timing.dashed?.delay).toBeGreaterThan(0);
  // The projection starts where the actual line ends.
  expect(
    Math.abs(Number(timing.solid!.delay) + Number(timing.solid!.duration) - Number(timing.dashed!.delay)),
  ).toBeLessThan(30);
});

test("reaching a goal bursts confetti, adding below the target doesn't", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  await show(page, "Goals");
  await page.getByRole("button", { name: "New goal" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Goal name").fill("Bike");
  await dialog.getByLabel("Target amount").fill("6000");
  await dialog.getByLabel(/Already saved/).fill("1000");
  await dialog.getByRole("button", { name: "Create goal" }).click();
  const goal = page.locator('[data-testid="goal-row"][data-name="Bike"]');
  const add = async (amount: string) => {
    await goal.getByRole("button", { name: "Add money to Bike" }).click();
    await page.getByRole("dialog").getByLabel("Amount").fill(amount);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Add ₹/ })
      .click();
  };

  // Still below the target: no confetti.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await add("1000");
  await expect(goal).toContainText("₹2,000 of ₹6,000");
  await page.waitForTimeout(600);
  await expect(page.locator("canvas[data-confetti]")).toHaveCount(0);

  // This one reaches it.
  await add("4000");
  await expect(page.locator("canvas[data-confetti]")).toHaveCount(1);
  await expect(page.locator("canvas[data-confetti]")).toHaveCount(0, { timeout: 4000 });
});

test("logging an expense bounces the Safe to spend figure and the Log expense button", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  // The bounce is short (560ms): record every element that starts it.
  await page.evaluate(() => {
    const w = window as unknown as { bounced: string[] };
    w.bounced = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, frames, opts) {
      if (Array.isArray(frames) && frames.some((f) => f.transform === "scale(1.12)"))
        w.bounced.push(this.id || (this as HTMLElement).dataset.testid || this.tagName);
      return animate.call(this, frames, opts);
    };
  });
  await page.getByRole("button", { name: "Log expense" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Log expense" });
  await sheet.getByLabel("Amount").fill("300");
  await sheet.getByRole("button", { name: /^Groceries/ }).click();
  await sheet.getByRole("button", { name: "Log ₹300" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { bounced: string[] }).bounced.sort()))
    .toEqual(["open-fast-expense-btn", "safe-to-spend"]);
});
