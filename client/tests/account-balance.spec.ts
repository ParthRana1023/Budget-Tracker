import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount } from "./helpers";

// v5 Phase 2 (handoff §4, §4a): the account balance, checked against the bank. A gap is closed by
// fixing an entry's amount, never by a correction entry; Undo puts it back.

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

test("account balance: add it, check against the bank, fix an old entry, undo", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const { error } = await admin.from("transactions").insert({
    user_id: userId,
    type: "expense",
    amount: 200000,
    date: ymd(new Date()),
    note: "Coffee beans",
    payment_method: "upi",
  });
  expect(error).toBeNull();
  await page.reload();

  const card = page.getByRole("region", { name: "Account balance" });
  // No starting balance yet: the net of what's logged.
  await expect(card).toContainText("−₹2,000");
  await expect(card).toContainText(/Net since you started logging on \d{1,2} [A-Z][a-z]{2}:/);
  await card.getByRole("button", { name: "Add my starting balance" }).click();
  const dialog = page.getByRole("dialog", { name: "Add my starting balance" });
  await dialog.getByLabel("Balance", { exact: true }).fill("50000");
  await dialog.getByRole("button", { name: "Save balance" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Balance set to ₹50,000" })).toBeVisible();
  // Today's ₹2,000 spend is counted from the "as of" day.
  await expect(card).toContainText("₹48,000");

  // The bank shows ₹500 less: on to fixing entries.
  await card.getByRole("button", { name: "Check against my bank" }).click();
  const check = page.getByRole("dialog", { name: "Check against my bank" });
  await expect(check).toContainText("From your entries, you should have ₹48,000.");
  await check.getByLabel("Balance your bank shows").fill("47500");
  await expect(check.getByRole("status").filter({ hasText: "Difference" })).toContainText("−₹500");
  await page.keyboard.press("Escape");
  const discardPrompt = check.getByRole("alertdialog", { name: "Discard changes" });
  const keepEditing = discardPrompt.getByRole("button", { name: "Keep editing" });
  const discard = discardPrompt.getByRole("button", { name: "Discard", exact: true });
  const desktop = page.viewportSize()!;
  for (const viewport of [desktop, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await expect
      .poll(async () => {
        const [keep, drop] = await Promise.all([keepEditing.boundingBox(), discard.boundingBox()]);
        return !!keep && !!drop && Math.abs(keep.y - drop.y) < 1 && keep.x + keep.width <= drop.x;
      })
      .toBe(true);
  }
  await page.setViewportSize(desktop);
  await keepEditing.click();
  await expect(check.getByLabel("Balance your bank shows")).toHaveValue("47,500");
  await check.getByRole("button", { name: "Next: fix entries" }).click();

  const fix = page.getByRole("dialog", { name: "Fix old entries" });
  await expect(fix).toContainText("₹500 went out, not logged");
  await fix.getByRole("checkbox", { name: /^Coffee beans/ }).click();
  await expect(fix.getByLabel("Correct amount")).toHaveValue("2,000");
  await fix.getByRole("button", { name: "Use difference" }).click();
  await expect(fix.getByLabel("Correct amount")).toHaveValue("2,500");
  await expect(fix).toContainText("Takes ₹500 from your balance");
  await expect(fix.getByText("Matches your bank")).toBeVisible();
  await fix.getByRole("button", { name: "Save 1 change" }).click();

  const toast = page.getByRole("status").filter({ hasText: "Updated 1 entry · matches your bank" });
  await expect(toast).toBeVisible();
  await expect(card).toContainText("₹47,500");
  await expect(card).toContainText("Matches your bank (checked today)");

  // Undo: the old amount is back, and so is the gap.
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(card).toContainText("₹48,000");
  await expect(card).toContainText("Your bank showed ₹47,500 today, ₹500 less than your entries.");
  await expect(card.getByRole("button", { name: "Fix old entries" })).toBeVisible();

  // Spending logged after the check moves the balance, not the gap with the bank.
  const later = await admin.from("transactions").insert({
    user_id: userId,
    type: "expense",
    amount: 100000,
    date: ymd(new Date()),
    note: "Lunch",
    payment_method: "upi",
  });
  expect(later.error).toBeNull();
  await page.reload();
  await expect(card).toContainText("₹47,000");
  await expect(card).toContainText("Your bank showed ₹47,500 today, ₹500 less than your entries.");
});

test("Notices offers weekly bank and cash checks with independent snoozes", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 8);
  const { error } = await admin
    .from("user_settings")
    .update({
      balance_amount: 1000000,
      balance_as_of: ymd(weekAgo),
      cash_amount: 150000,
      cash_as_of: ymd(weekAgo),
      cash_from: ymd(weekAgo),
    })
    .eq("user_id", userId);
  expect(error).toBeNull();
  await page.reload();

  const notices = page.getByRole("region", { name: "Notices", exact: true });
  const bankNotice = notices
    .getByRole("status")
    .filter({ hasText: "A weekly check catches anything you missed logging." });
  const cashNotice = notices.getByRole("status").filter({ hasText: "Last counted your cash" });
  await expect(bankNotice).toContainText(
    "You haven’t checked this against your bank yet. A weekly check catches anything you missed logging.",
  );
  await expect(bankNotice.getByRole("button", { name: "Remind me tomorrow" })).toBeVisible();
  await cashNotice.getByRole("button", { name: "Remind me tomorrow" }).click();
  await expect(cashNotice).toHaveCount(0);
  await page.reload();
  await expect(bankNotice).toBeVisible();
  await expect(cashNotice).toHaveCount(0);

  await bankNotice.getByRole("button", { name: "Check now" }).click();
  const check = page.getByRole("dialog", { name: "Check against my bank" });
  await check.getByLabel("Balance your bank shows").fill("10000");
  await check.getByRole("button", { name: "Done" }).click();
  const card = page.getByRole("region", { name: "Account balance" });
  await expect(card).toContainText("Matches your bank (checked today)");
  await expect(bankNotice).toHaveCount(0);

  // An expired cash snooze gives the reminder back its Count now action.
  const expired = await admin
    .from("user_settings")
    .update({ cash_reminder_snoozed_until: ymd(new Date()) })
    .eq("user_id", userId);
  expect(expired.error).toBeNull();
  await page.reload();
  await cashNotice.getByRole("button", { name: "Count now" }).click();
  await expect(page.getByRole("dialog", { name: "Count my cash" })).toBeVisible();
});

