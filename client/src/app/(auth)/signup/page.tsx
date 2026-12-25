import { googleSignupCredentials } from "@/utils/googleSignup";
import SignupForm from "./SignupForm";

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <SignupForm
      showGoogle={process.env.NEXT_PUBLIC_GOOGLE_AUTH === "1"}
      googleReady={Boolean(googleSignupCredentials())}
      googleFailed={error === "google_signup_failed"}
    />
  );
}
