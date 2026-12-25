"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { authErrorFor, isValidEmail } from "@/lib/auth.mjs";
import { POLICY_VERSION, TERMS_VERSION } from "@/lib/policy.mjs";
import { setMeasurementChoice } from "@/lib/siteMeasurement.mjs";
import {
  AuthAlert,
  AuthHeading,
  ConfirmPasswordField,
  Field,
  PasswordField,
  SubmitButton,
  SwitchLine,
  type AuthError,
} from "@/components/auth/AuthParts";

function AgeOption({ checked, onChange, children }: { checked: boolean; onChange: () => void; children: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-full border border-line-2 bg-tile px-3.5 py-2 text-sm leading-5 hover:border-ink-2 has-checked:border-lime has-checked:bg-lime-soft">
      <span className="relative grid size-5 flex-none place-items-center">
        <input
          type="radio"
          name="age"
          checked={checked}
          onChange={onChange}
          className="peer size-5 cursor-pointer appearance-none rounded-full border border-ink-2 bg-tile checked:border-lime focus-visible:ring-2 focus-visible:ring-lime focus-visible:ring-offset-2 focus-visible:ring-offset-bg forced-colors:appearance-auto"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute hidden size-2.5 rounded-full bg-lime peer-checked:block forced-colors:!hidden"
        />
      </span>
      <span>{children}</span>
    </label>
  );
}

export default function SignupPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<AuthError | null>(null);
  const [age, setAge] = useState<"" | "adult" | "child">("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || age !== "adult") return;
    if (!isValidEmail(email)) return setError({ message: "Enter a valid email address." });
    if (password.length < 6) return setError({ message: "Use at least 6 characters for your password." });
    if (password !== confirm) return setError({ message: "The two passwords don’t match." });
    if (!acceptedTerms) return setError({ message: "Accept the terms to create your account." });
    setError(null);
    setBusy("Creating account…");
    const { data, error } = await createClient().auth.signUp({
      email: email.trim(),
      password,
      // handle_new_user records the policy version agreed to below.
      options: {
        emailRedirectTo: `${window.location.origin}/auth/confirm?next=/dashboard`,
        data: { adult_declared: true, policy_version: POLICY_VERSION, terms_version: TERMS_VERSION },
      },
    });
    if (error) {
      setBusy(null);
      return setError(authErrorFor(error));
    }
    // Signed in straight away when email confirmation is off; otherwise confirm first.
    if (data.session) {
      router.push("/dashboard");
      router.refresh();
    } else {
      router.push(`/verify?email=${encodeURIComponent(email.trim())}`);
    }
  };

  return (
    <>
      <AuthHeading eyebrow="Create account" title="Pay yourself" em="first.">
        Takes a minute. Your first cycle starts today.
      </AuthHeading>
      {error && <AuthAlert error={error} />}
      <fieldset className="flex flex-wrap gap-2">
        <legend className="mb-2 text-sm font-semibold">Are you 18 or older?</legend>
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
          Accounts for people under 18 aren’t available yet. They’ll require a verified parent or guardian.
        </p>
      )}
      {age === "adult" && (
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <Field
            label="Email"
            id="signup-email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <PasswordField
            id="signup-password"
            value={password}
            onChange={setPassword}
            show={showPw}
            onToggle={() => setShowPw((s) => !s)}
            autoComplete="new-password"
            placeholder="At least 6 characters"
            strength
          />
          <ConfirmPasswordField
            id="signup-confirm-password"
            value={confirm}
            password={password}
            onChange={setConfirm}
            show={showPw}
          />
          <label className="flex cursor-pointer items-center gap-3 text-sm leading-5">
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
          <p className="m-0 text-[13px] text-pretty text-muted">
            We use your email to create and secure your account and store budget entries you choose to add. The{" "}
            <Link href="/privacy" className="underline underline-offset-2">
              Privacy policy
            </Link>{" "}
            explains what we store, how to exercise your rights and how to make a complaint.
          </p>
          <SubmitButton id="signup-submit-btn" busy={busy} label="Create account" />
        </form>
      )}
      <SwitchLine text="Already have an account?" href="/login" link="Sign in" />
    </>
  );
}