test("a reimbursement removed and entered again still matches the saved bank check", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const date = ymd(new Date());
  const payment = { user_id: userId, type: "repayment", amount: 170300, date, payee: "Riya", payment_method: "upi" };
  const { error: startError } = await admin
    .from("user_settings")
    .update({ balance_amount: 4600552, balance_as_of: date })
    .eq("user_id", userId);
  expect(startError).toBeNull();
  const { error: paymentError } = await admin
    .from("transactions")
    .insert({ ...payment, reimbursement_id: crypto.randomUUID() });
  expect(paymentError).toBeNull();
  await page.reload();

  const card = page.getByRole("region", { name: "Account balance" });
  await card.getByRole("button", { name: "Check against my bank" }).click();
  const check = page.getByRole("dialog", { name: "Check against my bank" });
  await check.getByLabel("Balance your bank shows").fill("47708.52");
  await check.getByRole("button", { name: "Done" }).click();
  await expect(card).toContainText("Matches your bank (checked today)");

  await page.goto("/ledger");
  await page.getByRole("button", { name: /Riya paid you back.*1,703/ }).click();
  await page.getByRole("button", { name: "Remove reimbursement" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Removed reimbursement" })).toBeVisible();

  const { error: reenterError } = await admin
    .from("transactions")
    .insert({ ...payment, reimbursement_id: crypto.randomUUID() });
  expect(reenterError).toBeNull();
  await page.goto("/dashboard");
  await expect(card).toContainText("₹47,708.52");
  await expect(card).toContainText("Matches your bank (checked today)");

  // A legacy check can match the current day's entries without re-saving the original check.
  const { data: legacy, error: legacyError } = await admin
    .from("user_settings")
    .update({ bank_check_payments: null })
    .eq("user_id", userId)
    .select("bank_amount, bank_checked_at, bank_check_payments")
    .single();
  expect(legacyError).toBeNull();
  await page.reload();
  await expect(card).toContainText("Today’s entries match your saved bank figure");
  await expect(card.getByRole("button", { name: "Fix old entries" })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Include today’s entries" })).toHaveCount(0);
  const { data: unchanged } = await admin
    .from("user_settings")
    .select("bank_amount, bank_checked_at, bank_check_payments")
    .eq("user_id", userId)
    .single();
  expect(unchanged).toEqual(legacy);
});
