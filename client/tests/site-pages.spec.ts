import { test, expect } from "@playwright/test";
import { isPhone, setUpAccount } from "./helpers";
import { RELEASES } from "../src/lib/changelog.mjs";
import { longDate } from "../src/lib/appNotices.mjs";
import { POLICY_VERSION, TERMS_VERSION } from "../src/lib/policy.mjs";

// Design handoff v11: doc pages with the shared header, side nav and footer.

const PAGES: Array<[path: string, heading: RegExp, navLabel: string]> = [
  ["/about", /Budgeting that starts with what you keep\./, "About"],
  ["/privacy", /Your money data, and what we do with it\./, "Privacy policy"],
  ["/terms", /The terms for using SaveFirst\./, "Terms of service"],
  ["/security", /How we keep your data safe\./, "Security"],
  ["/cookies", /What SaveFirst keeps on your device\./, "Cookies & storage"],
  ["/faq", /Questions, answered\./, "FAQ"],
  ["/help", /How can we help\?/, "Help"],
  ["/whats-new", /Everything that’s changed\./, "What’s new"],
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
    const policy = longDate(POLICY_VERSION);
    await expect(page.getByText(`Last updated ${policy} · Applies from ${policy}`)).toBeVisible();
    await expect(page.getByText("The short version")).toBeVisible();
    await page.goto("/terms");
    const terms = longDate(TERMS_VERSION);
    await expect(page.getByText(`Last updated ${terms} · Applies from ${terms}`)).toBeVisible();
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

  test("FAQ keeps one question open at a time, the first to start", async ({ page }) => {
    await page.goto("/faq");
    const first = page.getByRole("button", { name: "What is SaveFirst?" });
    const free = page.getByRole("button", { name: "Is it free?" });
    await expect(first).toHaveAttribute("aria-expanded", "true");
    await free.click();
    await expect(free).toHaveAttribute("aria-expanded", "true");
    await expect(first).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByText("Create an account with your email and start your first cycle today.")).toBeVisible();
    await free.click();
    await expect(free).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("link", { name: "Contact us" })).toHaveAttribute("href", "/contact");
  });

  test("Help search needs every word and shows each result's topic", async ({ page }) => {
    await page.goto("/help");
    await expect(page.getByRole("heading", { level: 2, name: "Bank messages" })).toBeVisible();
    const search = page.getByRole("searchbox", { name: "Search help" });
    await search.fill("new TOKEN");
    await expect(page.getByText("1 guide", { exact: true })).toBeVisible();
    const guide = page.getByRole("button", { name: /Make a new token/ });
    await expect(guide).toContainText("Bank messages");
    await guide.click();
    await expect(page.getByText("Tap Make new token. The old token stops working straight away.")).toBeVisible();
    await search.fill("token zebra");
    await expect(page.getByText("Nothing matches that. Try other words, or browse the FAQ.")).toBeVisible();
    await search.fill("");
    await expect(page.getByRole("heading", { level: 2, name: "Getting started" })).toBeVisible();
  });

  test("the public bank message guide explains keyword triggers for different banks", async ({ page }) => {
    await page.goto("/help");
    const guide = page.getByRole("link", { name: "iPhone Shortcut setup guide" });
    await expect(guide.locator("span")).toHaveCSS("text-decoration-line", "underline");
    await expect(guide.locator("svg")).toBeVisible();
    await guide.click();
    await expect(page).toHaveURL(/\/help\/bank-messages$/);
    await expect(page.getByRole("heading", { level: 1, name: "Set up bank messages on iPhone" })).toBeVisible();
    const triggers = page.locator("section").filter({ has: page.getByRole("heading", { name: /Choose your bank/ }) });
    await expect(triggers).toContainText("Message Contains");
    await expect(triggers.getByText("paid from HSBC", { exact: true })).toBeVisible();
    await expect(triggers.getByText("credited for", { exact: true })).toBeVisible();
    await expect(triggers).toContainText("Sent Rs.");
    await expect(triggers).toContainText("Other bank or format");
    await expect(triggers).not.toContainText("Sender");
  });

  test("the iOS 27 guide copies a bank-specific prompt with the current URL and a token placeholder", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/help/bank-messages");
    const bank = page.getByRole("combobox", { name: "Bank", exact: true });
    const prompt = page.getByRole("textbox", { name: "Shortcuts prompt", exact: true });
    await expect(prompt).toHaveCount(0);
    await bank.selectOption("hsbc");
    await expect(prompt).toHaveValue(/SaveFirst HSBC SMS[\s\S]*"paid from HSBC"[\s\S]*"credited for"/);
    await bank.selectOption("hdfc");
    await expect(prompt).toHaveValue(/SaveFirst HDFC Bank SMS[\s\S]*Sent Rs\.[\s\S]*credited to HDFC Bank/);
    await bank.selectOption("other");
    await expect(page.getByText(/Open a transaction alert in Messages/)).toBeVisible();
    await expect(page.getByLabel("Outgoing payment phrase")).toHaveValue("");
    await expect(page.getByLabel("Incoming credit phrase")).toHaveValue("");
    await expect(prompt).toHaveValue(/YOUR_BANK_KEYWORD/);
    await expect(page.getByRole("button", { name: "Copy prompt" })).toBeDisabled();
    await page.getByLabel("Incoming credit phrase").fill("deposit credited");
    await page.getByRole("button", { name: "Copy prompt" }).click();
    await expect(page.getByText("Prompt copied.")).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.replace(/\r\n/g, "\n")).toBe(await prompt.inputValue());
    expect(copied).toContain('phrases: "deposit credited"');
    expect(copied).toContain(`${new URL(page.url()).origin}/api/ingest/sms`);
    expect(copied).toContain("Bearer REPLACE_WITH_SAVEFIRST_TOKEN");
  });

  test("What's new lists releases by date, newest marked Latest", async ({ page }) => {
    await page.goto("/whats-new");
    const first = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { level: 2 }) })
      .first();
    await expect(first).toContainText("Latest");
    await expect(first).toContainText(RELEASES[0].headline);
    const [day, month, year] = RELEASES[0].label.split(" ");
    await expect(first.getByRole("heading", { name: `${day} ${month}`, exact: true })).toBeVisible();
    await expect(first.getByText(year, { exact: true })).toBeVisible();
    await expect(page.getByText(/^1\.\d$/)).toHaveCount(0);
  });

  test("forecast guidance is searchable and the site explains one-cycle choices", async ({ page }) => {
    await page.goto("/help");
    const search = page.getByRole("searchbox", { name: "Search help" });
    await search.fill("until payday forecast");
    await page.getByRole("button", { name: /Read the Until payday forecast/ }).click();
    await expect(page.getByText(/Could get tight means the low end/)).toBeVisible();

    await page.goto("/faq");
    await page.getByRole("button", { name: "Can I change a category limit for just one cycle?" }).click();
    await expect(page.getByText(/It applies to that pay cycle only/)).toBeVisible();

    await page.goto("/privacy");
    await expect(
      page.getByText(/Category limits you set for a single pay cycle and suggestions you dismiss/),
    ).toBeVisible();
  });

  test("landing links to the FAQ and every site page from the footer", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "See all questions" })).toHaveAttribute("href", "/faq");
    const footer = page.getByRole("contentinfo");
    for (const [name, href] of [
      ["About", "/about"],
      ["What’s new", "/whats-new"],
      ["Privacy", "/privacy"],
      ["Security", "/security"],
      ["Contact", "/contact"],
    ])
      await expect(footer.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
  });

  test("landing bottom bar on phones: after a screen of scrolling, once cookies are answered", async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await context.clearCookies({ name: "sf_consent" });
    await page.goto("/");
    const bar = page.getByTestId("landing-cta-bar");
    await page.evaluate(() => window.scrollTo(0, 1000));
    await expect(bar).toHaveAttribute("aria-hidden", "true");
    await page
      .getByRole("region", { name: "Cookies and storage" })
      .getByRole("button", { name: "Essential only" })
      .click();
    await page.evaluate(() => window.scrollTo(0, 1100));
    await expect(bar).toHaveAttribute("aria-hidden", "false");
    await expect(bar.getByRole("link", { name: "Create free account" })).toHaveAttribute("href", "/signup");
    await expect(bar.getByRole("link", { name: "Questions?" })).toHaveAttribute("href", "/faq");
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(bar).toHaveAttribute("aria-hidden", "true");
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(bar).toHaveAttribute("aria-hidden", "true");
  });

  test("signed in, the doc pages show the app navbar", async ({ page }) => {
    await setUpAccount(page);
    await page.goto("/about");
    const header = page.getByRole("banner");
    await expect(header.getByRole("link", { name: "SaveFirst, go to Dashboard" })).toHaveAttribute(
      "href",
      "/dashboard",
    );
    await expect(header.getByRole("button", { name: /account menu/i })).toBeVisible();
    await expect(header.getByRole("link", { name: "Get started" })).toHaveCount(0);
    await expect(header.getByRole("link", { name: "Sign in" })).toHaveCount(0);
  });
  test("link previews: every site page and the landing carry a 1200×630 image that loads signed out", async ({
    page,
    request,
  }) => {
    // Eight pages and images in one test: more than the default 30 s on a busy machine.
    test.setTimeout(90_000);
    for (const path of ["/", "/about", "/whats-new", "/faq", "/help", "/contact", "/privacy", "/terms"]) {
      await page.goto(path);
      const og = page.locator('meta[property="og:image"]');
      await expect(og, path).toHaveCount(1);
      await expect(page.locator('meta[property="og:image:width"]')).toHaveAttribute("content", "1200");
      await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");
      const img = await request.get(new URL((await og.getAttribute("content"))!).pathname, { maxRedirects: 0 });
      expect(img.status(), path).toBe(200);
      expect(img.headers()["content-type"]).toBe("image/png");
    }
  });
});
