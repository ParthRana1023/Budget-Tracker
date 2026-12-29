import { test, expect, type Page } from "@playwright/test";
import { asAdmin, openLogExpense, setUpAccount, show } from "./helpers";

// Handoff v4 §1: credit card tracker. Card spend already counts in safe to spend; marking a bill
// paid is a transfer that only lowers what's owed (lib/cards.mjs has the maths and its tests).

// The statement closes on a day that isn't today, so today's spend always goes on the next bill.
const STMT_DAY = new Date().getDate() === 1 ? 2 : 1;

async function addCard(page: Page, name: string, opening = "") {
  await page.getByRole("button", { name: "Add card" }).click();
  await page.getByLabel("Card name").fill(name);
  await page.getByLabel(/^Statement closes/).selectOption(String(STMT_DAY));
  if (opening) await page.getByLabel(/^Opening balance/).fill(opening);
  await page.getByRole("button", { name: "Save", exact: true }).click();
}

test("credit card settings save and clear a monthly reminder day", async ({ page }) => {
  await setUpAccount(page);
  await page.goto("/settings?s=card");
  await addCard(page, "Monthly reminder card");
  const card = page.getByRole("button", { name: /^Monthly reminder card/ });
  const reminder = page.getByLabel("Monthly reminder day");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await card.click();
  await reminder.selectOption("31");
  await save.click();
  await expect(reminder).toHaveCount(0);
  await page.reload();
  await card.click();
  await expect(reminder).toHaveValue("31");
  await reminder.selectOption("");
  await save.click();
  await expect(reminder).toHaveCount(0);
  await page.reload();
  await card.click();
  await expect(reminder).toHaveValue("");
});

