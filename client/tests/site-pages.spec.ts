import { test, expect } from "@playwright/test";
import { isPhone, setUpAccount } from "./helpers";

// Design handoff v11: doc pages with the shared header, side nav and footer.

const PAGES: Array<[path: string, heading: RegExp, navLabel: string]> = [
  ["/about", /Budgeting that starts with what you keep\./, "About"],
  ["/privacy", /Your money data, and what we do with it\./, "Privacy policy"],
  ["/terms", /The terms for using SaveFirst\./, "Terms of service"],
  ["/security", /How we keep your data safe\./, "Security"],
  ["/cookies", /What SaveFirst keeps on your device\./, "Cookies & storage"],
];

test.describe("Site pages", () => {
  for (const [path, heading, navLabel] of PAGES) {
    test(`${path} opens signed out with the nav marking it`, async ({ page }) => {
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      const nav = isPhone(page) ? page.getByRole("navigation", { name: "Site pages" }) : page.locator("aside");
      await expect(nav.getByRole("link", { name: navLabel, exact: true })).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("banner").getByRole("link", { name: "Get started" })).toBeVisible();
      await expect(page.getByRole("contentinfo")).toContainText("© 2026 SaveFirst");
    });
  }

  test("legal pages show the date they apply from", async ({ page }) => {
    await page.goto("/privacy");
    await expect(page.getByText("Last updated 13 December 2026 · Applies from 13 December 2026")).toBeVisible();
    await expect(page.getByText("The short version")).toBeVisible();
  });

  test("On this page highlights the section scrolled to", async ({ page }) => {
    test.skip(isPhone(page), "the On this page list is for 920px and up");
    await page.goto("/terms");
    const toc = page.getByRole("navigation", { name: "On this page" });
    await expect(toc.getByRole("link")).toHaveCount(11);
    await toc.getByRole("link", { name: /Law and disputes/ }).click();
    await expect(page).toHaveURL(/#t-law$/);
    const color = (name: RegExp) => toc.getByRole("link", { name }).evaluate((a) => getComputedStyle(a).color);
    await expect.poll(async () => (await color(/Law and disputes/)) !== (await color(/Agreeing/))).toBe(true);
  });

  test("signed in, the header offers only Open dashboard", async ({ page }) => {
    await setUpAccount(page);
    await page.goto("/about");
    const header = page.getByRole("banner");
    await expect(header.getByRole("link", { name: "Open dashboard" })).toHaveAttribute("href", "/dashboard");
    await expect(header.getByRole("link", { name: "Get started" })).toHaveCount(0);
    await expect(header.getByRole("link", { name: "Sign in" })).toHaveCount(0);
  });
});
