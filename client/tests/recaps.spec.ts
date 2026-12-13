import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount } from "./helpers";

// v10 (handoff §5): /recap lists running and finished periods; each opens a 10-card story.

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

test("recaps: the list opens last cycle's story, which steps through and closes", async ({ page }) => {
  const email = await setUpAccount(page); // pay day 1: cycles are calendar months
  const { admin, userId } = await asAdmin(email);
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const on = (day: number) => ymd(new Date(last.getFullYear(), last.getMonth(), day));
  const { data: cat } = await admin
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("name", "Groceries")
    .single();
  const { error } = await admin.from("transactions").insert([
    { user_id: userId, type: "income", amount: 10000000, date: on(1), note: "Salary" },
    { user_id: userId, type: "savings_transfer", amount: 2000000, date: on(1), note: "Save first" },
    { user_id: userId, type: "expense", amount: 50000, date: on(10), payee: "Swiggy", category_id: cat!.id },
  ]);
  expect(error).toBeNull();

  // Entry point: the account menu, above Settings.
  await page.goto("/dashboard");
  await page.getByRole("button", { name: /^Account menu/ }).click();
  await page.getByRole("menu", { name: "Account" }).getByRole("menuitem", { name: "Recaps" }).click();
  await expect(page).toHaveURL(/\/recap$/);

  const title = `${MONTHS[last.getMonth()]} cycle`;
  const row = page.getByRole("region", { name: "Pay cycles" }).getByRole("link", { name: new RegExp(title) });
  await expect(row).toContainText("Saved ₹20,000");
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/recap/cycle-${on(1)}$`));

  const story = page.getByTestId("recap");
  const card = story.getByTestId("recap-card");
  await expect(story).toContainText(title);
  await expect(card).toContainText("Saved");
  await expect(card).toContainText("₹20,000");
  await expect(card).toContainText("20% of what came in.");
  await expect(story).toContainText("1 of 10");

  await page.keyboard.press("ArrowRight");
  await expect(card).toContainText("Against last period");
  await story.getByRole("button", { name: "Next card" }).click();
  await expect(card).toContainText("Spent");
  await expect(card).toContainText("across 1 expense.");
  await page.keyboard.press("ArrowLeft");
  await expect(story).toContainText("2 of 10");
  for (let n = 0; n < 6; n++) await page.keyboard.press("ArrowRight");
  await expect(card).toContainText("Top payee");
  await expect(card).toContainText("Swiggy");
  await expect(card).toContainText("1 payment · ₹500.");

  // Share opens the image sheet (v11): amounts off by default; without file sharing the image is saved.
  await page.evaluate(() => Object.defineProperty(navigator, "canShare", { value: undefined, configurable: true }));
  await story.getByRole("button", { name: "Share this recap" }).click();
  const sheet = page.getByRole("dialog", { name: "Share this recap" });
  const preview = sheet.getByRole("img", { name: /Preview of the image/ });
  await expect(preview).toContainText("20%");
  await expect(preview).toContainText("of what came in went to savings");
  await expect(preview).not.toContainText("₹");
  await sheet.getByRole("switch", { name: "Show amounts" }).click();
  await expect(preview).toContainText("₹20,000");
  await sheet.getByRole("radio", { name: "Square · 1:1" }).click();
  await expect(sheet.getByRole("radio", { name: "Square · 1:1" })).toHaveAttribute("aria-checked", "true");
  const download = page.waitForEvent("download");
  await sheet.getByRole("button", { name: "Share image" }).click();
  expect((await download).suggestedFilename()).toBe(`savefirst-cycle-${on(1)}-recap.png`);
  await expect(
    page.getByRole("status").filter({ hasText: "Sharing isn’t available here, so the image was saved" }),
  ).toBeVisible();
  // Escape closes the sheet, not the story.
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(story).toContainText("8 of 10");

  for (let n = 0; n < 2; n++) await page.keyboard.press("ArrowRight");
  await expect(story).toContainText("10 of 10");
  await story.getByRole("button", { name: "Back to recaps" }).click();
  await expect(page).toHaveURL(/\/recap$/);

  // Escape closes too.
  await row.click();
  await expect(story).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/recap$/);
});

test("recaps: a cycle still running shows So far", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const { error } = await admin
    .from("transactions")
    .insert({ user_id: userId, type: "expense", amount: 30000, date: ymd(new Date()), payee: "Cafe" });
  expect(error).toBeNull();

  await page.goto("/recap");
  const running = page.getByRole("region", { name: "Still running" });
  const row = running.getByRole("link", { name: new RegExp(`${MONTHS[new Date().getMonth()]} cycle`) });
  await expect(row).toContainText("So far");
  await row.click();
  const story = page.getByTestId("recap");
  await expect(story).toContainText(/So far · \d+ days? left/);
  await expect(story.getByTestId("recap-card")).toContainText("Saved so far");
});

test("recaps: a key that isn't a cycle's first day or a year is not found", async ({ page }) => {
  await setUpAccount(page);
  const res = await page.goto("/recap/cycle-2026-11-05");
  expect(res?.status()).toBe(404);
});
