import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isValidEmail } from "@/lib/auth.mjs";

export const GOOGLE_SIGNUP_PATH = "/auth/google-signup";
export const GOOGLE_SIGNUP_COOKIE = "sf-google-signup";
export const GOOGLE_SIGNUP_SECONDS = 600;

export function googleSignupCredentials() {
  const id = process.env.GOOGLE_SIGNUP_CLIENT_ID;
  const secret = process.env.GOOGLE_SIGNUP_CLIENT_SECRET;
  return process.env.NEXT_PUBLIC_GOOGLE_AUTH === "1" && id && secret && process.env.SUPABASE_SECRET_KEY
    ? { id, secret }
    : null;
}

export function makeGoogleSignup() {
  const random = () => randomBytes(32).toString("base64url");
  return { state: random(), verifier: random(), nonce: random() };
}

export function googleSignupState(cookie: string | undefined, state: string | null) {
  const [expected, verifier, nonce, encodedName, extra] = cookie?.split(".") ?? [];
  const valid = (value?: string | null): value is string => Boolean(value && /^[\w-]{43}$/.test(value));
  if (extra !== undefined || !valid(expected) || !valid(verifier) || !valid(nonce) || !valid(state)) return null;
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(state))) return null;
  if (encodedName !== undefined && !/^[\w-]{1,428}$/.test(encodedName)) return null;
  const displayName = encodedName ? Buffer.from(encodedName, "base64url").toString("utf8") : null;
  return { verifier, nonce, displayName };
}

export function googleSignupAuthorization(
  clientId: string,
  callback: URL,
  signup: ReturnType<typeof makeGoogleSignup>,
) {
  const google = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  google.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callback.href,
    response_type: "code",
    scope: "openid email profile",
    prompt: "select_account",
    state: signup.state,
    code_challenge: createHash("sha256").update(signup.verifier).digest("base64url"),
    code_challenge_method: "S256",
    nonce: googleNonce(signup.nonce),
  }).toString();
  return google;
}

function googleNonce(nonce: string) {
  return createHash("sha256").update(nonce).digest("hex");
}

/** Takes only the ID token returned directly by Google's TLS token endpoint.
 * Supabase independently verifies its signature and nonce before issuing a session.
 */
export function googleSignupIdentity(token: string, clientId: string, nonce: string) {
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    if (
      !["https://accounts.google.com", "accounts.google.com"].includes(claims.iss) ||
      claims.aud !== clientId ||
      (claims.azp !== undefined && claims.azp !== clientId) ||
      typeof claims.exp !== "number" ||
      claims.exp <= Date.now() / 1000 ||
      claims.nonce !== googleNonce(nonce) ||
      claims.email_verified !== true ||
      typeof claims.email !== "string" ||
      claims.email.length > 254 ||
      !isValidEmail(claims.email) ||
      typeof claims.sub !== "string" ||
      !/^[A-Za-z0-9_-]{1,255}$/.test(claims.sub)
    )
      return null;
    return { email: claims.email, subject: claims.sub };
  } catch {
    return null;
  }
}
