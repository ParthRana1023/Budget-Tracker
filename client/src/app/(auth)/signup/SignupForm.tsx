"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { authErrorFor, isValidEmail, signupDisplayName, SIGNUP_NAME_ERROR } from "@/lib/auth.mjs";
import {
  AuthAlert,
  AuthHeading,
  ConfirmPasswordField,
  Field,
  GoogleButton,
  PasswordField,
  SubmitButton,
  SwitchLine,
  type AuthError,
} from "@/components/auth/AuthParts";

function SignupCheckbox({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex min-h-6 cursor-pointer items-center gap-2 text-sm leading-5">
      <span className="relative grid size-5 flex-none place-items-center">
        <input
          type="checkbox"
          className="peer size-5 cursor-pointer appearance-none rounded-[5px] border border-line-2 bg-tile checked:border-lime checked:bg-lime focus-visible:ring-2 focus-visible:ring-lime focus-visible:ring-offset-2 focus-visible:ring-offset-bg forced-colors:appearance-auto"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          required
        />
        <Check
          size={14}
          strokeWidth={3}
          aria-hidden
          className="pointer-events-none absolute hidden text-lime-ink peer-checked:block forced-colors:!hidden"
        />
      </span>
      <span>{children}</span>
    </label>
  );
}

export default function SignupForm({
  showGoogle,
  googleReady,
  googleError,
}: {
  showGoogle: boolean;
  googleReady: boolean;
  googleError?: string;
}) {
  const router = useRouter();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<AuthError | null>(googleError ? { message: googleError } : null);
  const [adultDeclared, setAdultDeclared] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [openingGoogle, setOpeningGoogle] = useState(false);

  const checkConsent = () => {
    if (adultDeclared && acceptedTerms) return true;
    setError({
      message: adultDeclared
        ? "Accept the terms to create your account."
        : "Confirm that you’re 18 or older to create your account.",
    });
    return false;
  };

  const startGoogleSignup = async () => {
    if (!googleReady || openingGoogle || busy || !checkConsent()) return;
    if (!signupDisplayName(firstName, lastName)) return setError({ message: SIGNUP_NAME_ERROR });
    setOpeningGoogle(true);
    setError(null);
    const unavailable = "Couldn’t open Google signup. Try again or sign up with email.";
    try {
      const response = await fetch("/auth/google-signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ firstName, lastName, adultDeclared, acceptedTerms }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.url) throw new Error(result?.error || unavailable);
      window.location.assign(result.url);
    } catch (error) {
      setOpeningGoogle(false);
      setError({ message: error instanceof Error ? error.message : unavailable });
    }
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || openingGoogle) return;
    if (!isValidEmail(email)) return setError({ message: "Enter a valid email address." });
    if (password.length < 6) return setError({ message: "Use at least 6 characters for your password." });
    if (password !== confirm) return setError({ message: "The two passwords don’t match." });
    if (!checkConsent()) return;
    if (!signupDisplayName(firstName, lastName)) return setError({ message: SIGNUP_NAME_ERROR });
    setError(null);
    setBusy("Creating account…");
    try {
      const response = await fetch("/api/auth/sign-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ firstName, lastName, email, password, adultDeclared, acceptedTerms }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || typeof result?.signedIn !== "boolean") {
        setBusy(null);
        return setError(authErrorFor(result?.error));
      }
      // Signed in straight away when email confirmation is off; otherwise confirm first.
      if (result.signedIn) {
        router.push("/dashboard");
        router.refresh();
      } else {
        router.push(`/verify?email=${encodeURIComponent(email.trim())}`);
      }
    } catch {
      setBusy(null);
      setError(authErrorFor({ status: 0 }));
    }
  };

  const googleHint = !googleReady ? "Google signup is unavailable. Use email instead." : null;
  const googleButton = showGoogle && (
    <GoogleButton
      onSignup={() => void startGoogleSignup()}
      onError={setError}
      disabled={Boolean(googleHint) || Boolean(busy) || openingGoogle}
      describedBy={googleHint ? "google-signup-hint" : undefined}
    />
  );

  return (
    <>
      <AuthHeading title="Create your" em="account." />
      {error && <AuthAlert error={error} />}
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2 sm:[@media(min-height:641px)]:gap-3">
        <div className="grid grid-cols-2 gap-2 sm:gap-3">
          <Field
            label="First name"
            id="signup-first-name"
            name="firstName"
            autoComplete="given-name"
            value={firstName}
            onChange={(event) => setFirstName(event.target.value)}
            required
          />
          <Field
            label="Last name"
            id="signup-last-name"
            name="lastName"
            autoComplete="family-name"
            value={lastName}
            onChange={(event) => setLastName(event.target.value)}
            required
          />
        </div>
        <Field
          label="Email"
          id="signup-email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <div className="grid grid-cols-2 gap-2 sm:gap-3">
          <PasswordField
            id="signup-password"
            value={password}
            onChange={setPassword}
            show={showPw}
            onToggle={() => setShowPw((s) => !s)}
            autoComplete="new-password"
            placeholder="6+ chars"
            strength
          />
          <ConfirmPasswordField
            id="signup-confirm-password"
            value={confirm}
            password={password}
            onChange={setConfirm}
            show={showPw}
          />
        </div>
        <SignupCheckbox checked={adultDeclared} onChange={setAdultDeclared}>
          I’m 18 or older
        </SignupCheckbox>
        <SignupCheckbox checked={acceptedTerms} onChange={setAcceptedTerms}>
          I agree to the{" "}
          <Link href="/terms" className="underline underline-offset-2">
            Terms of service
          </Link>
          .
        </SignupCheckbox>
        <p className="m-0 text-[13px] leading-snug text-muted">
          We store your name, email and the budget entries you add. See our{" "}
          <Link href="/privacy" className="underline underline-offset-2">
            Privacy policy
          </Link>
          .
        </p>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-stretch gap-2 [&>*:only-child]:col-span-2">
          <SubmitButton
            id="signup-submit-btn"
            busy={busy ?? (openingGoogle ? "Opening Google…" : null)}
            label="Create account"
          />
          {googleButton}
        </div>
        {showGoogle && googleHint && (
          <p id="google-signup-hint" className="m-0 text-[13px] leading-snug text-ink-2">
            {googleHint}
          </p>
        )}
      </form>
      <SwitchLine text="Already have an account?" href="/login" link="Sign in" />
    </>
  );
}
