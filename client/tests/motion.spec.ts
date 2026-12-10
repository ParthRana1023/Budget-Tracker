import { test, expect, type Page } from "@playwright/test";
import { isPhone, setUpAccount } from "./helpers";

// Handoff v9 §2: page entry on first and later visits, fades only with reduced motion, and press.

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
  expect(later).toContain("translateY(10px)");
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
