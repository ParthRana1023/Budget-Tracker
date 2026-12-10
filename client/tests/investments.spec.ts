import { test, expect } from "@playwright/test";
import { asAdmin, openRecordIncome, setUpAccount } from "./helpers";

// v5 Phase 4 (handoff §5): investments kept apart from safe to spend. Add one, record interest
// (paid out, split), close it with a gain; market-linked types have no rate. Only free savings
// (saved since logging began, less goals and investments) can be invested.

test("investments: add an FD, record interest, close it; a SIP has no rate", async ({ page }) => {
  test.setTimeout(90_000); // one journey: add, record, close, a SIP, Reports, delete
  await setUpAccount(page);
  const card = page.getByRole("region", { name: "Investments" });
  await card.getByRole("button", { name: "Add an investment" }).click();
  await page.waitForURL("**/investments");
  await expect(page.getByText("No investments yet")).toBeVisible();

  await page.getByRole("button", { name: "Add investment" }).first().click();
  const add = page.getByRole("dialog", { name: "Add investment" });
  await expect(add.getByRole("radio", { name: /Fixed deposit/ })).toHaveAttribute("aria-checked", "true");
  await add.getByRole("button", { name: "Add investment" }).click();
  await expect(add.getByText("Give it a name, like SBI fixed deposit.")).toBeVisible();
  await add.getByLabel("Name").fill("SBI fixed deposit");
  await add.getByLabel("Amount put in").fill("20000");
  await expect(add).toContainText("₹20,000 is more than the ₹0 of your savings that’s free to invest.");
  await add.getByRole("button", { name: "Add investment" }).click();
  await expect(add.getByRole("alert")).toHaveText(
    "That’s more than the ₹0 of your savings that’s free to invest. Lower the amount, or start it later. Money in goals stays there.",
  );
  await add.getByRole("button", { name: "Close" }).first().click();

  // A salary this cycle sets aside 20% (₹20,000): that's free to invest.
  await page.getByRole("button", { name: "Dashboard" }).first().click();
  await openRecordIncome(page);
  await page.getByRole("dialog").getByLabel("Amount").fill("100000");
  await page.getByRole("dialog").getByRole("button", { name: "Save ₹1,00,000" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Added ₹1,00,000" })).toBeVisible();
  await page.goto("/investments");
  await expect(page.getByTestId("free-savings")).toHaveText(
    "₹20,000 of your savings is free to invest. Money in goals stays there.",
  );

  await page.getByRole("button", { name: "Add investment" }).first().click();
  await add.getByLabel("Name").fill("SBI fixed deposit");
  await add.getByLabel("Amount put in").fill("20000");
  await add.getByLabel(/^Interest rate/).fill("6");
  await add.getByLabel("Interest paid").selectOption("quarterly");
  await expect(add).toContainText("About ₹300 interest every quarter.");
  await expect(add).toContainText(
    "₹20,000 comes out of your savings, leaving ₹0. Your account balance goes down by the same amount.",
  );
  await add.getByRole("button", { name: "Add investment" }).click();

  await expect(
    page.getByRole("status").filter({ hasText: "SBI fixed deposit added · not counted in safe to spend" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 }).last()).toHaveText("₹20,000");
  await expect(page.getByTestId("free-savings")).toContainText("₹0 of your savings is free to invest.");
  const row = page.locator('[data-testid="inv-row"][data-name="SBI fixed deposit"]');
  await row.getByRole("button", { name: /SBI fixed deposit/ }).click();
  await expect(row).toContainText("Interest paid");
  await expect(row).toContainText("Every quarter");

  // Interest paid out, all to safe to spend (Money Split, handoff v6 §8).
  // The add toast (6 s) can sit over the dialog's buttons: let it go first.
  await expect(page.getByRole("status").filter({ hasText: "SBI fixed deposit added" })).toBeHidden({ timeout: 10_000 });
  await row.getByRole("button", { name: "Record interest" }).click();
  const rec = page.getByRole("dialog", { name: "Record interest" });
  await rec.getByLabel("Interest received").fill("1500");
  await expect(rec.getByRole("radio", { name: /^Keep it invested/ })).toHaveAttribute("aria-checked", "true");
  await rec.getByRole("radio", { name: /^Safe to spend/ }).click();
  await expect(rec).toContainText("Safe to spend+₹1,500");
  await rec.getByRole("button", { name: "Record ₹1,500" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "₹1,500 interest recorded · ₹1,500 to safe to spend" }),
  ).toBeVisible();
  await expect(row).toContainText("₹1,500");

  // Close early with ₹1,000 above what was put in.
  await row.getByRole("button", { name: "Close early" }).click();
  const close = page.getByRole("dialog", { name: "Close investment" });
  await expect(close.getByLabel("Amount received")).toHaveValue("20,000");
  await close.getByLabel("Amount received").fill("21000");
  await expect(close).toContainText("₹1,000 of it is more than you put in, so it counts as income.");
  // Split it: ₹5,000 to safe to spend, the rest back to savings.
  await close.getByRole("radio", { name: /^Split it/ }).click();
  await close.getByRole("button", { name: /^Savings$/ }).click();
  await close.getByRole("button", { name: /^Safe to spend$/ }).click();
  await close.getByRole("radio", { name: "Custom amounts" }).click();
  await close.getByLabel("Safe to spend", { exact: true }).fill("5000");
  await expect(close.getByLabel("Savings", { exact: true })).toHaveValue("16,000");
  await close.getByRole("button", { name: "Close it" }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "SBI fixed deposit closed · ₹16,000 to savings · ₹5,000 to safe to spend" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Closed" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 }).last()).toHaveText("₹0");
  // ₹1,000 gain is income in safe to spend; ₹4,000 of what was put in moved there from savings.
  await expect(page.getByTestId("free-savings")).toContainText("₹16,000 of your savings is free to invest.");

  // Market-linked: no rate, the monthly amount label, the note.
  await page.getByRole("button", { name: "Add investment" }).first().click();
  const sip = page.getByRole("dialog", { name: "Add investment" });
  await sip.getByRole("radio", { name: /Fund or SIP/ }).click();
  await expect(sip.getByRole("radio", { name: "Mutual fund SIP" })).toHaveAttribute("aria-checked", "true");
  await expect(sip.getByLabel("Monthly SIP amount")).toBeVisible();
  await expect(sip.getByLabel(/^Interest rate/)).toHaveCount(0);
  await expect(sip).toContainText("Market-linked, so there’s no fixed rate.");
  await sip.getByRole("button", { name: "Close" }).first().click();

  // Reports › Overview: interest this financial year.
  await page.goto("/reports");
  const rep = page.getByRole("region", { name: "Investments" });
  await expect(rep).toContainText("Interest this year");
  await expect(rep).toContainText("₹1,500");

  // Delete the closed one: it and its interest go, no Undo.
  await page.goto("/investments");
  await row.getByRole("button", { name: /SBI fixed deposit/ }).click();
  await row.getByRole("button", { name: "Delete" }).click();
  const del = page.getByRole("dialog", { name: "Delete investment" });
  // Cancel and Delete investment share one row (no empty hint pushing Delete to a new line).
  const [cancelBox, delBox] = await Promise.all([
    del.getByRole("button", { name: "Cancel" }).boundingBox(),
    del.getByRole("button", { name: "Delete investment" }).boundingBox(),
  ]);
  if (cancelBox && delBox && cancelBox.width > 0) expect(Math.abs(cancelBox.y - delBox.y)).toBeLessThan(4);
  await expect(del).toContainText(
    "SBI fixed deposit will be removed. The money you put in goes back where it came from.",
  );
  await expect(del).toContainText("The 1 interest payment and the gain from closing itRemoved too");
  await del.getByRole("button", { name: "Delete investment" }).click();
  await expect(page.getByRole("status").filter({ hasText: "SBI fixed deposit deleted" })).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Closed" })).toHaveCount(0);
});

// v8 §3: value chart with Value | Growth and the projection, Split by type filtering the list,
// maturity notice and timeline, Update value on a fund, and the simplified type picker.
test("investments v8: charts, type filter, maturities, update value, type picker", async ({ page }) => {
  test.setTimeout(90_000);
  const email = await setUpAccount(page);
  const { admin, userId } = await asAdmin(email);
  // Local dates, like the app: an ISO (UTC) date is a day behind after midnight east of UTC.
  const day = (n: number) => {
    const d = new Date(Date.now() + n * 864e5);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  // One insert each: a bulk insert sends null for the columns a row leaves out (payout).
  for (const row of [
    { kind: "mf", name: "Index fund", amount: 5000000, start_date: day(-40) },
    {
      kind: "fd",
      name: "SBI FD",
      amount: 10000000,
      rate: 12,
      payout: "maturity",
      start_date: day(-200),
      maturity_date: day(20),
    },
  ])
    expect((await admin.from("investments").insert({ user_id: userId, ...row })).error).toBeNull();
  await page.goto("/investments");

  await expect(page.getByRole("status").filter({ hasText: "SBI FD matures in 20 days" })).toContainText(
    "Decide whether to renew it or move the money.",
  );
  await expect(page.getByTestId("inv-line")).toContainText("put in ·");
  await expect(page.getByTestId("inv-line")).toContainText("2 open, kept apart from your monthly plan.");

  const chart = page.getByTestId("value-chart");
  await expect(chart.getByRole("heading", { name: "Value over time" })).toBeVisible();
  await expect(page.getByTestId("chart-foot")).toHaveText("New money lifts both lines; only the gap is growth.");
  await chart.getByRole("radio", { name: "Growth" }).click();
  await expect(chart.getByRole("heading", { name: "Growth over time" })).toBeVisible();
  await chart.getByRole("radio", { name: "+1Y" }).click();
  await expect(page.getByTestId("chart-foot")).toContainText(
    "Projection: fixed-rate grows from its rate, future RD, SIP and PPF payments are added, funds and stocks stay at today’s value.",
  );
  await chart.getByRole("img").hover();
  await expect(page.getByTestId("chart-tip")).toContainText("Grown");
  await chart.getByRole("radio", { name: "Value" }).click();

  // Split by type filters the chart and the list.
  const split = page.getByRole("region", { name: "Split by type" });
  await split.getByRole("button", { name: /Funds & stocks/ }).click();
  await expect(split.getByRole("button", { name: /Funds & stocks/ })).toHaveAttribute("aria-pressed", "true");
  await expect(chart.getByRole("button", { name: "Funds & stocks" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("chart-foot")).toContainText("Showing Funds & stocks only.");
  await expect(page.getByRole("heading", { name: "Open · Funds & stocks" })).toBeVisible();
  await expect(page.getByTestId("inv-row")).toHaveCount(1);
  await page.getByRole("button", { name: "Show all" }).click();
  await expect(page.getByTestId("inv-row")).toHaveCount(2);
  await expect(page.getByRole("region", { name: "Interest by month" })).toContainText("in 12 months");

  // Maturities opens the deposit in the list.
  await page
    .getByRole("region", { name: "Maturities" })
    .getByRole("button", { name: /SBI FD matures .*, open it in the list/ })
    .click();
  const fd = page.locator('[data-testid="inv-row"][data-name="SBI FD"]');
  await expect(fd.getByRole("button", { name: /SBI FD/ })).toHaveAttribute("aria-expanded", "true");
  await expect(fd).toContainText("Paid when it matures.");
  await expect(fd.getByRole("button", { name: "Update value" })).toHaveCount(0);

  // Update value on the fund: gain against what was put in.
  const mf = page.locator('[data-testid="inv-row"][data-name="Index fund"]');
  await expect(mf).toContainText("At what you put in");
  await mf.getByRole("button", { name: /Index fund/ }).click();
  await expect(mf).toContainText("Shows what you put in until you enter what it’s worth.");
  await expect(mf.getByRole("button", { name: "Record interest" })).toHaveCount(0);
  await mf.getByRole("button", { name: "Update value" }).click();
  const val = page.getByRole("dialog", { name: "Update current value" });
  await expect(val.getByLabel("Worth today")).toHaveValue("50,000");
  await val.getByLabel("Worth today").fill("55000");
  await expect(val).toContainText("+₹5,000 · +10.0% on ₹50,000 put in");
  await val.getByRole("button", { name: "Save value" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Index fund · worth ₹55,000 today" })).toBeVisible();
  await expect(mf).toContainText("+₹5,000 · +10.0%");
  await expect(mf).toContainText("Worth ₹55,000 from the value you entered on");

  // When it matures: renew is kept for the projection.
  await fd.getByRole("button", { name: /SBI FD/ }).click();
  await fd.getByRole("button", { name: "Edit" }).click();
  const edit = page.getByRole("dialog", { name: "Edit investment" });
  await expect(edit.getByRole("radio", { name: /Deposit/ }).first()).toHaveAttribute("aria-checked", "true");
  await expect(edit.getByRole("radio", { name: "Fixed deposit" })).toHaveAttribute("aria-checked", "true");
  await expect(edit.getByRole("radio", { name: "Pays out" })).toHaveAttribute("aria-checked", "true");
  await edit.getByRole("radio", { name: "Renews at the same rate" }).click();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Investment updated" })).toBeVisible();
  const row = await admin.from("investments").select("on_mature").eq("name", "SBI FD").eq("user_id", userId).single();
  expect(row.data?.on_mature).toBe("renew");

  // The type picker: one family each, exact types only where there's a choice, PPF's contribution.
  await page.getByRole("button", { name: "Add investment" }).first().click();
  const add = page.getByRole("dialog", { name: "Add investment" });
  await expect(add.getByText("Exact type · optional")).toBeVisible();
  await add.getByRole("radio", { name: /PPF/ }).click();
  await expect(add.getByText("Exact type · optional")).toHaveCount(0);
  await expect(add.getByLabel("Monthly contribution · optional")).toBeVisible();
  await add.getByRole("radio", { name: /Stocks or gold/ }).click();
  await expect(add.getByRole("radio", { name: "Stocks", exact: true })).toHaveAttribute("aria-checked", "true");
  await add.getByRole("radio", { name: "Gold", exact: true }).click();
  await expect(add.getByRole("radio", { name: "Gold", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(add.getByLabel(/^Interest rate/)).toHaveCount(0);
});
