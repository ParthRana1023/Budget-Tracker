import { test, expect } from "@playwright/test";
import { asAdmin, openLogExpense, setUpAccount, show } from "./helpers";

test("Ledger adds the checked expenses and applies the payment only to them", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const date = await page.locator("body").evaluate(() => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  });
  const { data: expenses, error } = await admin
    .from("transactions")
    .insert(
      [
        { note: "Breakfast", amount: 18000, shares: { Riya: 9000 } },
        { note: "Lunch", amount: 20040, shares: { Riya: 10020 } },
        { note: "Dinner", amount: 30010, shares: { Riya: 15005 } },
      ].map((entry) => ({ ...entry, user_id: userId, type: "expense", date })),
    )
    .select("id, note");
  expect(error).toBeNull();
  await page.goto("/ledger");
  await page.getByRole("button", { name: /^Record reimbursement/ }).click();
  const dialog = page.getByRole("dialog", { name: "Record reimbursement" });
  const list = dialog.getByRole("region", { name: "Riya owes you" });
  const amount = dialog.getByLabel("Amount received");
  await list.getByRole("checkbox", { name: /Lunch/ }).click();
  await expect(amount).toHaveValue("100.2");
  await list.getByRole("checkbox", { name: /Dinner/ }).click();
  await expect(amount).toHaveValue("250.25");
  await list.getByRole("checkbox", { name: /Dinner/ }).click();
  await expect(amount).toHaveValue("100.2");
  await dialog.getByRole("button", { name: "Record ₹100.20" }).click();
  await expect(dialog).toHaveCount(0);
  const { data: payments } = await admin
    .from("transactions")
    .select("repays, amount")
    .eq("user_id", userId)
    .eq("type", "repayment");
  expect(payments).toEqual([{ repays: expenses?.find((entry) => entry.note === "Lunch")?.id, amount: 10020 }]);
});

test("an everyday bill someone else paid counts only my share and payback has its own row", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  await openLogExpense(page);
  const form = page.getByRole("dialog", { name: "Log expense" });
  await form.getByLabel("Amount").fill("1200");
  await form.getByRole("button", { name: /^Groceries/ }).click();
  await form.getByLabel("Note").fill("Shared dinner");
  await form.getByRole("radio", { name: "Someone else paid" }).click();
  const payer = form.getByRole("group", { name: "Who paid for it?" });
  await payer.getByLabel("Add a person").fill("Riya");
  await payer.getByRole("button", { name: "Add", exact: true }).click();
  await form.getByLabel("Add a person").last().fill("Arjun");
  await form.getByRole("button", { name: "Add", exact: true }).last().click();
  await expect(form).toContainText("You owe Riya ₹400");
  await form.getByRole("radio", { name: "By ratio" }).click();
  await form.getByRole("textbox", { name: "You", exact: true }).fill("2");
  await expect(form).toContainText("You owe Riya ₹600");
  await form.getByRole("radio", { name: "Custom amounts" }).click();
  await form.getByRole("textbox", { name: "You", exact: true }).fill("500");
  await expect(form).toContainText("You owe Riya ₹500");
  await form.getByRole("radio", { name: "Equally" }).click();
  await form.getByRole("button", { name: "Log ₹1,200" }).click();
  await expect(form).toHaveCount(0);
  const { data } = await admin
    .from("transactions")
    .select("amount, my_share, paid_by, payer_split, payment_method")
    .eq("user_id", userId)
    .eq("note", "Shared dinner")
    .single();
  expect(data).toMatchObject({
    amount: 120000,
    my_share: 40000,
    paid_by: "Riya",
    payment_method: null,
    payer_split: { mode: "equal", shares: { Riya: 40000, Arjun: 40000 } },
  });
  await show(page, "Ledger");
  await expect(page.getByRole("button", { name: /^Edit Shared dinner, − ₹400/ })).toBeVisible();
  await page.getByRole("button", { name: "Pay back ₹400 you owe" }).click();
  const payback = page.getByRole("dialog", { name: "Record reimbursement" });
  await expect(payback.getByRole("region", { name: "You owe Riya" })).toContainText("Shared dinner");
  await payback.getByRole("button", { name: "Record ₹400 paid" }).click();
  const payment = page.getByRole("button", { name: /You paid Riya back.*400/ });
  await payment.click();
  await page
    .getByRole("dialog", { name: "Reimbursement details" })
    .getByRole("button", { name: "Remove reimbursement" })
    .click();
  await expect(payment).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pay back ₹400 you owe" })).toBeVisible();
  await page
    .getByRole("status")
    .filter({ hasText: "Removed reimbursement" })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(payment).toBeVisible();
});

