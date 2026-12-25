import { test, expect } from "@playwright/test";
import { setUpAccount } from "./helpers";

// Handoff v4 §4 (cookie banner, Settings › Cookies & privacy) and §10 (Settings › Accessibility).

test("cookie banner: shown until a choice is made; Reject all turns Preferences off", async ({ page, context }) => {
  await context.clearCookies({ name: "sf_consent" });
  await page.goto("/");
  const banner = page.getByRole("region", { name: "Cookies and storage" });
  await expect(banner).toBeVisible();
  await expect(banner).not.toContainText("No tracking");
  await expect(banner.getByRole("link", { name: "How we use storage" })).toHaveAttribute("href", "/cookies");
  await banner.getByRole("button", { name: "Reject all" }).click();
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
  await banner.getByRole("button", { name: "Customize" }).click();
  await expect(banner.getByRole("switch", { name: "Essential, always on" })).toHaveAttribute("aria-disabled", "true");
  await banner.getByRole("switch", { name: "Site measurement (18+)" }).click();
  expect(await page.evaluate(() => sessionStorage.getItem("sf-site-measurement"))).toBeNull();
  await banner.getByRole("button", { name: "Save choices" }).click();
  await expect(banner).toHaveCount(0);
  const consent = (await context.cookies()).find((c) => c.name === "sf_consent");
  expect(consent?.value).toMatch(/^v2\.a0\.p0\.o0\./);
  await page.goto("/cookies");
  await expect(page.getByText("Allowed for signed-out visits in this tab.")).toBeVisible();
  await expect(page.getByText("Speed Insights")).toBeVisible();
});

test("cookie banner: Accept all enables both storage groups and tab-scoped site measurement", async ({
  page,
  context,
}) => {
  await page.goto("/");
  const banner = page.getByRole("region", { name: "Cookies and storage" });
  expect(await page.evaluate(() => sessionStorage.getItem("sf-site-measurement"))).toBeNull();
  await banner.getByRole("button", { name: "Accept all" }).click();
  await expect(banner).toHaveCount(0);
  const consent = (await context.cookies()).find((c) => c.name === "sf_consent");
  expect(consent?.value).toMatch(/^v2\.a0\.p1\.o1\./);
  expect(await page.evaluate(() => sessionStorage.getItem("sf-site-measurement"))).toMatch(/^v1\.\d{13}$/);
});

test("Settings › Cookies & privacy saves each group on this device", async ({ page, context }) => {
  await setUpAccount(page);
  await page.goto("/settings?s=priv");
  const preferences = page.getByRole("switch", { name: "Preferences storage" });
  await expect(preferences).toHaveAttribute("aria-checked", "false");
  await preferences.click();
  await expect(preferences).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText(/^Choice saved .* on this device\.$/)).toBeVisible();
  const consent = (await context.cookies()).find((c) => c.name === "sf_consent");
  expect(consent?.value).toMatch(/^v2\.a0\.p1\.o0\./);
  await page.getByRole("button", { name: /allow signed-out site measurement/ }).click();
  await page.getByRole("button", { name: "Turn off site measurement", exact: true }).first().click();
  expect(await page.evaluate(() => sessionStorage.getItem("sf-site-measurement"))).toBeNull();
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