test("credit cards: set up, log card spend, mark the bill paid, a second card, Reports", async ({ page }) => {
  test.setTimeout(120_000); // one journey: sign-up, settings, two entries, a payment, Reports
  await setUpAccount(page);
  await expect(page.getByText("Track your card bill")).toBeVisible();
  const safe = await page.getByTestId("safe-to-spend").textContent();

  // Settings › Credit cards: add one, and a duplicate name is refused.
  await page.goto("/settings?s=card");
  await expect(page.getByText("No cards yet")).toBeVisible();
  await addCard(page, "HDFC Regalia", "1000");
  await expect(
    page.getByRole("button", {
      name: new RegExp(
        `HDFC Regalia.*Statement on the ${STMT_DAY === 1 ? "1st" : "2nd"} · due on the 18th · reminders on`,
      ),
    }),
  ).toBeVisible();
  await addCard(page, "hdfc regalia");
  await expect(page.getByText("You already have a card with this name.")).toHaveRole("alert");

  // One card: "Which card" shows it, already picked; the spend lands on the card.
  await page.goto("/dashboard");
  await openLogExpense(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill("500");
  await dialog.getByRole("button", { name: /^Groceries/ }).click();
  await dialog.getByLabel("Note").fill("DMart");
  await dialog.getByRole("radio", { name: "Credit card" }).click();
  const which = dialog.getByRole("radiogroup", { name: "Which card" });
  await expect(which.getByRole("radio", { name: /^HDFC Regalia, ₹1,000 spent so far/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(dialog.getByText("Your only card, so it’s picked for you.")).toBeVisible();
  await dialog.getByRole("button", { name: /^Log ₹/ }).click();
  await expect(dialog).toHaveCount(0);

  const tile = page.locator("section", { has: page.locator("#card-h") });
  await expect(tile.locator("#card-h")).toHaveText("Card bill · HDFC Regalia");
  await expect(tile).toContainText("₹1,500");
  // The breakdown opens over the tile and closes on Escape (v8 §1.4).
  await tile.getByRole("button", { name: "How it adds up" }).click();
  await expect(tile).toContainText("Card spend (1 entry)");
  await page.keyboard.press("Escape");
  await expect(tile.getByRole("button", { name: "How it adds up" })).toHaveAttribute("aria-expanded", "false");
  // The opening balance is on the last statement; today's spend goes on the next one.
  await expect(tile).toContainText("This bill ₹1,000 · due");
  await expect(tile).toContainText("Since the statement ₹500 · due next time");

  // Mark part of it paid: safe to spend stays as it was; the tile drops by the payment.
  await tile.getByRole("button", { name: "Mark bill paid" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: "Card bill paid" })).toBeVisible();
  await expect(sheet.getByRole("radio", { name: /^This bill/ })).toHaveAttribute("aria-checked", "true");
  await expect(
    sheet.getByRole("status").filter({ hasText: "Clears this bill. ₹500 since the statement" }),
  ).toBeVisible();
  await sheet.getByRole("radio", { name: /^Full balance/ }).click();
  await expect(sheet.getByRole("status").filter({ hasText: "Clears HDFC Regalia." })).toBeVisible();
  await sheet.getByLabel("Amount").fill("600");
  await expect(sheet.getByRole("radio", { name: "Other" })).toHaveAttribute("aria-checked", "true");
  await expect(sheet.getByRole("status").filter({ hasText: "₹400 of this bill is still to clear." })).toBeVisible();
  await sheet.getByLabel(/^Note/).fill("Paid from savings account");
  await sheet.getByRole("button", { name: /^Mark ₹600/ }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText(/HDFC Regalia bill paid · ₹600/)).toBeVisible();
  await expect(tile).toContainText("₹900");
  await expect(page.getByTestId("safe-to-spend")).toHaveText(safe ?? "");

  // Ledger: a transfer row (v6 §3 dropped its filter chip).
  await show(page, "Ledger");
  const row = page.getByRole("button", { name: /^Edit Card bill paid/ });
  await expect(row).toContainText("HDFC Regalia · Transfer · Paid from savings account");
  await expect(row).toContainText("⇄");
  const chips = page.getByRole("group", { name: "Filter Ledger entries" });
  await expect(chips.getByRole("button", { name: /^Card payments/ })).toHaveCount(0);

  // A second card: Log expense asks which card.
  await page.goto("/settings?s=card");
  await addCard(page, "Axis Ace");
  await expect(page.getByRole("button", { name: /^Axis Ace/ })).toBeVisible();
  await page.goto("/dashboard");
  await openLogExpense(page);
  await page.getByRole("dialog").getByRole("radio", { name: "Credit card" }).click();
  await expect(page.getByRole("radiogroup", { name: "Which card" }).getByRole("radio")).toHaveCount(2);
  // The chip shows spend since the last bill payment.
  await expect(page.getByRole("radio", { name: /^HDFC Regalia, ₹0 since paid/ })).toBeVisible();
  await page.goto("/reports");

  // Reports › Spending habits: the Credit cards panel.
  await page.getByRole("tab", { name: /Spending habits/ }).click();
  const panel = page.locator("section[aria-labelledby='cc-h']");
  await expect(panel.getByRole("heading", { name: "Credit cards" })).toBeVisible();
  await expect(panel).toContainText("2 cards");
  await expect(panel).toContainText("Card payments aren’t counted as spending.");
});

test("older card debt is set aside before payment, and paying it only moves the bank and card balances", async ({
  page,
}) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const now = new Date();
  const ymd = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = ymd(now);
  const previous = ymd(new Date(now.getFullYear(), now.getMonth() - 1, 10));
  const { data: card, error: cardError } = await admin
    .from("credit_cards")
    .insert({ user_id: userId, name: "Carry-over Visa", statement_day: STMT_DAY, due_day: 18, opening_balance: 100000 })
    .select("id")
    .single();
  expect(cardError).toBeNull();
  const [settings, entries] = await Promise.all([
    admin.from("user_settings").update({ balance_amount: 1000000, balance_as_of: today }).eq("user_id", userId),
    admin.from("transactions").insert([
      { user_id: userId, type: "income", date: today, amount: 5000000 },
      {
        user_id: userId,
        type: "expense",
        date: previous,
        amount: 900000,
        payment_method: "credit_card",
        card_id: card!.id,
      },
      {
        user_id: userId,
        type: "expense",
        date: today,
        amount: 50000,
        payment_method: "credit_card",
        card_id: card!.id,
      },
    ]),
  ]);
  expect(settings.error).toBeNull();
  expect(entries.error).toBeNull();
  await page.reload();

  const tile = page.getByRole("region", { name: "Card bill · Carry-over Visa" });
  const bank = page.getByRole("region", { name: "Account balance" });
  const safe = page.getByTestId("safe-to-spend");
  const carryover = page.getByText("₹10,000 in card debt carried over", { exact: true });
  await expect(carryover).toBeVisible();
  const debtLegend = page.getByText("Debt ₹10,500", { exact: true });
  await expect(debtLegend).toBeVisible();
  await expect(debtLegend.locator("[aria-hidden]")).toHaveAttribute("style", /var\(--debt\)/);
  await expect(page.getByText(/^Spent ₹/).locator("[aria-hidden]")).toHaveAttribute("style", /var\(--spent\)/);
  await expect(page.getByText(/^Bills ₹/)).toBeVisible();
  await expect(tile).toContainText("₹10,500");
  await expect(bank).toContainText("₹60,000");
  const before = await safe.textContent();
  await tile.getByRole("button", { name: "Mark bill paid" }).click();
  const payment = page.getByRole("dialog", { name: "Card bill paid" });
  await payment.getByLabel("Amount").fill("1000");
  await expect(payment.getByText("Account balance after payment ₹59,000")).toBeVisible();
  await payment.getByRole("button", { name: "Mark ₹1,000 paid" }).click();
  await expect(payment).toHaveCount(0);
  await expect(bank).toContainText("₹59,000");
  await expect(tile).toContainText("₹9,500");
  await expect(carryover).toBeVisible();
  await expect(page.getByText("Debt ₹9,500", { exact: true })).toBeVisible();
  await expect(safe).toHaveText(before ?? "");
  await show(page, "Reports");
  await page.getByRole("tab", { name: "Plan ahead" }).click();
  const debtRow = page.getByRole("button", { name: /^Debt Unpaid credit cards/ });
  await expect(debtRow).toContainText("₹9,500");
  const track = (name: RegExp) => page.getByRole("button", { name }).locator("[data-grow]").locator("..");
  const desktop = page.viewportSize()!;
  for (const viewport of [desktop, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await expect
      .poll(async () => {
        const boxes = await Promise.all(
          [
            /^Take-home pay/,
            /^Investments Nothing due/,
            /^Debt Unpaid credit cards/,
            /^Left for flexible spending/,
          ].map((name) => track(name).boundingBox()),
        );
        const [first] = boxes;
        return (
          !!first &&
          boxes.every((box) => !!box && Math.abs(box.x - first.x) < 1 && Math.abs(box.width - first.width) < 1)
        );
      })
      .toBe(true);
  }
  await page.setViewportSize(desktop);
  await debtRow.click();
  await expect(page.getByRole("dialog", { name: /^Debt ·/ })).toContainText("Carry-over Visa");
});

test("Reports labels card history by statement month when payment is due the next month", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const now = new Date();
  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 10);
  const month = new Intl.DateTimeFormat("en-US", { month: "short" });
  const { data: card, error: cardError } = await admin
    .from("credit_cards")
    .insert({
      user_id: userId,
      name: "Statement month Visa",
      statement_day: 20,
      due_day: 1,
    })
    .select("id")
    .single();
  expect(cardError).toBeNull();
  const { error } = await admin.from("transactions").insert({
    user_id: userId,
    type: "expense",
    payment_method: "credit_card",
    card_id: card!.id,
    amount: 50000,
    date: `${lastMonth.getFullYear()}-${String(lastMonth.getMonth() + 1).padStart(2, "0")}-10`,
  });
  expect(error).toBeNull();
  await page.goto("/reports");
  await page.getByRole("tab", { name: /Spending habits/ }).click();
  const history = page.getByRole("list", { name: "Last 6 bills for Statement month Visa" });
  const bill = history.getByRole("listitem");
  await expect(bill).toHaveText(month.format(lastMonth));
  await expect(bill).toHaveAttribute("title", `Statement 20 ${month.format(lastMonth)} · due 1 ${month.format(now)}`);
});

test("credit cards: with no card, Log expense adds one on top and keeps what was typed", async ({ page }) => {
  await setUpAccount(page);
  await openLogExpense(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount").fill("750");
  await dialog.getByRole("button", { name: /^Groceries/ }).click();
  await dialog.getByLabel("Note").fill("Big Basket");
  await dialog.getByRole("radio", { name: "Credit card" }).click();
  await expect(dialog.getByText("Add the card you paid with", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: /^Log ₹/ }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: "Add the card you paid with first." })).toBeVisible();

  await dialog.getByRole("button", { name: "Add a new card" }).click();
  const add = page.getByRole("dialog", { name: "Add a card" });
  await expect(add.getByText("Credit card · for this expense")).toBeVisible();
  await add.getByRole("button", { name: "Add card" }).click();
  await expect(add.getByText("Give the card a name, like HDFC Millennia.")).toBeVisible();
  // Escape closes only the card dialog.
  await page.keyboard.press("Escape");
  await expect(add).toHaveCount(0);
  await expect(page.getByLabel("Amount")).toHaveValue(/750/);

  await page.getByRole("button", { name: "Add a new card" }).click();
  await add.getByLabel("Card name").fill("Amex Gold");
  await add.getByLabel("Statement closes").selectOption("10");
  await add.getByLabel("Bill due").selectOption("28");
  await add.getByRole("button", { name: "Add card" }).click();
  await expect(add).toHaveCount(0);
  const form = page.getByRole("dialog");
  await expect(form.getByRole("radio", { name: /^Amex Gold/ })).toHaveAttribute("aria-checked", "true");
  await expect(form.getByLabel("Note")).toHaveValue("Big Basket");
  await form.getByRole("button", { name: /^Log ₹/ }).click();
  await expect(form).toHaveCount(0);
});