// v7 handoff update (Dashboard: money others owe you): an everyday expense split with people, its
// repayments both under it and as a Ledger payment, Record reimbursement spilling past one
// person's share, Undo, and Edit keeping a share at least what was paid back.

test("everyday expense others owe part of: record, spill over, undo, edit, extra owed back", async ({ page }) => {
  test.setTimeout(60_000);
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const repayments = async () =>
    (await admin.from("transactions").select("id").eq("user_id", userId).eq("type", "repayment")).data?.length;
  await openLogExpense(page);
  const ex = page.getByRole("dialog", { name: "Log expense" });
  await ex.getByLabel("Amount").fill("2400");
  await ex.getByRole("button", { name: /^Groceries/ }).click();
  await ex.getByLabel("Note").fill("Dinner");
  await ex.getByRole("switch", { name: "Others owe me part of this" }).click();
  for (const name of ["Riya", "Arjun"]) {
    await ex.getByLabel("Add a person").fill(name);
    await ex.getByRole("button", { name: "Add", exact: true }).click();
  }
  await expect(ex).toContainText("Your share ₹800 · Riya ₹800 · Arjun ₹800");
  await ex.getByRole("button", { name: "Log ₹2,400" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Logged ₹2,400 to Groceries · ₹1,600 to get back" }),
  ).toBeVisible();

  await show(page, "Ledger");
  await expect(page.getByRole("button", { name: /^Edit Dinner, − ₹2,400/ })).toContainText("Yours ₹800");
  const sub = page.getByTestId("owed-sub");
  await expect(sub).toHaveCount(2);
  await expect(sub.filter({ hasText: "Riya" })).toContainText("Owes ₹800");
  const owedBy = page.locator("summary").filter({ hasText: "Owed by" });
  await owedBy.click();
  await expect(owedBy).toContainText("₹1,600 to get back");
  await expect(sub.first()).toBeHidden();
  await owedBy.press("Enter");
  await expect(sub.first()).toBeVisible();

  // ₹1,000 from Riya: her ₹800, the other ₹200 for Arjun.
  await page.getByRole("button", { name: "Record reimbursement ₹1,600 owed" }).click();
  const rd = page.getByRole("dialog", { name: "Record reimbursement" });
  await expect(rd.getByRole("radiogroup", { name: "Direction" })).toHaveCount(0);
  await expect(rd.getByLabel("Amount received")).toHaveValue("800");
  await rd.getByLabel("Amount received").fill("1000");
  await expect(rd.getByRole("radio", { name: /^Arjun/ })).toContainText("−₹200");
  // The extra ₹200 covers others by default, spread automatically; the amounts can be changed.
  await expect(rd.getByRole("radio", { name: "Covers others" })).toHaveAttribute("aria-checked", "true");
  await expect(rd.getByLabel("Arjun", { exact: true })).toHaveValue("200");
  await rd.getByRole("button", { name: "Record ₹1,000" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Got ₹1,000 from Riya · covers their own ₹800, Arjun ₹200" }),
  ).toBeVisible();
  await expect(sub.filter({ hasText: "Riya" })).toContainText("₹800 back");
  await expect(sub.filter({ hasText: "Arjun" })).toContainText("₹200 of ₹800 back");
  const payment = page.getByRole("button", { name: /Riya paid you back.*1,000/ });
  await expect(payment).toHaveCount(1);
  await payment.click();
  await expect(page.getByRole("dialog", { name: "Reimbursement details" })).toContainText("Arjun");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Record reimbursement ₹600 owed" })).toBeVisible();

  // Arjun rounds down: ₹550 of ₹600, the other ₹50 forgiven; the toast's Undo puts both back.
  await page.getByRole("button", { name: "Record Arjun’s payment" }).click();
  const dlg = page.getByRole("dialog", { name: "From Arjun" });
  await dlg.getByLabel("Amount received").fill("550");
  await expect(dlg.getByRole("switch", { name: "Forgive the other ₹50" })).toHaveAttribute("aria-checked", "false");
  await dlg.getByRole("switch", { name: "Forgive the other ₹50" }).click();
  await dlg.getByRole("button", { name: "Record ₹550" }).click();
  const forgiven = page.getByRole("status").filter({ hasText: "Arjun is settled · ₹50 forgiven" });
  await expect(forgiven).toBeVisible();
  await expect(sub.filter({ hasText: "Arjun" })).toContainText("Share ₹750");
  await expect(sub.filter({ hasText: "Arjun" })).toContainText("₹750 back");
  await forgiven.getByRole("button", { name: "Undo" }).click();
  await expect(sub.filter({ hasText: "Arjun" })).toContainText("₹200 of ₹800 back");

  // Arjun's rest from his row, then Undo it.
  await page.getByRole("button", { name: "Record Arjun’s payment" }).click();
  const one = page.getByRole("dialog", { name: "From Arjun" });
  await expect(one.getByLabel("Amount received")).toHaveValue("600");
  // From lists everyone with a share on this expense.
  await expect(one.getByRole("radiogroup", { name: "From" }).getByRole("radio")).toHaveCount(2);
  await expect(one.getByRole("radio", { name: /^Arjun/ })).toHaveAttribute("aria-checked", "true");
  await one.getByRole("button", { name: "Record ₹600" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Arjun is settled" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record reimbursement all back" })).toBeVisible();
  await page.getByRole("button", { name: "Undo Arjun’s last payment" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Removed Arjun’s ₹600 payment" })).toBeVisible();
  await expect(sub.filter({ hasText: "Arjun" })).toContainText("₹200 of ₹800 back");

  // Edit: saved shares come back as custom amounts; Riya's can't drop below the ₹800 she paid.
  await page.getByRole("button", { name: /^Edit Dinner, − ₹2,400/ }).click();
  const ed = page.getByRole("dialog", { name: "Edit entry" });
  await expect(ed.getByRole("switch", { name: "Others owe me part of this" })).toHaveAttribute("aria-checked", "true");
  await expect(ed.getByRole("radio", { name: "Custom amounts" })).toHaveAttribute("aria-checked", "true");
  await ed.getByRole("textbox", { name: "Riya", exact: true }).fill("500");
  await expect(ed).toContainText("Riya already paid back ₹800, so their share can’t be less.");
  await ed.getByRole("textbox", { name: "Riya", exact: true }).fill("1000");
  // Arjun's share adjusts automatically to what's left.
  await ed.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Entry updated" })).toBeVisible();
  await expect(sub.filter({ hasText: "Riya" })).toContainText("₹800 of ₹1,000 back");

  // Deleting the expense takes its repayments with it; Undo brings both back.
  await page.getByRole("button", { name: /^Edit Dinner, − ₹2,400/ }).click();
  await page.getByRole("dialog", { name: "Edit entry" }).getByRole("button", { name: "Delete this entry" }).click();
  const toast = page.getByRole("status").filter({ hasText: "Deleted Dinner" });
  await expect(toast).toBeVisible();
  await expect(sub).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Record reimbursement/ })).toHaveCount(0);
  await expect.poll(repayments).toBe(0);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(sub.filter({ hasText: "Riya" })).toContainText("₹800 of ₹1,000 back");
  await expect(sub.filter({ hasText: "Arjun" })).toContainText("₹200 of ₹700 back");
  await expect.poll(repayments).toBe(2);

  // Arjun sends ₹600 for the ₹500 he owes: you owe him the ₹100 back, then pay it.
  await page.getByRole("button", { name: "Record Arjun’s payment" }).click();
  const over = page.getByRole("dialog", { name: "From Arjun" });
  await over.getByLabel("Amount received").fill("600");
  await over.getByRole("radio", { name: "I owe it back" }).click();
  await expect(over).toContainText("You’ll owe Arjun ₹100.");
  await over.getByRole("button", { name: "Record ₹600" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Arjun is settled · you owe them ₹100 back" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Arjun paid you back.*600/ })).toContainText("you owe it back");
  await expect(sub.filter({ hasText: "Riya" })).toContainText("₹800 of ₹1,000 back");
  await page.getByRole("button", { name: "Pay back ₹100 you owe" }).click();
  const pay = page.getByRole("dialog", { name: "Record reimbursement" });
  await expect(pay.getByLabel("Amount you paid")).toHaveValue("100");
  await expect(pay.getByRole("button", { name: "Record ₹100 paid" })).toBeVisible();
  await pay.getByLabel("Amount you paid").press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Paid Arjun ₹100 · all square" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Pay back/ })).toHaveCount(0);
});

test("paid past what they owe and kept; deleting the expense asks what the extra becomes", async ({ page }) => {
  test.setTimeout(60_000);
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const extras = async () =>
    (
      await admin
        .from("transactions")
        .select("extra, repays")
        .eq("user_id", userId)
        .eq("type", "repayment")
        .not("extra", "is", null)
    ).data ?? [];
  await openLogExpense(page);
  const ex = page.getByRole("dialog", { name: "Log expense" });
  await ex.getByLabel("Amount").fill("1000");
  await ex.getByRole("button", { name: /^Groceries/ }).click();
  await ex.getByLabel("Note").fill("Dinner");
  await ex.getByRole("switch", { name: "Others owe me part of this" }).click();
  await ex.getByLabel("Add a person").fill("Riya");
  await ex.getByRole("button", { name: "Add", exact: true }).click();
  await ex.getByRole("button", { name: "Log ₹1,000" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Logged ₹1,000 to Groceries · ₹500 to get back" }),
  ).toBeVisible();
  await show(page, "Ledger");

  // Riya sends ₹600 for her ₹500: nobody else owes you, so the extra is owed back or kept.
  await page.getByRole("button", { name: "Record Riya’s payment" }).click();
  const rd = page.getByRole("dialog", { name: "From Riya" });
  await rd.getByLabel("Amount received").fill("600");
  await expect(rd.getByRole("radio", { name: "Covers others" })).toHaveCount(0);
  await expect(rd.getByRole("radio", { name: "I owe it back" })).toHaveAttribute("aria-checked", "true");
  await rd.getByRole("radio", { name: "Keep it" }).click();
  await expect(rd).toContainText("₹100 is yours");
  await rd.getByRole("button", { name: "Record ₹600" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Riya is settled · ₹100 extra kept" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Riya paid you back.*600/ })).toContainText("kept");
  await expect(page.getByRole("button", { name: /^Pay back/ })).toHaveCount(0);
  await expect.poll(async () => (await extras())[0]?.extra).toBe("keep");

  // Deleting Dinner asks what the ₹100 becomes: now you owe it to Riya, on its own.
  await page.getByRole("button", { name: /^Edit Dinner, − ₹1,000/ }).click();
  await page.getByRole("dialog", { name: "Edit entry" }).getByRole("button", { name: "Delete this entry" }).click();
  const ask = page.getByRole("dialog", { name: "The extra money" });
  await expect(ask).toContainText("Riya paid you ₹100 extra");
  await expect(ask.getByRole("radio", { name: "Keep it as mine" })).toHaveAttribute("aria-checked", "true");
  await ask.getByRole("radio", { name: "I still owe Riya" }).click();
  await ask.getByRole("button", { name: "Delete" }).click();
  const toast = page.getByRole("status").filter({ hasText: "Deleted Dinner" });
  await expect(toast).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit Dinner/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Riya paid you extra.*100/ })).toContainText("you owe it back");
  await expect(page.getByRole("button", { name: "Pay back ₹100 you owe" })).toBeVisible();
  await expect.poll(extras).toEqual([{ extra: "owe", repays: null }]);

  // Undo brings Dinner back with the extra tied to it and kept, as it was.
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: /^Edit Dinner, − ₹1,000/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Riya paid you back.*600/ })).toContainText("kept");
  await expect(page.getByRole("button", { name: /^Pay back/ })).toHaveCount(0);
  await expect.poll(async () => (await extras())[0]?.extra).toBe("keep");
});
