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
      await page.getByRole("radio", { name: /Yes, I’m 18 or older/ }).check();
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
    await expect(page.getByRole("link", { name: "Get started" })).toHaveAttribute("href", "/signup");
    await expect(page.getByRole("link", { name: "Sign in" }).first()).toHaveAttribute("href", "/login");
    // FAQ accordion: the first answer is open, another opens on click.
    await page.getByRole("button", { name: "Is it free?" }).click();
    await expect(page.getByRole("button", { name: "Is it free?" })).toHaveAttribute("aria-expanded", "true");
  });

  test("login page defaults to password login", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
    await expect(page.locator("#email")).toBeVisible();
    await expect(page.locator("#password")).toBeVisible();
    await expect(page.locator("#login-submit-btn")).toHaveText("Sign in");
    await expect(page.getByRole("link", { name: "Forgot password?" })).toHaveAttribute("href", "/forgot-password");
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
    await expect(page.getByRole("heading", { name: /Pay yourself first/ })).toBeVisible();
    await page.getByRole("radio", { name: /I’m under 18/ }).check();
    await expect(page.getByText(/require a verified parent or guardian/)).toBeVisible();
    await expect(page.locator("#signup-email")).toHaveCount(0);
    await page.getByRole("radio", { name: /Yes, I’m 18 or older/ }).check();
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
      await expect(google).toBeDisabled();
      await page.getByRole("radio", { name: /Yes, I’m 18 or older/ }).check();
      await expect(google).toBeVisible();
      await expect(google).toBeDisabled();
      await page.getByRole("radio", { name: /I’m under 18/ }).check();
      await expect(google).toHaveCount(0);
    }
  });

  test("site measurement remains a separate choice outside signup", async ({ page }) => {
    await page.goto("/signup");
    await page.getByRole("radio", { name: /Yes, I’m 18 or older/ }).check();
    const storedChoice = () => page.evaluate(() => sessionStorage.getItem("sf-site-measurement"));
    await expect(page.getByRole("checkbox")).toHaveCount(1);
    await expect(page.getByRole("checkbox", { name: /I agree to the Terms of service/ })).not.toBeChecked();
    expect(await storedChoice()).toBeNull();

    await page.goto("/cookies");
    await page.getByRole("button", { name: "I’m 18 or older and allow site measurement" }).click();
    expect(await storedChoice()).toMatch(/^v1\.\d{13}$/);
    await page.goto("/signup");
    await page.getByRole("radio", { name: /I’m under 18/ }).check();
    expect(await storedChoice()).toBeNull();

    await page.goto("/cookies");
    await page.getByRole("button", { name: "I’m 18 or older and allow site measurement" }).click();
    await page.goto("/");
    const banner = page.getByRole("region", { name: "Cookies and storage" });
    await banner.getByRole("button", { name: "Customize" }).click();
    const measurement = banner.getByRole("switch", { name: "Site measurement (18+)" });
    await expect(measurement).toHaveAttribute("aria-checked", "true");
    await measurement.click();
    await banner.getByRole("button", { name: "Save choices" }).click();
    expect(await storedChoice()).toBeNull();
  });

  test("signup checks the two passwords match before calling the server", async ({ page }) => {
    await page.goto("/signup");
    await page.getByRole("radio", { name: /Yes, I’m 18 or older/ }).check();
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
