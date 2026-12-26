"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import { useToast } from "@/components/ui/Toast";

type Invitation = { id: string; familyName: string };

export function useFamilyInvitations(verified: boolean, openFamily?: () => void) {
  const pathname = usePathname();
  const toast = useToast();
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [busy, setBusy] = useState(false);
  // Ignore a poll that started before a response was submitted.
  const responding = useRef(false);
  const revision = useRef(0);

  useEffect(() => {
    if (!verified) return;
    let active = true;
    let loading = false;
    async function load() {
      if (document.hidden || responding.current || loading) return;
      loading = true;
      const currentRevision = revision.current;
      try {
        const { data, error } = await createClient().rpc("get_my_family_invitations");
        if (active && !error && currentRevision === revision.current) setInvitations(data ?? []);
      } catch {
        // Keep the last known notices while the connection is unavailable.
      } finally {
        loading = false;
      }
    }
    void load();
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", load);
    const timer = window.setInterval(load, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", load);
    };
  }, [pathname, verified]);

  async function respond(invite: Invitation, accept: boolean) {
    if (responding.current) return;
    responding.current = true;
    revision.current++;
    setBusy(true);
    try {
      const { error } = await createClient().rpc("respond_to_my_family_invitation", {
        p_invite: invite.id,
        p_accept: accept,
      });
      if (error && error.message !== "invalid_family_invitation") throw error;
      setInvitations((pending) => pending.filter(({ id }) => id !== invite.id));
      if (error) {
        toast("This invitation is no longer available.", { error: true });
      } else if (accept) {
        openFamily?.();
      } else {
        toast("Invitation declined.");
      }
    } catch {
      toast("Could not respond to the invitation. Try again.", { error: true });
    } finally {
      responding.current = false;
      setBusy(false);
    }
  }

  return { invitations: verified ? invitations : [], busy, respond };
}
