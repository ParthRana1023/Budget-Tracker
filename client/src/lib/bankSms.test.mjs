import test from "node:test";
import assert from "node:assert/strict";
import { dedupeKey, guessCategory, normalizePayee, parseBankSms, smsDate } from "./bankSms.mjs";

// Made-up messages in the shapes Indian banks send. Add real (masked) ones here when a bank misreads.
const TODAY = "2026-12-12";
const CARDS = [{ id: "c1", last4: "4321" }];
const parse = (text) => parseBankSms(text, { cards: CARDS, today: TODAY });

test("HDFC-style UPI debit", () => {
  const r = parse(
    "Sent Rs.450.00 From HDFC Bank A/C x1234 To SWIGGY On 10/12/26 Ref 634512345678 Not You? Call 18002586161/SMS BLOCK UPI to 7308080808",
  );
  assert.deepEqual(r, {
    kind: "debit",
    amount: 45000,
    currency: "INR",
    payee: "SWIGGY",
    last4: "1234",
    cardId: null,
    upiRef: "634512345678",
    date: "2026-12-10",
  });
});

test("SBI-style debit with no currency word and a compact date", () => {
  const r = parse(
    "Dear UPI user A/C X5678 debited by 250.0 on date 09Dec26 trf to RAMESH KUMAR Refno 634598765432. If not u? call 1800111109. -SBI",
  );
  assert.equal(r.kind, "debit");
  assert.equal(r.amount, 25000);
  assert.equal(r.payee, "RAMESH KUMAR");
  assert.equal(r.upiRef, "634598765432");
  assert.equal(r.date, "2026-12-09");
  assert.equal(r.last4, "5678");
});

test("HSBC Paid selects the transaction amount before the balance and picks the recipient", () => {
  const r = parse(
    "INR 825.50 paid from HSBC Bank A/c XX3456 to RAVI SHAH on 10-Dec-26. Available balance INR 20,500. Ref 634512345678",
  );
  assert.equal(r.kind, "debit");
  assert.equal(r.amount, 82550);
  assert.equal(r.payee, "RAVI SHAH");
  assert.equal(r.last4, "3456");
  assert.equal(r.upiRef, "634512345678");
});

test("incoming bank credits use the sender and preserve an explicit currency", () => {
  const r = parse("USD 40.50 credited to your A/c XX1234 from VPA ravi@okaxis on 10-Dec-26. Avl Bal USD 315.");
  assert.equal(r.kind, "credit");
  assert.equal(r.amount, 4050);
  assert.equal(r.currency, "USD");
  assert.equal(r.payee, "ravi@okaxis");
});

test("balance-only, mixed-direction and card-credit alerts do not become bank income", () => {
  assert.equal(parse("Available balance INR 2099 in A/c XX1234").skip, "no_amount");
  assert.equal(parse("Rs 250 debited and Rs 250 credited to A/c XX1234").skip, "ambiguous_transaction");
  assert.equal(parse("Rs 250 credited to your Credit Card XX1234").skip, "card_credit");
});

test("Kotak-style UPI to a VPA", () => {
  const r = parse("Sent Rs.120.00 from Kotak Bank AC X1111 to zomato@kotak on 11-12-26.UPI Ref 634500001111.");
  assert.equal(r.kind, "debit");
  assert.equal(r.payee, "zomato@kotak");
  assert.equal(r.upiRef, "634500001111");
  assert.equal(r.date, "2026-12-11");
});

test("card spend matches a saved card by its last 4 digits", () => {
  const r = parse(
    "INR 1,299.00 spent using ICICI Bank Card XX4321 on 08-Dec-26 on AMAZON. Avl Limit: INR 2,34,567.89. If not you, call 1800 2662/SMS BLOCK 4321 to 9215676766.",
  );
  assert.equal(r.kind, "card");
  assert.equal(r.cardId, "c1");
  assert.equal(r.amount, 129900);
  assert.equal(r.payee, "AMAZON");
  assert.equal(r.date, "2026-12-08");
});

test("'credit card' in the text makes it a card spend even without a saved card", () => {
  const r = parse("Spent INR 560 Axis Bank Credit Card no. XX9876 12-12-26 10:15:01 IST ZOMATO Avl Limit: INR 45000");
  assert.equal(r.kind, "card");
  assert.equal(r.cardId, null);
  assert.equal(r.last4, "9876");
  assert.equal(r.amount, 56000);
});

