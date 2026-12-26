"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { authErrorFor, isValidEmail } from "@/lib/auth.mjs";
import { setMeasurementChoice } from "@/lib/siteMeasurement.mjs";
import Dialog from "@/components/ui/Dialog";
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

function AgeOption({ checked, onChange, children }: { checked: boolean; onChange: () => void; children: string }) {
  return (
    <label className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-full border border-line-2 bg-tile px-2.5 py-1.5 text-sm leading-4 hover:border-ink-2 has-checked:border-lime has-checked:bg-lime-soft">
      <span className="relative grid size-4 flex-none place-items-center">
        <input
          type="radio"
          name="age"
          checked={checked}
          onChange={onChange}
          className="peer size-4 cursor-pointer appearance-none rounded-full border border-ink-2 bg-tile checked:border-lime focus-visible:ring-2 focus-visible:ring-lime focus-visible:ring-offset-2 focus-visible:ring-offset-bg forced-colors:appearance-auto"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute hidden size-2 rounded-full bg-lime peer-checked:block forced-colors:!hidden"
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
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<AuthError | null>(googleError ? { message: googleError } : null);
  const [age, setAge] = useState<"" | "adult" | "child">("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [confirmGoogle, setConfirmGoogle] = useState(false);
  const [openingGoogle, setOpeningGoogle] = useState(false);
  const [googleSignupError, setGoogleSignupError] = useState<string | null>(null);

  const startGoogleSignup = async () => {
    if (!confirmGoogle || !googleReady || age === "child" || openingGoogle || busy) return;
    setOpeningGoogle(true);
    setGoogleSignupError(null);
    const unavailable = "Couldn’t open Google signup. Try again or sign up with email.";
    try {
      const response = await fetch("/auth/google-signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adultDeclared: true, acceptedTerms: true }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.url) throw new Error(result?.error || unavailable);
      window.location.assign(result.url);
    } catch (error) {
      setOpeningGoogle(false);
      setGoogleSignupError(error instanceof Error ? error.message : unavailable);
    }
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || openingGoogle || age !== "adult") return;
    if (!isValidEmail(email)) return setError({ message: "Enter a valid email address." });
    if (password.length < 6) return setError({ message: "Use at least 6 characters for your password." });
    if (password !== confirm) return setError({ message: "The two passwords don’t match." });
    if (!acceptedTerms) return setError({ message: "Accept the terms to create your account." });
    setError(null);
    setBusy("Creating account…");
    try {
      const response = await fetch("/api/auth/sign-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, adultDeclared: true, acceptedTerms: true }),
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
      onSignup={() => {
        setError(null);
        setGoogleSignupError(null);
        setConfirmGoogle(true);
      }}
      onError={setError}
      disabled={Boolean(googleHint) || Boolean(busy) || openingGoogle}
      describedBy={googleHint ? "google-signup-hint" : undefined}
    />
  );

  return (
    <>
      <AuthHeading title="Create your" em="account." />
      {error && <AuthAlert error={error} />}
      <fieldset disabled={openingGoogle} className="grid min-w-0 grid-cols-[1.2fr_1fr] gap-2">
        <legend className="mb-1 text-sm font-semibold">Are you 18 or older?</legend>
        <AgeOption checked={age === "adult"} onChange={() => setAge("adult")}>
          Yes, I’m 18 or older
        </AgeOption>
        <AgeOption
          checked={age === "child"}
          onChange={() => {
            setAge("child");
            setEmail("");
            setPassword("");
            setConfirm("");
            setAcceptedTerms(false);
            setMeasurementChoice(false);
            setError(null);
          }}
        >
          I’m under 18
        </AgeOption>
      </fieldset>
      {age === "child" && (
        <p role="status" className="text-sm text-ink-2">
          Supervised teen signup isn’t open yet. It will require a verified parent or guardian.
        </p>
      )}
      {age === "adult" && (
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2 sm:[@media(min-height:641px)]:gap-3">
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
          <label className="flex min-h-6 cursor-pointer items-center gap-2 text-sm leading-5">
            <span className="relative grid size-5 flex-none place-items-center">
              <input
                type="checkbox"
                className="peer size-5 cursor-pointer appearance-none rounded-[5px] border border-line-2 bg-tile checked:border-lime checked:bg-lime focus-visible:ring-2 focus-visible:ring-lime focus-visible:ring-offset-2 focus-visible:ring-offset-bg forced-colors:appearance-auto"
                checked={acceptedTerms}
                onChange={(event) => setAcceptedTerms(event.target.checked)}
              />
              <Check
                size={14}
                strokeWidth={3}
                aria-hidden
                className="pointer-events-none absolute hidden text-lime-ink peer-checked:block forced-colors:!hidden"
              />
            </span>
            <span>
              I agree to the{" "}
              <Link href="/terms" className="underline underline-offset-2">
                Terms of service
              </Link>
              .
            </span>
          </label>
          <p className="m-0 text-[13px] leading-snug text-muted">
            We store your email and the budget entries you add. See our{" "}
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
      )}
      {showGoogle && age === "" && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-3 text-xs text-muted">
            <span aria-hidden="true" className="h-px flex-1 bg-line-2" />
            <span>or</span>
            <span aria-hidden="true" className="h-px flex-1 bg-line-2" />
          </div>
          {googleButton}
          {googleHint && (
            <p id="google-signup-hint" className="m-0 text-[13px] leading-snug text-ink-2">
              {googleHint}
            </p>
          )}
        </div>
      )}
      <SwitchLine text="Already have an account?" href="/login" link="Sign in" />
      <Dialog
        open={confirmGoogle}
        onClose={() => {
          if (!openingGoogle) setConfirmGoogle(false);
        }}
        size="sm"
        eyebrow="Google signup"
        title="Before you continue"
        submitLabel="Agree and continue"
        cancelLabel="Cancel"
        hint=""
        busy={openingGoogle}
        error={googleSignupError}
        onSubmit={startGoogleSignup}
      >
        <p className="m-0 text-sm leading-relaxed text-ink-2">
          By continuing, you confirm you’re 18 or older and agree to SaveFirst’s{" "}
          <Link href="/terms" target="_blank" className="underline underline-offset-2">
            Terms of service
          </Link>
          . See our{" "}
          <Link href="/privacy" target="_blank" className="underline underline-offset-2">
            Privacy policy
          </Link>
          .
        </p>
      </Dialog>
    </>
  );
}
