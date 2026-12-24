import { test, expect, type Page } from "@playwright/test";
import { asAdmin, isPhone, setUpAccount, show } from "./helpers";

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

/**
 * Records every chart path that animates from now on, by its place in its svg. In Until payday:
 * 0 the actual area, 1 the projected area, 2 the actual line, 3 the projection.
 */
const spyPaths = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { redrawn: number[] };
    w.redrawn = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, ...args: Parameters<Element["animate"]>) {
      if (this instanceof SVGPathElement)
        w.redrawn.push([...this.ownerSVGElement!.querySelectorAll("path")].indexOf(this));
      return animate.apply(this, args);
    };
  });
const redrawn = (page: Page) => page.evaluate(() => (window as unknown as { redrawn: number[] }).redrawn);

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

test("anything clickable lifts on hover by its size and settles back on leave", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  const lift = (name: string) =>
    page
      .getByRole("navigation", { name: "Main" })
      .getByRole("button", { name })
      .evaluate((el) =>
        el.getAnimations().flatMap((a) => (a.effect as KeyframeEffect).getKeyframes().map((k) => k.translate)),
      );
  const pill = page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Reports" });
  const h = (await pill.boundingBox())!.height;
  await pill.hover();
  expect(await lift("Reports")).toContain(`0px -${h >= 56 ? 3 : h >= 32 ? 2 : 1}px`);
  await page.mouse.move(0, 0);
  await expect.poll(() => lift("Reports")).toEqual([]);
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
  const read = () =>
    page.evaluate(() => {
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

test("a projection that runs short regrows from today; the actual line only rescales", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  const email = await setUpAccount(page);
  // ₹75,000 spent early in the cycle: the projection runs below ₹0, so the axis follows the slider.
  const { admin, userId } = await asAdmin(email);
  const t = new Date();
  const day = (d: number) => {
    const x = new Date(t.getFullYear(), t.getMonth(), Math.min(d, t.getDate()));
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  };
  const { error } = await admin
    .from("transactions")
    .insert(
      [1, 2, 3, 4, 5].map((d) => ({ user_id: userId, type: "expense", amount: 1500000, date: day(d), note: "Big" })),
    );
  if (error) throw error;
  await page.reload();
  await expect(page.getByText(/Likely short around/).first()).toBeVisible();
  await page.waitForTimeout(1500); // let the draw-in finish
  await spyPaths(page);
  await page.locator("#run-burn").focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(200);
  // Only the projection redraws (its area is hidden while short); the actual line and area keep their place.
  expect(await redrawn(page)).toEqual([3]);
});

test("a rescale mid-drag never redraws the actual line", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  // A two-line chart: the actual line to the middle, the projection after it.
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<svg id="probe" viewBox="0 0 100 100" preserveAspectRatio="none" style="position:fixed;top:0;left:0;width:400px;height:100px;z-index:99">
        <path d="M0 20 L50 40" style="fill:none;stroke:white;stroke-width:2" />
        <path d="M50 40 L100 60" style="fill:none;stroke:red;stroke-width:2;stroke-dasharray:6 5" />
      </svg>`,
    );
  });
  await page.waitForTimeout(1500); // let the draw-in finish
  await spyPaths(page);
  // A drag: the projection changes every few ms, then the axis rescales and the actual line moves
  // in the same render as the projection.
  await page.evaluate(async () => {
    const [actual, projection] = document.querySelectorAll<SVGPathElement>("#probe path");
    const tick = () => new Promise((r) => setTimeout(r, 10));
    for (const y of [62, 64, 66, 68]) {
      projection.setAttribute("d", `M50 40 L100 ${y}`);
      await tick();
    }
    actual.setAttribute("d", "M0 15 L50 30");
    projection.setAttribute("d", "M50 30 L100 70");
    await tick();
  });
  await page.waitForTimeout(100);
  // The first change redraws the projection; after that it's mid-drag, and the actual line never redraws.
  expect(await redrawn(page)).toEqual([1]);
});

test("line bars wait for their card, then fill from empty one after another", async ({ page }) => {
  await setUpAccount(page);
  // A card below the fold with a two-segment bar, like Where flexible money went.
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<section id="probe" style="margin-top:300vh;display:flex;height:12px;width:300px">
        <span data-grow style="width:40%;background:red"></span>
        <span data-grow style="width:60%;background:blue"></span>
      </section>`,
    );
  });
  const widths = () =>
    page.$$eval("#probe [data-grow]", (els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));
  await page.waitForTimeout(300);
  expect(await widths()).toEqual([0, 0]); // held empty until it's on screen
  const delays = await page.$$eval("#probe [data-grow]", (els) =>
    els.map((el) => el.getAnimations()[0]?.effect?.getTiming().delay),
  );
  expect(delays).toEqual([300, 380]); // the second segment follows the first
  await page.locator("#probe").scrollIntoViewIfNeeded();
  await expect.poll(widths, { timeout: 3000 }).toEqual([120, 180]);
});