test("salary credit from a VPA, and a refund", () => {
  const salary = parse(
    "Rs.25,000.00 credited to HDFC Bank A/c XX1234 on 01-12-26 from VPA employer@okaxis (UPI Ref No 633311112222)",
  );
  assert.equal(salary.kind, "credit");
  assert.equal(salary.payee, "employer@okaxis");
  assert.equal(salary.amount, 2500000);
  const refund = parse("Refund of Rs 199 credited to your a/c XX1234 for order at MYNTRA");
  assert.equal(refund.kind, "credit");
  assert.equal(refund.amount, 19900);
});

test("ATM withdrawal", () => {
  const r = parse("Rs 2000 withdrawn at ATM HDFC0001 from A/c XX1234 on 05-12-26");
  assert.equal(r.kind, "debit");
  assert.equal(r.payee, "ATM HDFC0001");
  assert.equal(r.date, "2026-12-05");
});

test("OTPs, promos and empty texts are skipped, never parsed", () => {
  assert.deepEqual(parse("123456 is your OTP for txn of Rs 5,000 at AMAZON. Do not share."), { skip: "otp" });
  assert.deepEqual(parse("Use One Time Password 4321 to pay Rs 99"), { skip: "otp" });
  assert.deepEqual(parse("Get a personal loan of Rs 5,00,000 instantly! Apply now"), { skip: "not_a_transaction" });
  assert.deepEqual(parse("Your account was debited."), { skip: "no_amount" });
  assert.deepEqual(parse("   "), { skip: "empty" });
  assert.deepEqual(parse(null), { skip: "empty" });
});

test("no date or a future date falls back to today", () => {
  assert.equal(parse("Rs 50 debited from A/c XX1234").date, TODAY);
  assert.equal(parse("Rs 50 debited from A/c XX1234 on 20-12-26").date, TODAY);
});

test("smsDate reads the common shapes and rejects impossible dates", () => {
  assert.equal(smsDate("on 10/12/26"), "2026-12-10");
  assert.equal(smsDate("on 08-Dec-2026"), "2026-12-08");
  assert.equal(smsDate("on 1 Mar 2026"), "2026-03-01");
  assert.equal(smsDate("date 09Dec26"), "2026-12-09");
  assert.equal(smsDate("on 31/02/26"), null);
  assert.equal(smsDate("call 1800 2662"), null);
});

test("dedupeKey uses the UPI ref, else a hash that ignores case and spacing", async () => {
  assert.equal(await dedupeKey({ upiRef: "634512345678" }, "x"), "upi:634512345678");
  const a = await dedupeKey({ upiRef: null }, "Rs 50 debited  from A/c XX1234");
  const b = await dedupeKey({ upiRef: null }, "rs 50 DEBITED from a/c xx1234 ");
  const c = await dedupeKey({ upiRef: null }, "Rs 51 debited from A/c XX1234");
  assert.match(a, /^sms:[0-9a-f]{32}$/);
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test("normalizePayee drops case, punctuation and the VPA bank", () => {
  assert.equal(normalizePayee("SWIGGY@icici"), "swiggy");
  assert.equal(normalizePayee(" Swiggy "), "swiggy");
  assert.equal(normalizePayee(null), "");
});

test("guessCategory takes the latest category for the payee within 180 days", () => {
  const tx = [
    { type: "expense", date: "2026-11-01", category_id: "food", payee: "Swiggy" },
    { type: "expense", date: "2026-12-01", category_id: "treats", payee: "swiggy@axl" },
    { type: "expense", date: "2026-12-05", category_id: "fuel", note: "SWIGGY" }, // note counts too
    { type: "income", date: "2026-12-10", category_id: "x", payee: "Swiggy" }, // income never counts
    { type: "expense", date: "2026-12-11", category_id: null, payee: "Swiggy" }, // uncategorised skipped
  ];
  assert.equal(guessCategory("SWIGGY", tx, TODAY), "fuel");
  assert.equal(guessCategory("Zomato", tx, TODAY), null);
  assert.equal(guessCategory(null, tx, TODAY), null);
  const old = [{ type: "expense", date: "2026-05-01", category_id: "food", payee: "Swiggy" }];
  assert.equal(guessCategory("Swiggy", old, TODAY), null);
});
