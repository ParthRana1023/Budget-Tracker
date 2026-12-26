"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { createClient } from "@/utils/supabase/client";

const unavailable = "This invitation has expired, was already answered, or belongs to a different email address.";
const button = "min-h-11 rounded-full border border-line-2 px-5 text-sm font-semibold disabled:opacity-50";

export default function FamilyJoinPage() {
  // A hash-only navigation can switch invitations without remounting the route.
  const [invitation, setInvitation] = useState<{ token: string; familyName: string } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [declined, setDeclined] = useState(false);
  const router = useRouter();

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
        setMessage("Sign in with the invited email, then return to this tab to review the invitation.");
        return;
      }
      const { data, error } = await supabase.rpc("get_family_invitation", { p_token: token });
      if (error) throw error;
      if (!data) {
        setMessage(unavailable);
        return;
      }
      setInvitation({ token, familyName: data.familyName });
    } catch {
      setMessage("Could not load the invitation. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function respond(accept: boolean) {
    if (!invitation) return;
    if (location.hash.slice(1) !== invitation.token) {
      setInvitation(null);
      setMessage("The invitation link changed. Review the new invitation.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const { error } = await createClient().rpc("respond_family_invitation", {
        p_token: invitation.token,
        p_accept: accept,
      });
      if (error?.message === "invalid_family_invitation") {
        setInvitation(null);
        setMessage(unavailable);
        return;
      }
      if (error) throw error;
      if (accept) {
        router.replace("/family");
      } else {
        history.replaceState(null, "", "/family/join");
        setInvitation(null);
        setDeclined(true);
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
      {invitation && <h2 className="mt-4 text-lg font-semibold">{invitation.familyName}</h2>}
      <p className="mt-3 text-sm text-ink-2">
        Joining shares your display name with the family. Your budget stays private.
      </p>
      {invitation ? (
        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => void respond(true)}
            className="min-h-11 rounded-full bg-lime px-5 text-sm font-bold text-lime-ink disabled:opacity-50"
          >
            Accept
          </button>
          <button type="button" disabled={busy} onClick={() => void respond(false)} className={button}>
            Decline
          </button>
        </div>
      ) : !declined ? (
        <form className="mt-6" onSubmit={review}>
          <button type="submit" disabled={busy} className={button}>
            Review invitation
          </button>
        </form>
      ) : null}
      <p role="status" className="mt-4 text-sm text-ink-2">
        {message}
      </p>
      {signedOut && (
        <div className="mt-2 flex flex-wrap gap-4 text-sm text-lime-text underline">
          <Link href="/login" target="_blank" rel="noopener noreferrer">
            Sign in (new tab)
          </Link>
          <Link href="/signup" target="_blank" rel="noopener noreferrer">
            Create an account (new tab)
          </Link>
        </div>
      )}
    </main>
  );
}