test("credit cards: CSV import asks which card each credit-card row goes on, and can add cards", async ({ page }) => {
  test.setTimeout(90_000);
  await setUpAccount(page);
  await page.goto("/settings?s=data");
  await page.getByRole("button", { name: "Import CSV" }).click();
  const dialog = page.getByRole("dialog", { name: "Import entries" });
  await dialog.getByRole("button", { name: "Try it with a sample file" }).click();
  await expect(dialog).toContainText("7 entries ready");
  await expect(dialog).toContainText("5 on credit cards");
  await expect(dialog).toContainText("1 row skipped (row 9)");
  await dialog.getByRole("button", { name: "Next: cards" }).click();

  // No cards yet: every group must get one.
  const groups = dialog.getByRole("group");
  await expect(groups).toHaveCount(3);
  await dialog.getByRole("button", { name: "Import 7" }).click();
  await expect(dialog).toContainText("Every credit card entry needs a card.");

  for (const [name, i] of [
    ["HDFC Regalia", 0],
    ["Axis Ace", 1],
    ["Amex", 2],
  ] as const) {
    const g = groups.nth(i);
    await g.getByRole("radio", { name: "New card" }).click();
    if (i === 2) await g.getByLabel("Card name").fill(name);
    else await expect(g.getByLabel("Card name")).toHaveValue(name);
    await g.getByLabel("Statement closes").selectOption("10");
    await g.getByLabel("Bill due").selectOption("28");
  }
  await dialog.getByRole("button", { name: "Add 3 cards and import" }).click();
  await expect(dialog).toContainText("Imported 7 entries");
  await expect(dialog).toContainText("Added 3 new cards to Credit cards.");
  await dialog.getByRole("button", { name: "Done" }).click();

  await page.goto("/settings?s=card");
  await expect(page.getByRole("button", { name: /^Axis Ace/ })).toBeVisible();
});