test("column bars grow up from empty: a stacked column rises as one, the next column follows", async ({ page }) => {
  await setUpAccount(page);
  // Two columns using the simultaneous vertical animation.
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<section id="probe" style="margin-top:300vh;display:flex;align-items:flex-end;gap:8px;height:100px;width:200px">
        <div style="display:flex;flex-direction:column;justify-content:flex-end;height:100%;flex:1">
          <span data-grow="up" style="height:30%;background:red"></span>
          <span data-grow="up" style="height:50%;background:blue"></span>
        </div>
        <div style="display:flex;flex-direction:column;justify-content:flex-end;height:100%;flex:1">
          <span data-grow="up" style="height:60%;background:green"></span>
        </div>
      </section>`,
    );
  });
  const heights = () =>
    page.$$eval("#probe [data-grow]", (els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
  await page.waitForTimeout(300);
  expect(await heights()).toEqual([0, 0, 0]); // held empty until it's on screen
  const delays = await page.$$eval("#probe [data-grow]", (els) =>
    els.map((el) => el.getAnimations()[0]?.effect?.getTiming().delay),
  );
  expect(delays).toEqual([300, 300, 380]); // a column's segments together, the next column after
  await page.locator("#probe").scrollIntoViewIfNeeded();
  await expect.poll(heights, { timeout: 3000 }).toEqual([30, 50, 60]);
});

test("month over month stacks grow one segment at a time from the bottom", async ({ page }) => {
  await setUpAccount(page);
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<section id="probe" style="margin-top:300vh;display:flex;flex-direction:column;justify-content:flex-end;height:100px;width:100px">
        <span data-grow="stack" style="height:30%;background:red"></span>
        <span data-grow="stack" style="height:0%;background:green"></span>
        <span data-grow="stack" style="height:50%;background:blue"></span>
      </section>`,
    );
  });
  const segments = page.locator("#probe [data-grow]");
  await expect
    .poll(() =>
      segments.evaluateAll((elements) =>
        elements.map((el) => el.getAnimations()[0]?.effect?.getTiming().delay ?? null),
      ),
    )
    .toEqual([520, null, 300]);
  await page.locator("#probe").scrollIntoViewIfNeeded();
  await expect
    .poll(() => segments.evaluateAll((elements) => elements.map((el) => Math.round(el.getBoundingClientRect().height))))
    .toEqual([30, 0, 50]);
});

test("report income bounces and calendar fills rise once their charts come into view", async ({ page }) => {
  await setUpAccount(page);
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<section id="probe" style="margin-top:300vh;height:120px;position:relative">
        <span data-grow="drop" style="display:block;position:absolute;bottom:35%;width:100px;border-top:2px dashed"></span>
        <span data-grow="liquid" style="display:block;height:50%;background:blue">
          <span data-water-surface><span></span></span>
        </span><span data-water-inlet></span>
      </section>`,
    );
  });
  const frames = (selector: string) =>
    page
      .locator(`#probe ${selector}`)
      .evaluate((el) => (el.getAnimations()[0]?.effect as KeyframeEffect | undefined)?.getKeyframes() ?? []);
  await expect
    .poll(async () =>
      (await frames('[data-grow="drop"]')).map((f) => String(f.transform).match(/rotate\((-?\d+)deg\)/)?.[1]),
    )
    .toEqual(["-17", "-17", "-12", "0", "9", "0", "-5", "3", "-1", "0"]);
  const water = () => frames('[data-grow="liquid"]');
  await expect
    .poll(async () => (await water()).map((f) => f.height).filter((height) => height === "50%"))
    .toHaveLength(2);
  await expect.poll(async () => (await water()).some((f) => String(f.clipPath).includes("12px"))).toBe(true);
  await expect
    .poll(async () => (await frames("[data-water-inlet]")).map((f) => f.transform))
    .toContain("translateY(-16px) scale(0.5)");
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
