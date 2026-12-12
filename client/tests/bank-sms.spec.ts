import { test, expect } from "@playwright/test";
import { asAdmin, setUpAccount, show } from "./helpers";

// v10: an iOS Shortcut posts bank SMS to /api/ingest/sms with the token from Settings ›
// Notifications; each becomes a draft on the Dashboard to log (prefilled) or dismiss.

const SWIGGY = "Sent Rs.450.00 From HDFC Bank A/C x1234 To SWIGGY Ref 634512345678 Not You? Call 18002586161";
const ATM = "Rs 2000 withdrawn at ATM HDFC0001 from A/c XX1234";

test("bank SMS: token, ingest, duplicate and OTP, log a draft prefilled, dismiss with Undo", async ({ page }) => {
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);

  await page.goto("/settings?s=notif");
  const settings = page.getByTestId("bank-sms-settings");
  await settings.getByRole("button", { name: "Make a token" }).click();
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

  // Log the Swiggy one: Log expense opens with its amount, payee and UPI.
  await badge.click();
  await page.getByTestId("bank-draft").filter({ hasText: "SWIGGY" }).getByRole("button", { name: "Log" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Amount")).toHaveValue("450");
  await expect(dialog.getByRole("radio", { name: "UPI" })).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("button", { name: /^Groceries/ }).click();
  await dialog.getByRole("button", { name: /^Log ₹/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(badge).toContainText("1 bank message to review");

  const { data: tx } = await admin
    .from("transactions")
    .select("id, amount, source, external_id, payee")
    .eq("user_id", userId)
    .eq("source", "sms")
    .single();
  expect(tx).toMatchObject({ amount: 45000, external_id: "sms:upi:634512345678", payee: "SWIGGY" });
  const { data: logged } = await admin
    .from("bank_drafts")
    .select("status, raw, transaction_id")
    .eq("user_id", userId)
    .eq("dedupe_key", "upi:634512345678")
    .single();
  expect(logged).toEqual({ status: "logged", raw: null, transaction_id: tx!.id });

  // Dismiss the ATM one, then Undo brings it back.
  await badge.click();
  await page.getByTestId("bank-draft").filter({ hasText: "ATM" }).getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByTestId("bank-drafts")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(badge).toContainText("1 bank message to review");
});
