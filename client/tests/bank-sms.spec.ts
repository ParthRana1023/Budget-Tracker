import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount, show } from "./helpers";

// v10: an iOS Shortcut posts bank SMS to /api/ingest/sms with the token from Settings ›
// Notifications; each becomes a draft on the Dashboard to log (prefilled) or dismiss.

const SWIGGY = "Sent Rs.450.00 From HDFC Bank A/C x1234 To SWIGGY Ref 634512345678 Not You? Call 18002586161";
const ATM = "Rs 2000 withdrawn at ATM HDFC0001 from A/c XX1234";

test("bank credits can become income or a linked repayment and Undo restores the draft", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  const expenseDate = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const { data: category } = await admin
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("name", "Groceries")
    .single();
  const { data: expense, error: expenseError } = await admin
    .from("transactions")
    .insert({
      user_id: userId,
      type: "expense",
      date: expenseDate,
      amount: 100000,
      category_id: category!.id,
      note: "Dinner",
      shares: { Ravi: 50000 },
      payment_method: "upi",
    })
    .select("id")
    .single();
  expect(expenseError).toBeNull();

  await page.goto("/settings?s=notif");
  const settings = page.getByTestId("bank-sms-settings");
  await settings.getByRole("switch", { name: "Turn bank texts into drafts" }).click();
  const token = (await settings.getByTestId("ingest-token").textContent())!.trim();
  const send = (text: string) =>
    page.request.post("/api/ingest/sms", {
      headers: { Authorization: `Bearer ${token}` },
      data: { text },
    });
  const repayment = "Rs. 200 received from Ravi on HDFC Bank A/c XX1234 Ref 634512345671";
  const income = "Rs. 600 credited to HDFC Bank A/c XX1234 from Neha Ref 634512345672";
  expect(await (await send(repayment)).json()).toEqual({ status: "new", kind: "credit" });
  expect(await (await send(income)).json()).toEqual({ status: "new", kind: "credit" });

  await page.goto("/dashboard");
  await show(page, "Home");
  const review = page.getByTestId("bank-drafts").filter({ visible: true }).getByRole("button", { name: "Review" });
  await review.click();
  await page
    .getByTestId("bank-draft")
    .filter({ hasText: "Ravi" })
    .getByRole("button", { name: "Link reimbursement" })
    .click();
  const linked = page.getByRole("dialog", { name: "Link reimbursement" });
  await expect(linked.getByLabel("Amount")).toHaveValue("200");
  await expect(linked.getByLabel("Received from")).toHaveValue("Ravi");
  await linked.getByLabel("Expense to reimburse").selectOption({ value: `${expense!.id}|Ravi` });
  await linked.getByRole("button", { name: /Save ₹/ }).click();
  await expect(linked).toHaveCount(0);
  const { data: savedRepayment } = await admin
    .from("transactions")
    .select("type, amount, repays, note")
    .eq("user_id", userId)
    .eq("sms_credit_key", "upi:634512345671")
    .single();
  expect(savedRepayment).toEqual({ type: "repayment", amount: 20000, repays: expense!.id, note: null });
  expect(await (await send(repayment)).json()).toMatchObject({ status: "duplicate" });
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByTestId("bank-drafts").filter({ visible: true })).toContainText("2 bank messages");

  await review.click();
  await page
    .getByTestId("bank-draft")
    .filter({ hasText: "Neha" })
    .getByRole("button", { name: "Record income" })
    .click();
  const received = page.getByRole("dialog", { name: "Record income" });
  await expect(received.getByLabel("Payee")).toHaveValue("Neha");
  await expect(received.getByLabel("Note")).toHaveValue("");
  await received.getByLabel("Note").fill("Freelance work");
  await received.getByRole("button", { name: /Save ₹/ }).click();
  await expect(received).toHaveCount(0);
  const { data: savedIncome } = await admin
    .from("transactions")
    .select("type, amount, payee, note")
    .eq("user_id", userId)
    .eq("sms_credit_key", "upi:634512345672")
    .single();
  expect(savedIncome).toEqual({ type: "income", amount: 60000, payee: "Neha", note: "Freelance work" });
});

