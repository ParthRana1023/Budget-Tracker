import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount } from "./helpers";

// v12 UI-5 (handoff What if): open it from Settings › Budget plan, try saving first at 25% and a
// purchase, see safe to spend move, then apply: save first lands in the plan fields and waits for
// "Apply from when?". The purchase stays a what-if; with no loans the extra payment is off.

test("what if: try save first and a purchase, apply save first to the plan", async ({ page }) => {
  test.setTimeout(90_000);
  await setUpAccount(page);
  await page.goto("/settings?s=plan");
  await page.getByRole("button", { name: "Try a what if" }).click();
  const wi = page.getByRole("dialog", { name: "What if..." });
  await expect(wi).toBeVisible();
  await expect(page).toHaveURL(/wi=1/);
  await expect(wi.getByRole("button", { name: "Apply" })).toBeDisabled();
  await expect(wi.getByText("Turn on a change to see what moves.")).toBeVisible();

  // No loans: the extra payment can't be turned on.
  await expect(wi.getByText("No loans added. Add one in Debts.")).toBeVisible();
  await expect(wi.getByRole("switch", { name: "Extra loan payment" })).toHaveAttribute("aria-disabled", "true");

  // Save first 20% → 25% of ₹1,00,000: ₹5,000 less safe to spend each cycle.
  await wi.getByRole("switch", { name: "Save first" }).click();
  await expect(wi.getByText("25% instead of 20% · ₹25,000 a month")).toBeVisible();
  // The slider moves it: 26%, then back to 25%.
  const slider = wi.getByRole("slider", { name: "Save first" });
  await slider.focus();
  await slider.press("ArrowRight");
  await expect(wi.getByText("26% instead of 20% · ₹26,000 a month")).toBeVisible();
  await slider.press("ArrowLeft");
  const safe = wi.getByRole("region", { name: /^Safe to spend · / });
  await expect(safe).toContainText("−₹5,000");

  // A purchase next cycle comes off too; it stays a what-if.
  await wi.getByRole("switch", { name: "One-off purchase" }).click();
  await wi.getByRole("textbox", { name: "What" }).fill("Laptop");
  await wi.getByLabel("Cost").fill("30000");
  await wi.getByRole("radio", { name: "Next cycle" }).click();
  await expect(safe).toContainText("−₹35,000");
  await expect(
    wi.getByText("Applies save first at 25%. The purchase stays a what-if. You pick when plan changes start."),
  ).toBeVisible();

  await wi.getByRole("button", { name: "Apply 1 change" }).click();
  await expect(wi).toBeHidden();
  await expect(page).not.toHaveURL(/wi=1/);
  const when = page.getByRole("region", { name: "Apply plan changes" });
  await expect(when).toContainText("Save first: 20% → 25%");
  await expect(page.locator("#f-pct")).toHaveValue("25");

  // A link with ?wi=1 opens it again.
  await page.goto("/settings?s=plan&wi=1");
  await expect(page.getByRole("dialog", { name: "What if..." })).toBeVisible();
});

test("what if: an extra loan payment moves the debt-free date and is added to the payoff plan", async ({ page }) => {
  test.setTimeout(90_000);
  const email = await setUpAccount(page);
  // A ₹1,20,000 no-cost loan over 12 months that started this month: ₹10,000 EMIs.
  const { admin, userId } = await asAdmin(email);
  const start = new Date().toISOString().slice(0, 8) + "01";
  const made = await admin.from("debts").insert({
    user_id: userId,
    name: "Bike",
    kind: "car",
    principal: 12000000,
    rate: 0,
    tenure_months: 12,
    start_date: start,
  });
  expect(made.error).toBeNull();

  await page.goto("/settings?s=plan&wi=1");
  const wi = page.getByRole("dialog", { name: "What if..." });
  await wi.getByRole("switch", { name: "Extra loan payment" }).click();
  await wi.getByRole("button", { name: "₹5,000" }).click();
  const debt = wi.getByRole("region", { name: "Debt-free" });
  await expect(debt).toContainText("months sooner");
  await expect(wi.getByText("Applies ₹5,000 more to loans.")).toBeVisible();

  await wi.getByRole("button", { name: "Apply 1 change" }).click();
  await expect(wi).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Payoff plan · ₹5,000 extra a month" })).toBeVisible();
  const saved = await admin.from("user_settings").select("payoff_extra").eq("user_id", userId).single();
  expect(Number(saved.data?.payoff_extra)).toBe(500000);
});
