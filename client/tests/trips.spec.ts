import { test, expect, type Page } from "@playwright/test";
import { asAdmin, setUpAccount, show } from "./helpers";

// Create fixtures through the pre-group writer so these journeys still exercise saved legacy trips.
async function createLegacyTrip(page: Page) {
  await page.route("**/rest/v1/rpc/save_group_trip", async (route) => {
    const request = route.request();
    await route.continue({
      url: request.url().replace(/save_group_trip$/, "save_trip"),
      postData: JSON.stringify({ ...request.postDataJSON(), p_id: null }),
    });
  });
}

// v6 Phase 7 (handoff §7): a trip paid from a new goal. A split expense counts only your share
// (D7) and draws the goal (D8); a friend pays back; End trip sends the goal's leftover to savings
// and keeps what's still owed under Past trips.

test("trips: new goal trip, split expense, record payment, end trip with the leftover", async ({ page }) => {
  test.setTimeout(60_000); // a long flow; the settle-up toast covers End trip for its 6s
  await setUpAccount(page);
  await createLegacyTrip(page);
  // No trip open: the Dashboard has no Trip tile (v8 §1.1); Trips is in the account menu.
  await expect(page.locator("#trip-h")).toHaveCount(0);
  await page.goto("/trips");
  await expect(page.getByRole("heading", { level: 1 }).last()).toHaveText("No trip right now");

  await page.getByRole("button", { name: "New trip" }).click();
  const form = page.getByRole("dialog", { name: "Where are you going?" });
  await form.getByRole("button", { name: "Add trip" }).click();
  await expect(form.getByRole("alert")).toHaveText("Give the trip a name.");
  await form.getByLabel("Trip name").fill("Goa");
  await form.getByPlaceholder("Add a name").fill("Rohan");
  await form.getByPlaceholder("Add a name").press("Enter");
  await form.getByPlaceholder("Add a name").fill("Meera");
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(form.getByRole("button", { name: "Remove Meera" })).toBeVisible();
  // No goals yet: a goal trip starts a new one.
  await form.getByRole("radio", { name: "A goal" }).click();
  await expect(form.getByLabel("Goal", { exact: true })).toHaveValue("new");
  await form.getByRole("button", { name: "Add trip" }).click();
  await expect(form.getByRole("alert")).toHaveText("Set a target for the new goal.");
  await form.getByLabel("Target amount").fill("10000");
  await form.getByLabel(/Already saved/).fill("10000");
  await form.getByRole("button", { name: "Add trip" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Goa added · active now · Goa trip goal created" }),
  ).toBeVisible();

  const hero = page.getByTestId("trip-hero");
  await expect(page.getByRole("heading", { level: 1 }).last()).toHaveText("Goa");
  await expect(hero).toContainText("Active trip · Day 1 of 1");
  await expect(hero).toContainText("₹0 of ₹10,000 · from your Goa trip goal · ₹10,000 target");

  // ₹3,000 dinner for three, split equally: your share is ₹1,000.
  await page.getByRole("button", { name: "Add expense" }).click();
  const ex = page.getByRole("dialog", { name: "Add expense" });
  await ex.getByLabel("Amount").fill("3000");
  await ex.getByRole("radio", { name: "Dining out" }).click();
  await ex.getByRole("button", { name: "Add ₹3,000" }).click();
  await expect(ex.getByRole("alert")).toHaveText("Add a note so you know what it was.");
  await ex.getByLabel("Note").fill("Beach dinner");
  await ex.getByRole("switch", { name: "I paid for others too" }).click();
  await expect(ex).toContainText("Pick who you paid for.");
  await ex.getByRole("button", { name: "Rohan" }).click();
  await ex.getByRole("button", { name: "Meera" }).click();
  await expect(ex).toContainText("Your share ₹1,000 · Rohan ₹1,000 · Meera ₹1,000");
  await ex.getByRole("button", { name: "Add ₹3,000" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Added ₹3,000 to Goa · ₹2,000 to get back" })).toBeVisible();
  await expect(hero).toContainText("₹1,000 of ₹10,000");
  await expect(hero).toContainText(
    "Your share. You paid ₹3,000 in all; ₹2,000 was for others, ₹2,000 of it still to come back.",
  );
  await expect(page.getByTestId("trip-row")).toContainText("Beach dinner");
  await expect(page.getByTestId("trip-row")).toContainText("Yours ₹1,000");
  const tripExpense = page.getByTestId("trip-row").filter({ hasText: "Beach dinner" });
  const expenseShares = tripExpense.locator("summary").filter({ hasText: "Owed by" });
  await expenseShares.click();
  await expect(expenseShares).toContainText("₹2,000 to get back");
  await expect(tripExpense.getByRole("list")).toBeHidden();
  await expenseShares.press("Enter");
  await expect(tripExpense.getByRole("list")).toBeVisible();

  // Rohan pays back his ₹1,000.
  const owed = page.getByRole("region", { name: "Owed to you" });
  await expect(owed).toContainText("₹2,000 to get back");
  const owedSummary = owed.locator("summary");
  await owedSummary.click();
  await expect(owedSummary).toContainText("₹2,000 to get back");
  await expect(owed.getByTestId("owed-row").first()).toBeHidden();
  await owedSummary.press("Enter");
  await expect(owed.getByTestId("owed-row").first()).toBeVisible();
  await owed
    .getByTestId("owed-row")
    .filter({ hasText: "Rohan" })
    .getByRole("button", { name: "Record payment" })
    .click();
  const pay = page.getByRole("dialog", { name: "Record reimbursement" });
  await expect(pay.getByLabel("Amount received")).toHaveValue("1,000");
  await expect(pay.getByRole("radio", { name: /^Rohan/ })).toHaveAttribute("aria-checked", "true");
  // More than Rohan owes spills onto the next person; more than everyone owes is refused.
  await pay.getByLabel("Amount received").fill("1500");
  await expect(pay.getByRole("radio", { name: /^Meera/ })).toContainText("−₹500");
  await pay.getByLabel("Amount received").fill("2500");
  await pay.getByRole("button", { name: "Record ₹2,500" }).click();
  await expect(pay.getByRole("alert")).toHaveText("That’s ₹500 more than everyone owes you together (₹2,000).");
  await pay.getByLabel("Amount received").fill("1000");
  await pay.getByRole("button", { name: "Record ₹1,000" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Rohan is settled" })).toBeVisible();
  await expect(owed).toContainText("₹1,000 to get back");

  // End: the goal still holds ₹9,000; it goes back to savings.
  await page.getByRole("button", { name: "End trip" }).click();
  const end = page.getByRole("dialog", { name: "₹9,000 left over" });
  await expect(end).toContainText("You spent ₹1,000 of the ₹10,000 in Goa trip.");
  await expect(end).toContainText("Friends have paid you back ₹1,000 for this trip so far.");
  await expect(end).toContainText("₹1,000 is still owed to you. It stays with the trip under Past trips.");
  await end.getByRole("radio", { name: /^Back to savings/ }).click();
  await end.getByRole("button", { name: "End trip · move ₹9,000" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Goa ended · ₹9,000 to savings" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 }).last()).toHaveText("No trip right now");
  const trips = page.getByRole("navigation", { name: "Your trips" });
  await trips.getByRole("button", { name: /^Past · 1/ }).click();
  await trips.getByRole("button", { name: /Goa/ }).click();
  const past = page.getByTestId("past-trip");
  await expect(past).toContainText("₹9,000 under budget");
  await expect(page.getByRole("region", { name: "Owed to you" })).toContainText("₹1,000 to get back");

  // A goal's ⋯ menu plans the next trip with it.
  await page.getByRole("button", { name: "Dashboard" }).first().click();
  await page.getByRole("button", { name: "Goa trip options" }).click();
  await page.getByRole("menuitem", { name: "Plan a trip with it" }).click();
  await page.waitForURL("**/trips");
  const next = page.getByRole("dialog", { name: "Where are you going?" });
  await expect(next.getByRole("radio", { name: "A goal" })).toHaveAttribute("aria-checked", "true");
  await expect(next.getByLabel("Goal", { exact: true })).toHaveValue(/^[0-9a-f-]{36}$/);
});

test("trips: a safe-to-spend trip needs a limit; entries leave it and join again", async ({ page }) => {
  await setUpAccount(page);
  await createLegacyTrip(page);
  await page.goto("/trips");
  await page.getByRole("button", { name: "New trip" }).click();
  const form = page.getByRole("dialog", { name: "Where are you going?" });
  await form.getByLabel("Trip name").fill("Pune");
  await expect(form.getByRole("radio", { name: "Safe to spend" })).toHaveAttribute("aria-checked", "true");
  await form.getByRole("button", { name: "Add trip" }).click();
  await expect(form.getByRole("alert")).toHaveText("Set a limit for the trip.");
  await form.getByLabel("Trip limit").fill("5000");
  await form.getByRole("button", { name: "Add trip" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Pune added" })).toBeVisible();
  await expect(page.getByTestId("trip-hero")).toContainText("₹0 of ₹5,000 · trip limit, from safe to spend");

  // Over the limit: the warning says so, and the Dashboard tile too.
  await page.getByRole("button", { name: "Add expense" }).click();
  const ex = page.getByRole("dialog", { name: "Add expense" });
  await ex.getByLabel("Amount").fill("6000");
  await ex.getByRole("radio", { name: "Stay" }).click();
  await ex.getByLabel("Note").fill("Hotel");
  await ex.getByRole("button", { name: "Add ₹6,000" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Added ₹6,000 to Pune" })).toBeVisible();
  await expect(page.getByTestId("trip-hero")).toContainText("₹1,000 over the trip limit.");

  // Off the trip and back again with Add a booking.
  await page.getByRole("button", { name: "Remove Hotel from the trip" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Removed Hotel from Pune" })).toBeVisible();
  await expect(page.getByText("Nothing logged during the trip yet.")).toBeVisible();
  await page.getByRole("button", { name: "Add a booking" }).click();
  const pick = page.getByRole("dialog", { name: "Add a booking" });
  await pick.getByTestId("bookable").filter({ hasText: "Hotel" }).getByRole("button", { name: "Add" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Added Hotel to Pune" })).toBeVisible();
  await pick.getByRole("button", { name: "Done" }).click();
  await expect(pick).toHaveCount(0);
  await expect(page.getByTestId("trip-row")).toContainText("Hotel");

  // With the open-trips notice on top, the From calendar fits neither above nor below: it opens
  // below and the dialog scrolls so it shows whole.
  await page.getByRole("button", { name: "New trip" }).click();
  const next = page.getByRole("dialog", { name: "Where are you going?" });
  await expect(next).toContainText("This trip becomes active on its start date. Its dates can’t overlap with Pune (");
  await next
    .getByRole("button", { name: /^Choose date/ })
    .first()
    .click();
  const cal = next.getByRole("dialog").first();
  await expect(cal).toBeVisible();
  await expect
    .poll(() =>
      cal.evaluate((pop) => {
        let box = pop.parentElement;
        while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
        const p = pop.getBoundingClientRect(),
          b = box!.getBoundingClientRect();
        return p.top >= b.top - 1 && p.bottom <= b.bottom + 1;
      }),
    )
    .toBe(true);
  await page.keyboard.press("Escape");

  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/trips$/);
  await expect(page.getByTestId("trip-hero")).toContainText("Pune");
  await show(page, "Home");
  const tile = page.getByRole("region", { name: /^Trip · Pune/ });
  await expect(tile).toContainText("₹6,000");
  await expect(tile).toContainText("₹1,000 over the trip limit");

  const hotel = page.locator("#ledger-body").getByRole("button", { name: /^Edit Hotel/ });
  const chips = page.getByRole("group", { name: "Filter Ledger entries" });
  await expect(hotel).toContainText("Trip · Pune");
  await chips.getByRole("button", { name: /^Trip expenses/ }).click();
  await expect(page).toHaveURL(/method=trip/);
  await expect(hotel).toBeVisible();
  await chips.getByRole("button", { name: "Hide trip expenses" }).click();
  await expect(hotel).toHaveCount(0);
  await page.reload();
  await expect(chips.getByRole("button", { name: "Hide trip expenses" })).toHaveAttribute("aria-pressed", "true");
  await expect(hotel).toHaveCount(0);
  await chips.getByRole("button", { name: "All" }).click();
  await expect(hotel).toBeVisible();
});

// Handoff §7 "Multiple trips and auto-activation": trips planned ahead stay upcoming until their
// start day, open trips can't overlap, and an upcoming one can be cancelled (and undone).
test("trips: plan trips ahead, switch between them, cancel one and undo", async ({ page }) => {
  const email = await setUpAccount(page);
  const day = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return d.toLocaleDateString("en-CA");
  };
  const { admin, userId } = await asAdmin(email);
  const seed = (name: string, from: number, to: number) => ({
    user_id: userId,
    name,
    start_date: day(from),
    end_date: day(to),
    pre_from: day(from - 30),
    fund: "safe",
    trip_limit: 800000,
  });
  const { error } = await admin.from("trips").insert([seed("Pune", 0, 2), seed("Goa", 10, 14)]);
  expect(error).toBeNull();

  await page.goto("/trips");
  const nav = page.getByRole("navigation", { name: "Your trips" });
  await expect(nav.getByRole("button", { name: /^All trips/ })).toContainText("2 trips");
  const chips = nav.getByRole("button", { name: /^(Pune|Goa)/ });
  await expect(chips).toHaveCount(2);
  await expect(chips.nth(0)).toHaveAttribute("aria-current", "true");
  await expect(chips.nth(0)).toContainText("Active now");
  await expect(chips.nth(1)).toContainText("in 10 days");

  // The upcoming one: a note instead of figures for days, and Cancel trip instead of End trip.
  await chips.nth(1).click();
  await expect(chips.nth(1)).toHaveAttribute("aria-current", "true");
  const hero = page.getByTestId("trip-hero");
  await expect(hero).toContainText("Goa");
  await expect(page.getByTestId("trip-upcoming")).toContainText("Expenses during Pune still go to that trip.");
  await expect(page.getByRole("button", { name: "End trip" })).toHaveCount(0);

  // A booking for it, dated today (inside its booking window).
  await page.getByRole("button", { name: "Add expense" }).click();
  const ex = page.getByRole("dialog", { name: "Add expense" });
  await ex.getByLabel("Amount").fill("3000");
  await ex.getByRole("radio", { name: "Travel" }).click();
  await ex.getByLabel("Note").fill("Flight");
  await ex.getByRole("button", { name: "Add ₹3,000" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Added ₹3,000 to Goa" })).toBeVisible();

  // Cancel: the trip goes and its booking is regular spending again; Undo brings both back.
  await page.getByRole("button", { name: "Cancel trip" }).click();
  const toast = page
    .getByRole("status")
    .filter({ hasText: "Goa cancelled · 1 booking moved back to regular spending" });
  await expect(toast).toBeVisible();
  await expect(chips).toHaveCount(1);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(chips).toHaveCount(2);
  await chips.nth(1).click();
  await expect(page.getByText("Flight").first()).toBeVisible();

  // Switching trips mounts the trip's bar afresh, so it fills in again from empty.
  await page.evaluate(() => (document.documentElement.dataset.motion = "full"));
  await chips.nth(0).click();
  await chips.nth(1).click();
  await expect
    .poll(() =>
      hero
        .locator("[data-grow]")
        .first()
        .evaluate((el) =>
          el.getAnimations().some((a) => (a.effect as KeyframeEffect).getKeyframes()[0].width === "0px"),
        ),
    )
    .toBe(true);
  await page.evaluate(() => (document.documentElement.dataset.motion = "reduce"));

  // Dates over another open trip are refused.
  await page.getByRole("button", { name: "New trip" }).click();
  const form = page.getByRole("dialog", { name: "Where are you going?" });
  await expect(form).toContainText("Its dates can’t overlap with Pune (");
  await form.getByLabel("Trip name").fill("Delhi");
  await form.getByLabel("Trip limit").fill("1000");
  await form.getByRole("button", { name: "Add trip" }).click();
  await expect(form.getByRole("alert")).toContainText("These dates overlap with Pune (");

  // The Dashboard tile shows the active one and counts the planned one.
  await page.keyboard.press("Escape");
  await form.getByRole("button", { name: "Discard", exact: true }).click();
  await show(page, "Home");
  await expect(page.getByRole("region", { name: /^Trip · Pune · day 1 of 3 · \+1 planned/ })).toBeVisible();
});

// Handoff §8–§10: someone else paid; only your share counts, and Pay back settles it (rounded down,
// the rest let go).
test("trips: someone else paid, then pay them back (rounded, then past it); Reports leaves trips out", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await setUpAccount(page);
  await createLegacyTrip(page);
  await page.goto("/trips");
  await page.getByRole("button", { name: "New trip" }).click();
  const form = page.getByRole("dialog", { name: "Where are you going?" });
  await form.getByLabel("Trip name").fill("Pune");
  await form.getByLabel("Trip limit").fill("5000");
  await form.getByRole("button", { name: "Add trip" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Pune added" })).toBeVisible();

  await page.getByRole("button", { name: "Add expense" }).click();
  const ex = page.getByRole("dialog", { name: "Add expense" });
  await ex.getByLabel("Amount").fill("2000");
  await ex.getByRole("radio", { name: "Stay" }).click();
  await ex.getByLabel("Note").fill("Hostel");
  await ex.getByRole("radio", { name: "Someone else paid" }).click();
  await ex.getByLabel("Add a person").fill("Kabir");
  await ex.getByRole("button", { name: "Add", exact: true }).click();
  await expect(ex).toContainText("You owe Kabir ₹1,000.");
  await ex.getByRole("button", { name: "Add ₹2,000" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Added ₹1,000 to Pune · you owe Kabir ₹1,000" }),
  ).toBeVisible();
  await expect(page.getByTestId("trip-hero")).toContainText("₹1,000 of ₹5,000");

  const owe = page.getByTestId("owe-row").filter({ hasText: "Kabir" });
  await expect(owe).toContainText("₹1,000 to pay");
  await owe.getByRole("button", { name: "Pay back" }).click();
  const pay = page.getByRole("dialog", { name: "Record reimbursement" });
  await expect(pay.getByLabel("Amount you paid")).toHaveValue("1,000");
  // Rounded down: Kabir lets the other ₹10 go, so your share is what you paid.
  await pay.getByLabel("Amount you paid").fill("990");
  await pay.getByRole("switch", { name: "Kabir let the other ₹10 go" }).click();
  await pay.getByRole("button", { name: "Record ₹990 paid" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Paid Kabir ₹990 · all square · ₹10 rounded off" }),
  ).toBeVisible();
  await expect(page.getByTestId("owe-row").filter({ hasText: "Kabir" })).toContainText("Paid back");
  await expect(page.getByTestId("trip-hero")).toContainText("₹990 of ₹5,000");

  // Paid past what you owe: Kabir owes the extra back, then pays it.
  await page.getByRole("button", { name: "Add expense" }).click();
  const cab = page.getByRole("dialog", { name: "Add expense" });
  await cab.getByLabel("Amount").fill("600");
  await cab.getByRole("radio", { name: "Stay" }).click();
  await cab.getByLabel("Note").fill("Cab");
  await cab.getByRole("radio", { name: "Someone else paid" }).click();
  await cab.getByLabel("Add a person").fill("Kabir");
  await cab.getByRole("button", { name: "Add", exact: true }).click();
  await cab.getByRole("button", { name: "Add ₹600" }).click();
  await expect(page.getByRole("status").filter({ hasText: "you owe Kabir ₹300" })).toBeVisible();
  await page.getByTestId("owe-row").filter({ hasText: "Kabir" }).getByRole("button", { name: "Pay back" }).click();
  const more = page.getByRole("dialog", { name: "Record reimbursement" });
  await expect(more.getByLabel("Amount you paid")).toHaveValue("300");
  await more.getByLabel("Amount you paid").fill("500");
  await expect(more).toContainText("Kabir will owe you ₹200.");
  await more.getByRole("button", { name: "Record ₹500 paid" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Paid Kabir ₹500 · all square · Kabir owes you ₹200 back" }),
  ).toBeVisible();
  const kabir = page.getByTestId("owed-row").filter({ hasText: "Kabir" });
  await expect(kabir).toContainText("₹200 to go");
  await kabir.getByRole("button", { name: "Record payment" }).click();
  const back = page.getByRole("dialog", { name: "Record reimbursement" });
  await expect(back.getByLabel("Amount received")).toHaveValue("200");
  await back.getByRole("button", { name: "Record ₹200" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Kabir is settled" })).toBeVisible();
  await expect(page.getByTestId("trip-hero")).toContainText("₹1,290 of ₹5,000");

  await page.goto("/reports");
  await expect(page.getByRole("switch", { name: "Include trips" })).toHaveAttribute("aria-checked", "false");
});