test("bank credit can settle a group trip and record the extra as a refund", async ({ page }) => {
  test.setTimeout(60_000);
  const email = await setUpAccount(page);
  await page.goto("/trips");
  await page.getByRole("button", { name: "New trip" }).click();
  const trip = page.getByRole("dialog", { name: "Where are you going?" });
  await trip.getByLabel("Trip name").fill("Goa");
  await trip.getByPlaceholder("Add a name").fill("Asha");
  await trip.getByRole("button", { name: "Add", exact: true }).click();
  await trip.getByLabel("Trip limit").fill("5000");
  await trip.getByRole("button", { name: "Add trip" }).click();
  await expect(page.getByRole("region", { name: "Settle up" })).toBeVisible();
  await page.getByRole("button", { name: "Add expense" }).click();
  const bill = page.getByRole("dialog", { name: "Add expense" });
  await bill.getByLabel("Note").fill("Taxi");
  await bill.getByLabel("Amount", { exact: true }).fill("500");
  await bill.getByRole("button", { name: "Groceries", exact: true }).click();
  await bill.getByRole("button", { name: "Asha", exact: true }).click();
  await bill.getByRole("button", { name: "✓ You", exact: true }).click();
  await bill.getByRole("button", { name: "Add expense", exact: true }).click();
  await expect(page.getByText("Asha pays You ₹500")).toBeVisible();

  const { admin, userId } = await asAdmin(email);
  const { data: storedTrip } = await admin.from("trips").select("start_date").eq("user_id", userId).single();
  const message = await admin.from("bank_drafts").insert({
    user_id: userId,
    kind: "credit",
    currency: "INR",
    amount: 60000,
    payee: "Asha Singh",
    upi_ref: "634512345673",
    dedupe_key: "upi:634512345673",
    sms_date: storedTrip!.start_date,
  });
  expect(message.error).toBeNull();
  await show(page, "Home");
  const review = page.getByTestId("bank-drafts").filter({ visible: true }).getByRole("button", { name: "Review" });
  await review.click();
  await page
    .getByTestId("bank-draft")
    .filter({ hasText: "Asha Singh" })
    .getByRole("button", { name: "Link reimbursement" })
    .click();
  const linked = page.getByRole("dialog", { name: "Link reimbursement" });
  const target = linked.getByLabel("Expense to reimburse");
  await expect(target.getByRole("option", { name: "Asha · Goa · ₹500 left" })).toHaveCount(1);
  await target.selectOption({ label: "Asha · Goa · ₹500 left" });
  await linked.getByRole("button", { name: "Save ₹600" }).click();
  await expect(linked).toHaveCount(0);

  const saved = await admin
    .from("transactions")
    .select("type, amount, group_entry_id")
    .eq("user_id", userId)
    .eq("sms_credit_key", "upi:634512345673")
    .single();
  expect(saved.data).toMatchObject({ type: "repayment", amount: 60000 });
  const group = await admin.from("trip_group_entries").select("details").eq("id", saved.data!.group_entry_id).single();
  expect(group.data?.details).toMatchObject({ refund_due: 10000 });

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(review).toBeVisible();
});

