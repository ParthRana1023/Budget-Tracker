import { test, expect } from "@playwright/test";
import { setUpAccount } from "./helpers";

// Handoff v4 §4 (cookie banner, Settings › Cookies & privacy) and §10 (Settings › Accessibility).

test("cookie banner: shown until a choice is made; Essential only turns Preferences off", async ({ page, context }) => {
  await context.clearCookies({ name: "sf_consent" });
  await page.goto("/");
  const banner = page.getByRole("region", { name: "Cookies and storage" });
  await expect(banner).toBeVisible();
  await expect(banner).not.toContainText("No tracking");
  await expect(banner.getByRole("link", { name: "How we use storage" })).toHaveAttribute("href", "/cookies");
  await banner.getByRole("button", { name: "Essential only" }).click();
  await expect(banner).toHaveCount(0);
  const consent = (await context.cookies()).find((c) => c.name === "sf_consent");
  expect(consent?.value).toMatch(/^v2\.a0\.p0\.o0\.\d{4}-\d{2}-\d{2}$/);
  await page.reload();
  await expect(page.getByRole("region", { name: "Cookies and storage" })).toHaveCount(0);

  await page.goto("/cookies");
  await expect(page.getByRole("heading", { name: "Preferences" }).locator("..")).toContainText("Off for this device");
});

test("cookie banner: Choose opens the four groups in place and saves just those", async ({ page, context }) => {
  await context.clearCookies({ name: "sf_consent" });
  await page.goto("/");
  const banner = page.getByRole("region", { name: "Cookies and storage" });
  await banner.getByRole("button", { name: "Choose" }).click();
  await expect(banner.getByRole("switch", { name: "Essential, always on" })).toHaveAttribute("aria-disabled", "true");
  await banner.getByRole("switch", { name: "Analytics" }).click();
  await banner.getByRole("button", { name: "Save choices" }).click();
  await expect(banner).toHaveCount(0);
  const consent = (await context.cookies()).find((c) => c.name === "sf_consent");
  expect(consent?.value).toMatch(/^v2\.a1\.p0\.o0\./);
  await page.goto("/cookies");
  await expect(page.getByRole("heading", { name: "Analytics" }).locator("..")).toContainText("On for this device");
  await expect(page.getByText("Speed Insights")).toBeVisible();
});

test("Settings › Cookies & privacy saves each group on this device", async ({ page, context }) => {
  await setUpAccount(page);
  await page.goto("/settings?s=priv");
  const analytics = page.getByRole("switch", { name: "Analytics" });
  await expect(analytics).toHaveAttribute("aria-checked", "false");
  await analytics.click();
  await expect(analytics).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText(/^Choice saved .* on this device\.$/)).toBeVisible();
  const consent = (await context.cookies()).find((c) => c.name === "sf_consent");
  expect(consent?.value).toMatch(/^v2\.a1\.p1\.o1\./);
});

test("Settings › Accessibility applies at once and before first paint", async ({ page }) => {
  await setUpAccount(page);
  await page.goto("/settings?s=a11y");
  await page.getByRole("radio", { name: "Reduce" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce");
  await page.getByRole("radio", { name: "Large", exact: true }).click();
  await page.getByRole("switch", { name: "Higher contrast" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-contrast", "more");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce");
  await expect(page.locator("html")).toHaveAttribute("data-contrast", "more");
  expect(await page.evaluate(() => document.documentElement.style.zoom)).toBe("1.12");
  await page.getByRole("button", { name: "Reset to defaults" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-contrast", "more");
  await expect(page.getByRole("button", { name: "Reset to defaults" })).toBeDisabled();
});
