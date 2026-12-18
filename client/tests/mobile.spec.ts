import { test, expect, type Page } from "@playwright/test";
import { asAdmin, isPhone, setUpAccount } from "./helpers";

// Design handoff v3, Mobile: bottom nav, phone pages, the Add sheet. Phone tests run in the
// mobile-chrome project; the wide-screen redirect runs in chromium.

const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
const tab = (page: Page, label: string) => nav(page).getByRole("button", { name: label, exact: true });

test.describe("Phones", () => {
  test.beforeEach(({ page }) => {
    test.skip(!isPhone(page), "Phone layout only");
  });

  test("the bottom nav switches pages in place and keeps the URL", async ({ page }) => {
    await setUpAccount(page);
    await expect(tab(page, "Home")).toHaveAttribute("aria-current", "page");
    // Home keeps the overview; budgets, bills and the ledger have their own pages.
    await expect(page.getByTestId("safe-to-spend")).toBeVisible();
    await expect(page.locator('[data-testid="budget-row"]').first()).toBeHidden();

    await tab(page, "Ledger").click();
    await expect(page).toHaveURL(/\/ledger$/);
    await expect(page.locator("#ledger-body")).toBeVisible();
    await expect(page.getByRole("button", { name: "Ledger", expanded: true })).toHaveCount(0); // always open

    await tab(page, "More").click();
    await expect(page).toHaveURL(/\/more$/);
    await expect(page.getByRole("heading", { name: "More" })).toBeVisible();
    await page.getByRole("button", { name: /^Budgets/ }).click();
    await expect(page).toHaveURL(/\/budgets$/);
    await expect(page.locator('[data-testid="budget-row"][data-name="Groceries"]')).toContainText("₹0 / ₹10,000");
    await expect(tab(page, "More")).toHaveAttribute("aria-current", "page");
    await page.getByRole("button", { name: "More", exact: true }).first().click();
    await page.getByRole("button", { name: /^Bills & recurring/ }).click();
    await expect(page.locator('[data-testid="bill-row"][data-name="Rent"]')).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/more$/);
    await expect(page.getByRole("heading", { name: "More" })).toBeVisible();

    // A phone page opens straight from its URL. While it streams in, React can hold a second copy in
    // a hidden slot (div#S:0[hidden]) for a moment: match the visible one.
    await page.goto("/goals");
    await expect(page.getByText("No goals yet.").filter({ visible: true })).toBeVisible();
  });

  test("Add opens a sheet: tabs keep the amount, a chip and Log make three taps", async ({ page }) => {
    await setUpAccount(page);
    await page.getByRole("button", { name: "Add an entry" }).click();
    const sheet = page.getByRole("dialog", { name: "Log expense" });
    await expect(sheet.getByRole("tab", { name: "Expense" })).toHaveAttribute("aria-selected", "true");
    await expect(sheet.getByRole("button", { name: "Cancel" })).toBeHidden();
    await sheet.getByLabel("Amount").fill("250");

    await sheet.getByRole("tab", { name: "Income" }).click();
    const income = page.getByRole("dialog", { name: "Record income" });
    await expect(income.getByLabel("Amount")).toHaveValue("250");
    await income.getByRole("tab", { name: "Expense" }).click();
    await expect(sheet.getByLabel("Amount")).toHaveValue("250");

    await sheet.getByRole("group", { name: "Category" }).getByRole("button", { name: "Groceries" }).click();
    await sheet.getByRole("button", { name: "Log ₹250" }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByText("Logged ₹250 to Groceries")).toBeVisible();

    await tab(page, "Ledger").click();
    await expect(page.locator("#ledger-body").getByRole("button", { name: /^Edit Groceries/ })).toBeVisible();
  });

  test("the Ledger tab stays visible without a scroll-reveal notification", async ({ page }) => {
    await page.addInitScript(() => {
      const Observer = window.IntersectionObserver;
      window.IntersectionObserver = class extends Observer {
        observe(target: Element) {
          // The embedded Ledger starts under a hidden ancestor on mobile. Model a browser
          // that doesn't deliver a fresh intersection notification after the tab opens.
          if (!target.closest("#ledger")) super.observe(target);
        }
      };
      localStorage.setItem("sf-ledger-open", "0");
    });
    await setUpAccount(page);
    await tab(page, "Ledger").click();
    await expect(page).toHaveURL(/\/ledger$/);
    await expect(tab(page, "Ledger")).toHaveAttribute("aria-current", "page");
    // An entrance animation can briefly give the tile full opacity even while it is
    // still waiting to reveal. Check the stable state, then the resulting visibility.
    const ledger = page.locator("#ledger > :first-child");
    await expect(ledger).not.toHaveClass(/\brv-wait\b/);
    await expect(ledger).toHaveCSS("opacity", "1");
    await expect(page.locator("#ledger-body")).toBeVisible();
  });

  test("dragging the handle down closes the sheet, asking first when half-filled", async ({ page }) => {
    await setUpAccount(page);
    const drag = async () => {
      // Measure once the sheet has slid in and stopped growing: it's anchored to the bottom, so
      // content that appears while typing moves its top (and the handle) up.
      await expect(page.getByRole("dialog")).toHaveCSS("transform", "none");
      const handle = page.getByRole("dialog").locator(":scope > div").first(); // 26px, aria-hidden
      let box = (await handle.boundingBox())!;
      await expect
        .poll(async () => {
          const was = box.y;
          await page.waitForTimeout(150);
          box = (await handle.boundingBox())!;
          return box.y === was;
        })
        .toBe(true);
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + 80, { steps: 4 });
      await page.mouse.move(x, y + 160, { steps: 4 });
      await page.mouse.up();
    };

    await page.getByRole("button", { name: "Add an entry" }).click();
    await page.getByRole("dialog").getByLabel("Amount").fill("90");
    await drag();
    await expect(page.getByRole("alertdialog", { name: "Discard changes" })).toBeVisible();
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.getByRole("button", { name: "Add an entry" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await drag();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("People: the list, then a person with a back arrow (v8 §2.1)", async ({ page }) => {
    const email = await setUpAccount(page);
    const { admin, userId } = await asAdmin(email);
    expect((await admin.from("people").insert({ user_id: userId, name: "Meera", note: "Flatmate" })).error).toBeNull();
    await page.goto("/people");
    await expect(page.getByTestId("person")).toHaveCount(0);
    await page
      .getByRole("list", { name: "Everyone" })
      .getByRole("button", { name: /^Meera/ })
      .click();
    await expect(page.getByTestId("person").getByRole("heading", { name: "Meera" })).toBeVisible();
    await expect(page.getByRole("list", { name: "Everyone" })).toHaveCount(0);
    await page.getByRole("button", { name: "People", exact: true }).click();
    await expect(page.getByRole("list", { name: "Everyone" })).toBeVisible();
  });

  test("More opens Trips, Investments, People, Debts and Net worth in place, with ‹ More back (v9 §1.1, v12)", async ({
    page,
  }) => {
    await setUpAccount(page);
    await nav(page).getByRole("button", { name: "More", exact: true }).click();
    for (const [name, path] of [
      ["Trips", "/trips"],
      ["Investments", "/investments"],
      ["People", "/people"],
      ["Debts", "/debts"],
      ["Net worth", "/net-worth"],
    ]) {
      await page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(nav(page).getByRole("button", { name: "More", exact: true })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await page.getByRole("button", { name: "More", exact: true }).first().click();
      await expect(page).toHaveURL(/\/more$/);
    }
  });

  test("Settings keeps the bottom nav, with More active", async ({ page }) => {
    await setUpAccount(page);
    await page.goto("/settings");
    const more = nav(page).getByRole("link", { name: "More", exact: true });
    await expect(more).toHaveAttribute("aria-current", "page");
    await nav(page).getByRole("link", { name: "Home", exact: true }).click();
    await page.waitForURL("**/dashboard");
  });
});

test("on a wide screen a phone page becomes its Dashboard section", async ({ page }) => {
  test.skip(isPhone(page), "Wide screens only");
  await setUpAccount(page);
  await page.goto("/ledger");
  await expect(page).toHaveURL(/\/dashboard#ledger$/);
  // The streaming page can hold a hidden copy for a moment (div#S:0[hidden]): match the visible one.
  await expect(page.locator("#ledger-body").filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add an entry" })).toBeHidden();
});
