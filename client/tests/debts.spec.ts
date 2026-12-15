import { test, expect } from "@playwright/test";
import { setUpAccount } from "./helpers";

// v12 UI-2 (handoff Debts): add a loan with its own EMI bill, log an EMI through that bill, save a
// payoff plan, then delete the loan. Desktop: the list column sits beside the loan detail.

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

test("debts: add a loan with its bill, log an EMI, save a plan, delete it", async ({ page }) => {
  test.setTimeout(90_000);
  await setUpAccount(page);
  await page.goto("/debts");
  await expect(page.getByRole("heading", { name: "No loans added" })).toBeVisible();

  await page.getByRole("button", { name: "Add a loan" }).click();
  const add = page.getByRole("dialog", { name: "Add a loan" });
  await add.getByRole("button", { name: "Add loan" }).click();
  await expect(add.getByText("Give the loan a name.")).toBeVisible();
  await expect(add.getByText("Enter how much you borrowed.")).toBeVisible();
  await expect(add.getByText("Interest should be between 0% and 40% a year.")).toBeVisible();
  await expect(add.getByText("Tenure should be between 1 month and 30 years.")).toBeVisible();

  // A no-cost loan whose first EMI is next month: none paid yet, ₹10,000 a month for 12 months.
  const next = new Date();
  next.setDate(1);
  next.setMonth(next.getMonth() + 1);
  const month = MONTHS[next.getMonth()];
  await add.getByLabel("Name").fill("Phone");
  await add.getByLabel("Amount borrowed").fill("120000");
  await add.getByLabel("Interest a year").fill("0");
  await add.getByLabel("Tenure", { exact: true }).fill("12");
  await add.getByRole("radio", { name: "Months" }).click();
  await add.getByLabel("First EMI month").selectOption(String(next.getMonth() + 1));
  await add.getByLabel("First EMI year").selectOption(String(next.getFullYear()));
  await expect(add.getByLabel("EMIs paid so far")).toHaveValue("0");
  await expect(add.getByRole("radio", { name: /Add “Phone EMI” to Bills/ })).toHaveAttribute("aria-checked", "true");
  await expect(add).toContainText("₹10,000");
  await add.getByRole("button", { name: "Add loan" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Added Phone" })).toBeVisible();

  await expect(page.getByRole("heading", { name: "Phone", level: 2 })).toBeVisible();
  await expect(page.getByText("0 of 12 EMIs logged")).toBeVisible();
  await expect(page.getByText("Paid through Phone EMI")).toBeVisible();

  // Log the first EMI early: it records the Phone EMI bill, which logs the EMI.
  await page.getByRole("button", { name: "Log EMI" }).click();
  const log = page.getByRole("dialog", { name: `Log ${month} EMI` });
  await expect(log).toContainText("This also records Phone EMI in Bills, so it isn’t counted twice.");
  await log.getByRole("button", { name: "Log ₹10,000" }).click();
  await expect(page.getByRole("status").filter({ hasText: `${month} EMI logged for Phone` })).toBeVisible();
  await expect(page.getByText("1 of 12 EMIs logged")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Logged EMIs" })).toBeVisible();

  // The Dashboard tile: what's left, EMIs a month; Open Debts goes back.
  await page.goto("/dashboard");
  const tile = page.getByRole("region", { name: "Debts" });
  await expect(tile).toContainText("₹1,10,000");
  await expect(tile).toContainText("1 loan · ₹10,000 in EMIs a month.");
  await tile.getByRole("button", { name: "Open Debts" }).click();
  await expect(page).toHaveURL(/\/debts/);

  // Payoff planner: ₹5,000 extra, saved.
  await page.getByRole("button", { name: /Payoff planner/ }).click();
  await expect(page).toHaveURL(/dv=planner/);
  await page.getByRole("button", { name: "₹5,000" }).click();
  await expect(page.getByText("Saving shows this plan on Debts, the Dashboard and in What if.")).toBeVisible();
  await page.getByRole("button", { name: "Save plan" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Plan saved" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Plan saved" })).toBeDisabled();
  await expect(page.getByText("Saved: ₹5,000 extra a month, highest interest first.")).toBeVisible();

  // Delete: back to the empty state.
  await page.getByRole("button", { name: /^Phone,/ }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Phone" });
  await edit.getByRole("button", { name: "Delete this loan" }).click();
  await expect(edit).toContainText("Delete Phone? Its logged EMIs and its place in the planner go too.");
  await edit.getByRole("button", { name: "Delete loan" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Deleted Phone" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No loans added" })).toBeVisible();
});