test("bank SMS: token, ingest, duplicate and OTP, log a draft prefilled, dismiss with Undo", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);

  await page.goto("/settings?s=notif");
  const settings = page.getByTestId("bank-sms-settings");
  await settings.getByRole("switch", { name: "Turn bank texts into drafts" }).click();
  await expect(settings).toContainText("Paste it into the Shortcut’s Authorization header.");
  await expect(settings.getByRole("link", { name: /iPhone Shortcut setup guide/ })).toHaveAttribute(
    "href",
    "/help/bank-messages",
  );
  const token = (await settings.getByTestId("ingest-token").textContent())!.trim();
  expect(token).toMatch(/^sf_[0-9a-f]{64}$/);

  const send = (text: string, bearer = token) =>
    page.request.post("/api/ingest/sms", { headers: { Authorization: `Bearer ${bearer}` }, data: { text } });
  let r = await send(SWIGGY);
  expect(r.status()).toBe(200);
  expect(await r.json()).toEqual({ status: "new", kind: "debit" });
  expect(await (await send(SWIGGY)).json()).toMatchObject({ status: "duplicate" });
  expect(await (await send("123456 is your OTP for Rs 500 at AMAZON")).json()).toEqual({
    status: "skipped",
    reason: "otp",
  });
  expect((await send(SWIGGY, `sf_${"0".repeat(64)}`)).status()).toBe(401);
  expect((await send(SWIGGY, "nope")).status()).toBe(401);
  r = await send(ATM);
  expect(await r.json()).toMatchObject({ status: "new" });
  // Only the hash is stored, never the token.
  const { data: tok } = await admin.from("ingest_tokens").select("token_hash").eq("user_id", userId).single();
  expect(tok!.token_hash).not.toContain(token);

  await page.goto("/dashboard");
  await show(page, "Home");
  const badge = page.getByTestId("bank-drafts").filter({ visible: true });
  await expect(badge).toContainText("2 bank messages to review");

  // Log the Swiggy one with a category picked on its chip: Log expense opens with its amount, payee,
  // UPI and that category.
  await badge.getByRole("button", { name: "Review" }).click();
  const swiggy = page.getByTestId("bank-draft").filter({ hasText: "SWIGGY" });
  await expect(swiggy).toContainText("No guess");
  await swiggy.getByLabel("Category for SWIGGY").selectOption({ label: "Groceries" });
  await expect(swiggy).toContainText("Changed");
  await swiggy.getByRole("button", { name: "Log", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Amount")).toHaveValue("450");
  await expect(dialog.getByLabel("Payee")).toHaveValue("SWIGGY");
  await expect(dialog.getByLabel("Note")).toHaveValue("");
  await expect(dialog.getByRole("radio", { name: "UPI" })).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("button", { name: /^Log ₹/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(badge).toContainText("1 bank message to review");

  const { data: tx } = await admin
    .from("transactions")
    .select("id, amount, source, external_id, payee, note, categories(name)")
    .eq("user_id", userId)
    .eq("source", "sms")
    .single();
  expect(tx).toMatchObject({
    amount: 45000,
    external_id: "sms:upi:634512345678",
    payee: "SWIGGY",
    note: null,
    categories: { name: "Groceries" },
  });
  const { data: logged } = await admin
    .from("bank_drafts")
    .select("status, raw, transaction_id")
    .eq("user_id", userId)
    .eq("dedupe_key", "upi:634512345678")
    .single();
  expect(logged).toEqual({ status: "logged", raw: null, transaction_id: tx!.id });
  // The ATM draft: dismissing the last one leaves the sheet open on "All caught up".

  await badge.getByRole("button", { name: "Review" }).click();
  const sheet = page.getByRole("dialog", { name: "Bank messages" });
  await sheet.getByTestId("bank-draft").getByRole("button", { name: "Dismiss" }).click();
  await expect(sheet).toContainText("All caught up");
  await expect(page.getByText(/draft dismissed$/)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(sheet.getByTestId("bank-draft")).toHaveCount(1);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(badge).toContainText("1 bank message to review");

  // Already logged also takes it off, with Undo.
  await badge.getByRole("button", { name: "Review" }).click();
  await sheet.getByRole("button", { name: "Already logged" }).click();
  await expect(page.getByText(/marked as already logged$/)).toBeVisible();
  await expect(page.getByTestId("bank-drafts")).toHaveCount(0);
});

test("bank messages settings: token shown once, made and last used after, new token, turn off, search", async ({
  page,
}) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);

  await page.goto("/settings?s=notif");
  const settings = page.getByTestId("bank-sms-settings");
  const toggle = settings.getByRole("switch", { name: "Turn bank texts into drafts" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  const first = (await settings.getByTestId("ingest-token").textContent())!.trim();
  await expect(settings.getByRole("button", { name: "Copy" })).toBeVisible();
  await expect(settings).toContainText("Shown once.");
  const r = await page.request.post("/api/ingest/sms", {
    headers: { Authorization: `Bearer ${first}` },
    data: { text: SWIGGY },
  });
  expect(r.status()).toBe(200);

  // After a reload the token is never shown again: only when it was made and last used.
  await page.reload();
  await expect(settings.getByTestId("ingest-token")).toHaveCount(0);
  await expect(settings.getByTestId("ingest-token-made")).toContainText(/Made \d+ \w+ \d{4} · Last used \d+ \w+ \d{4}/);
  await expect(settings).toContainText("Lost it? A new token stops the old one working.");

  // A new token replaces the old one, which stops working.
  await settings.getByRole("button", { name: "Make new token" }).click();
  await expect(settings).toContainText("The old token has stopped working.");
  const second = (await settings.getByTestId("ingest-token").textContent())!.trim();
  expect(second).not.toBe(first);
  const old = await page.request.post("/api/ingest/sms", {
    headers: { Authorization: `Bearer ${first}` },
    data: { text: SWIGGY },
  });
  expect(old.status()).toBe(401);

  // Turning it off revokes the token.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect
    .poll(async () => (await admin.from("ingest_tokens").select("user_id").eq("user_id", userId)).data?.length)
    .toBe(0);

  // Settings search finds it.
  await page.goto("/settings?s=prefs");
  await page.getByLabel("Search settings").fill("token");
  await page.getByRole("option", { name: /^Bank messages/ }).click();
  await expect(settings).toBeFocused();
});
