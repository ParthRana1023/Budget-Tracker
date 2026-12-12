import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount } from "./helpers";

// v10: Settings › Notifications › Timing sets how far above usual, and by how much, a category goes
// before its alert; both save on their own and stay after a reload.

test("category alerts: threshold and minimum save and stay", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);

  await page.goto("/settings?s=notif");
  const pct = page.getByLabel("Category alerts", { exact: true });
  await expect(pct).toHaveValue("40");
  const min = page.getByLabel("Category alerts: at least this much over");
  await expect(min).toHaveValue("500");

  await pct.selectOption("25");
  await min.fill("300");
  await min.blur();
  await expect
    .poll(async () => {
      const { data } = await admin
        .from("user_settings")
        .select("category_alert_pct, category_alert_min")
        .eq("user_id", userId)
        .single();
      return data;
    })
    .toEqual({ category_alert_pct: 25, category_alert_min: 30000 });

  await page.reload();
  await expect(page.getByLabel("Category alerts", { exact: true })).toHaveValue("25");
  await expect(page.getByLabel("Category alerts: at least this much over")).toHaveValue("300");
});
