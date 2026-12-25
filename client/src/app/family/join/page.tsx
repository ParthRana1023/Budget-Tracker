"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/utils/supabase/client";

export default function FamilyJoinPage() {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [signedOut, setSignedOut] = useState(false);

  async function respond(accept: boolean) {
    setBusy(true);
    setMessage("");
    setSignedOut(false);
    try {
      const token = location.hash.slice(1);
      if (!/^[a-f0-9]{64}$/.test(token)) {
        setMessage("This invitation link is missing or invalid.");
        return;
      }
      const supabase = createClient();
      if (!(await supabase.auth.getUser()).data.user) {
        setSignedOut(true);
        setMessage("Sign in with the invited email in a new tab, then return here.");
        return;
      }
      const { error } = await supabase.rpc("respond_family_invitation", { p_token: token, p_accept: accept });
      if (error) {
        setMessage("This invitation has expired, was already answered, or belongs to a different email address.");
        return;
      }
      if (accept) {
        router.replace("/family");
      } else {
        history.replaceState(null, "", "/family/join");
        setMessage("Invitation declined.");
      }
    } catch {
      setMessage("Could not respond. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto mt-12 max-w-lg px-4">
      <h1 className="font-serif text-4xl">Family invitation</h1>
      <p className="mt-3 text-sm text-ink-2">
        Joining shares your display name with the family. Your budget stays private.
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => void respond(true)}
          className="min-h-11 rounded-full bg-lime px-5 text-sm font-bold text-lime-ink disabled:opacity-50"
        >
          Accept
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void respond(false)}
          className="min-h-11 rounded-full border border-line-2 px-5 text-sm font-semibold disabled:opacity-50"
        >
          Decline
        </button>
      </div>
      {message && (
        <p role="status" className="mt-4 text-sm text-ink-2">
          {message}
        </p>
      )}
      {signedOut && (
        <Link
          href="/login"
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-block text-sm text-lime-text underline"
        >
          Sign in
        </Link>
      )}
    </main>
  );
}
