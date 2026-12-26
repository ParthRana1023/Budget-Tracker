import { googleSignupCredentials } from "@/utils/googleSignup";
import SignupForm from "./SignupForm";

const googleSignupErrors = new Map([
  ["google_signup_cancelled", "Google signup was cancelled. You can try again or sign up with email."],
  ["google_signup_expired", "Your Google signup session expired. Start again from this page in the same browser."],
  ["google_signup_unavailable", "Google signup is temporarily unavailable. You can still sign up with email."],
  ["google_signup_failed", "We couldn’t finish creating your account with Google. Try again or sign up with email."],
]);

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <SignupForm
      showGoogle={process.env.NEXT_PUBLIC_GOOGLE_AUTH === "1"}
      googleReady={Boolean(googleSignupCredentials())}
      googleError={error ? googleSignupErrors.get(error) : undefined}
    />
  );
}
