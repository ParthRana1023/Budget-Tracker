import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount, show } from "./helpers";

// v9 §3: Safe to spend shows this week against the usual week, and Log again chips for repeats.

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

test("week chart: summary, keyboard tooltip, and a Log again chip pre-fills Log expense", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const { data: cat } = await admin
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("name", "Groceries")
    .single();
  const today = new Date(),
    before = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 7);
  const { error } = await admin.from("transactions").insert([
    { user_id: userId, type: "expense", amount: 4000, date: ymd(before), note: "Coffee", category_id: cat!.id },
    { user_id: userId, type: "expense", amount: 4500, date: ymd(today), note: "Coffee", category_id: cat!.id },
  ]);
  expect(error).toBeNull();
  await page.reload();
  await show(page, "Home");

  // A week ago is last week, so only today's ₹45 counts this week.
  // Next can keep a hidden copy of the route while switching: use the one on screen.
  const chart = page.getByTestId("week-chart").filter({ visible: true });
  await expect(chart).toHaveAttribute("aria-label", /^Flexible spending this week: ₹45 so far, against a usual ₹/);
  await expect(chart).toContainText(/This week ₹45 · usual by \w+day ₹/);

  // Focus starts on today; Home jumps to Monday; Esc hides the tooltip.
  const days = chart.locator("[tabindex='0']");
  await days.focus();
  const tip = page.getByTestId("week-tip").filter({ visible: true });
  await expect(tip).toContainText("· today");
  await expect(tip).toContainText("₹45 spent");
  await expect(tip).toContainText("Above usual");
  const todayBar = chart.locator("[data-bar]").nth(((today.getDay() + 6) % 7) * 2 + 1);
  await expect(todayBar).toHaveAttribute("style", /var\(--spent\)/);
  await expect(tip).toContainText("Coffee");
  await expect(tip).toContainText(/Top this \w{3}/);
  // ↑ switches to the usual bar: its top spends come from the last 8 weeks (last week's ₹40 coffee).
  await days.press("ArrowUp");
  await expect(tip).toContainText(/Top on \w{3}s, last 8 weeks/);
  await expect(tip).toContainText(/Coffee\s*₹40/);
  await days.press("ArrowUp");
  await days.press("Home");
  await expect(tip).toContainText(/^Monday/);
  await days.press("Escape");
  await expect(tip).toHaveCount(0);

  // The repeat comes first; tapping it opens Log expense with the latest amount and note.
  await page.getByRole("button", { name: "Log Coffee, ₹45, dated today" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Amount")).toHaveValue("45");
  await expect(dialog.getByLabel("Note")).toHaveValue("Coffee");
});
