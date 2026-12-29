import { test, expect } from "@playwright/test";

test.describe("Authentication and Landing Flow", () => {
  test("signup and sign-in fit the viewport at normal text size", async ({ page }) => {
    for (const viewport of [
      { width: 320, height: 568 },
      { width: 1024, height: 600 },
      { width: 1280, height: 720 },
    ]) {
      await page.setViewportSize(viewport);
      const fits = () =>
        page.evaluate(async () => {
          await document.fonts.ready;
          const { scrollHeight, scrollWidth } = document.documentElement;
          return scrollHeight <= innerHeight + 1 && scrollWidth <= innerWidth + 1;
        });

      await page.goto("/signup");
      await page.locator("#signup-password").fill("ExamplePass123!");
      await page.locator("#signup-confirm-password").fill("ExamplePass123!");
      await expect(page.locator("#signup-submit-btn")).toBeInViewport();
      await expect.poll(fits).toBe(true);

      await page.goto("/login");
      await expect(page.locator("#login-submit-btn")).toBeInViewport();
      await expect.poll(fits).toBe(true);
      await page.getByRole("tab", { name: "Email link" }).click();
      await expect.poll(fits).toBe(true);
    }
  });

  test("landing page renders hero and navigation links", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: /Know what’s safe to spend/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "Bank message setup" })).toHaveAttribute("href", "/help/bank-messages");
    await expect(page.getByRole("heading", { name: "Month over month" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Get started" })).toHaveAttribute("href", "/signup");
    await expect(page.getByRole("link", { name: "Sign in" }).first()).toHaveAttribute("href", "/login");
    // FAQ accordion: the first answer is open, another opens on click.
    await page.getByRole("button", { name: "Is it free?" }).click();
    await expect(page.getByRole("button", { name: "Is it free?" })).toHaveAttribute("aria-expanded", "true");
  });

  test("login page defaults to password login", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: /Sign in to SaveFirst/ })).toBeVisible();
    await expect(page.locator("#email")).toBeVisible();
    await expect(page.locator("#password")).toBeVisible();
    await expect(page.locator("#login-submit-btn")).toHaveText("Sign in");
    await expect(page.getByRole("link", { name: "Forgot password?" })).toHaveAttribute("href", "/forgot-password");
  });

  test("landing, signup and sign-in show the same Safe to spend example", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });

    for (const route of ["/", "/signup", "/login"]) {
      await page.goto(route);
      await expect(page.getByText("Example · Safe to spend this cycle")).toBeVisible();
      await expect(page.getByTestId("safe-to-spend")).toHaveText("₹13,938");
      await expect(page.getByText("in card debt carried over")).toContainText("₹21,045");
      await expect(page.locator('.rv-bar[style*="var(--debt)"]')).toBeVisible();
      const chart = page.getByTestId("week-chart");
      await expect(chart).toBeVisible();
      for (const series of [1, 2]) {
        const bars = chart.locator(`[data-bar]:nth-child(${series})`);
        await expect
          .poll(() =>
            bars.evaluateAll((elements) => elements.filter((bar) => bar.getBoundingClientRect().height > 4).length),
          )
          .toBeGreaterThan(1);
      }
      await expect(page.getByText("Income this cycle ₹1,42,500")).toBeVisible();
    }
  });

  test("the Safe to spend bar fills the landing, signup and sign-in previews", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const hydrationErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" && /hydrat/i.test(message.text())) hydrationErrors.push(message.text());
    });
    for (const route of ["/", "/signup", "/login"]) {
      await page.goto(route);
      const lastSegment = page.locator(".sf-example-budget-bar > .rv-bar").last();
      await expect(lastSegment).toBeVisible();
      await expect
        .poll(() =>
          lastSegment.evaluate((segment) => {
            const gap = segment.parentElement!.getBoundingClientRect().right - segment.getBoundingClientRect().right;
            return Math.abs(gap);
          }),
        )
        .toBeLessThan(1);
    }
    expect(hydrationErrors).toEqual([]);
  });

  test("the landing expense example completes without writing to an account", async ({ page }) => {
    await page.goto("/");
    const writes: string[] = [];
    await page.route(/\/rest\/v1\//, async (route) => {
      const request = route.request();
      if (["POST", "PATCH", "PUT", "DELETE"].includes(request.method())) {
        writes.push(new URL(request.url()).pathname);
        await route.abort();
        return;
      }
      await route.continue();
    });

    await page.getByRole("button", { name: "Try Log expense" }).click();
    const form = page.getByRole("dialog", { name: "Log expense" });
    const payee = form.getByRole("textbox", { name: "Payee" });
    await expect(payee).toHaveValue("Neighbourhood Market");
    await expect(form.getByRole("textbox", { name: "Note" })).toHaveValue("Weekend groceries");
    await payee.fill("Sunday grocer");
    await form.getByRole("button", { name: "Log ₹780", exact: true }).click();
    await expect(page.getByText("Example expense complete.")).toBeVisible();
    await expect(page.locator("#dashboard").getByText("Sunday grocer", { exact: true })).toBeVisible();
    await expect(form).toBeHidden();
    expect(writes).toEqual([]);
  });

  test("landing examples show a full spending week and populated report amounts", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && /hydration|script tag while rendering/i.test(message.text())) {
        errors.push(message.text());
      }
    });
    await page.addInitScript(() => localStorage.setItem("sf-theme-d", "light"));
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const destinations = ["dashboard", "reports", "trips", "investments", "debts", "people", "family", "recaps", "faq"];
    const sectionIds = await page
      .locator("section[id]")
      .evaluateAll((sections) => sections.map((section) => section.id));
    expect(sectionIds.filter((id) => destinations.includes(id))).toEqual(destinations);
    const bars = page.getByTestId("week-chart").locator("[data-bar]:nth-child(2)");
    await expect
      .poll(() => bars.evaluateAll((items) => items.filter((item) => item.getBoundingClientRect().height > 4).length))
      .toBe(7);
    const colors = await bars.evaluateAll((items) => items.map((item) => (item as HTMLElement).style.background));
    expect(new Set(colors)).toEqual(new Set(["var(--savings)", "var(--warn)", "var(--spent)"]));
    await expect(page.getByTestId("run-band")).toBeAttached();
    const amounts = page.locator("[data-month-column] dd");
    await expect(amounts.first()).toBeVisible();
    for (const amount of await amounts.allTextContents()) {
      expect(amount).toMatch(/^₹[1-9]/);
    }
    const hero = page.getByText("Example · Safe to spend this cycle").locator("xpath=../..");
    const reports = page.locator("#reports");
    const currentMonth = reports.locator("[data-month-column]").last();
    for (const label of ["Savings", "Invested", "Bills", "Debt", "Spent", "Income"]) {
      const amount = await currentMonth
        .locator("dt")
        .filter({ hasText: new RegExp(`^${label}$`) })
        .locator("xpath=following-sibling::dd")
        .innerText();
      await expect(hero).toContainText(`${label === "Income" ? "Income this cycle" : label} ${amount}`);
    }
    const safeToSpend = await hero.getByTestId("safe-to-spend").innerText();
    await expect(reports.getByText(`${safeToSpend} safe to spend this cycle.`, { exact: true })).toBeVisible();
    await expect(page.locator("#trips").getByRole("heading", { name: "Weekend in Jaipur" })).toBeVisible();
    await expect(page.locator("#family").getByText("Demo household", { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("login page switches to the email link mode", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("tab", { name: "Email link" }).click();
    await expect(page.locator("#email")).toBeVisible();
    await expect(page.locator("#password")).toHaveCount(0);
    await expect(page.locator("#login-submit-btn")).toHaveText("Email me a sign-in link");
  });

  test("login validates before calling the server", async ({ page }) => {
    await page.goto("/login");
    await page.click("#login-submit-btn");
    await expect(page.getByRole("alert").filter({ hasText: "Enter the email you signed up with." })).toBeVisible();
    await page.fill("#email", "someone@example.com");
    await page.click("#login-submit-btn");
    await expect(page.getByRole("alert").filter({ hasText: "Enter your password." })).toBeVisible();
  });

  test("navigation to signup page works and form elements exist", async ({ page }) => {
    await page.goto("/signup");
    await expect(page.getByRole("heading", { name: /Create your account/ })).toBeVisible();
    await expect(page.getByLabel("First name")).toHaveAttribute("autocomplete", "given-name");
    await expect(page.getByLabel("Last name")).toHaveAttribute("autocomplete", "family-name");
    await expect(page.getByRole("checkbox", { name: "I’m 18 or older", exact: true })).not.toBeChecked();
    await expect(page.locator("#signup-email")).toBeVisible();
    await expect(page.locator("#signup-password")).toBeVisible();
    await expect(page.locator("#signup-confirm-password")).toBeVisible();
    await expect(page.locator("#signup-submit-btn")).toBeVisible();
    await page.fill("#signup-password", "Abcdefghij1!");
    await expect(page.getByText("Strong")).toBeVisible();
  });

  test("forgot password, verify and the Google flag", async ({ page }) => {
    await page.goto("/forgot-password");
    await expect(page.getByRole("heading", { name: /Forgot it\? Happens\./ })).toBeVisible();
    await page.goto("/verify?email=someone%40example.com");
    await expect(page.getByText("someone@example.com")).toBeVisible();
    await expect(page.getByRole("button", { name: /Resend in 0:/ })).toBeDisabled();
    // Hidden until NEXT_PUBLIC_GOOGLE_AUTH=1 (the provider has to be set up in Supabase first).
    if (process.env.NEXT_PUBLIC_GOOGLE_AUTH !== "1") {
      await page.goto("/login");
      await expect(page.getByRole("button", { name: "Continue with Google" })).toHaveCount(0);
    } else {
      await page.goto("/signup");
      const google = page.getByRole("button", { name: "Sign up with Google" });
      await expect(google).toBeVisible();
      if (await page.getByText("Google signup is unavailable. Use email instead.").isVisible()) {
        await expect(google).toBeDisabled();
      } else {
        const starts: unknown[] = [];
        await page.route("**/auth/google-signup", async (route) => {
          starts.push(route.request().postDataJSON());
          await route.fulfill({ status: 503, json: { error: "Google is temporarily unavailable." } });
        });
        await expect(google).toBeEnabled();
        await google.click();
        await expect(page.getByRole("alert").filter({ hasText: "Confirm that you’re 18 or older" })).toBeVisible();
        expect(starts).toEqual([]);

        await page.getByRole("checkbox", { name: "I’m 18 or older", exact: true }).check();
        await google.click();
        await expect(page.getByRole("alert").filter({ hasText: "Accept the terms" })).toBeVisible();
        expect(starts).toEqual([]);

        await page.getByRole("checkbox", { name: /I agree to the Terms of service/ }).check();
        await google.click();
        await expect(page.getByRole("alert").filter({ hasText: "Enter your first and last name" })).toBeVisible();
        expect(starts).toEqual([]);

        await page.getByLabel("First name").fill("Asha");
        await page.getByLabel("Last name").fill("Rao");
        await google.click();
        await expect(page.getByRole("alert").filter({ hasText: "Google is temporarily unavailable." })).toBeVisible();
        expect(starts).toEqual([{ firstName: "Asha", lastName: "Rao", adultDeclared: true, acceptedTerms: true }]);
      }
    }
  });

  test("site measurement remains a separate choice outside signup", async ({ page, context }) => {
    await page.goto("/signup");
    await page.getByRole("checkbox", { name: "I’m 18 or older", exact: true }).check();
    const storedChoice = () => page.evaluate(() => sessionStorage.getItem("sf-site-measurement"));
    await expect(page.getByRole("checkbox")).toHaveCount(2);
    await expect(page.getByRole("checkbox", { name: /I agree to the Terms of service/ })).not.toBeChecked();
    expect(await storedChoice()).toBeNull();

    await page.goto("/cookies");
    await page.getByRole("button", { name: "I’m 18 or older and allow site measurement" }).click();
    expect(await storedChoice()).toMatch(/^v1\.\d{13}$/);
    await page.goto("/signup");
    await expect(page.getByRole("checkbox", { name: "I’m 18 or older", exact: true })).not.toBeChecked();
    expect(await storedChoice()).toMatch(/^v1\.\d{13}$/);
    await context.clearCookies({ name: "sf_consent" });
    await page.goto("/");
    const banner = page.getByRole("region", { name: "Cookies and storage" });
    await banner.getByRole("button", { name: "Customize" }).click();
    const measurement = banner.getByRole("switch", { name: "Site measurement (18+)" });
    await expect(measurement).toHaveAttribute("aria-checked", "true");
    await measurement.click();
    await banner.getByRole("button", { name: "Save choices" }).click();
    expect(await storedChoice()).toBeNull();
  });

  test("email signup requires both acknowledgements before calling the server", async ({ page }) => {
    const signups: unknown[] = [];
    await page.route("**/api/auth/sign-up", async (route) => {
      signups.push(route.request().postDataJSON());
      await route.fulfill({ json: { signedIn: false } });
    });
    await page.goto("/signup");
    await page.locator("#signup-email").fill("adult@example.com");
    await page.locator("#signup-password").fill("ExamplePass123!");
    await page.locator("#signup-confirm-password").fill("ExamplePass123!");

    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Confirm that you’re 18 or older" })).toBeVisible();
    expect(signups).toEqual([]);

    await page.getByRole("checkbox", { name: "I’m 18 or older", exact: true }).check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Accept the terms" })).toBeVisible();
    expect(signups).toEqual([]);

    await page.getByRole("checkbox", { name: /I agree to the Terms of service/ }).check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Enter your first and last name" })).toBeVisible();
    expect(signups).toEqual([]);

    await page.getByLabel("First name").fill("Asha");
    await page.getByLabel("Last name").fill("Rao");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/verify\?email=adult%40example\.com$/);
    expect(signups).toEqual([
      {
        firstName: "Asha",
        lastName: "Rao",
        email: "adult@example.com",
        password: "ExamplePass123!",
        adultDeclared: true,
        acceptedTerms: true,
      },
    ]);
  });

  test("signup checks the two passwords match before calling the server", async ({ page }) => {
    await page.goto("/signup");
    await page.getByRole("checkbox", { name: "I’m 18 or older", exact: true }).check();
    await page.fill("#signup-email", "testuser@example.com");
    await page.fill("#signup-password", "password123");
    await page.fill("#signup-confirm-password", "passwordXYZ");
    await expect(page.getByText("Doesn’t match yet")).toBeVisible();
    await page.click("#signup-submit-btn");
    await expect(page.getByRole("alert").filter({ hasText: "The two passwords don’t match." })).toBeVisible();
  });

  test("expired or invalid confirmation link redirects to login with message", async ({ page }) => {
    await page.goto("/auth/confirm?token_hash=invalid&type=signup");
    await expect(page).toHaveURL(/\/login\?error=link_expired$/);
    await expect(
      page.getByRole("alert").filter({ hasText: "Email verification link has expired or is invalid." }),
    ).toBeVisible();
  });
});
