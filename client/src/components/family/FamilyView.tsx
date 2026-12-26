"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import FamilyClient, { type Family } from "./FamilyClient";

export default function FamilyView({ revision }: { revision: number }) {
  const [families, setFamilies] = useState<Family[] | null>();
  const [reload, setReload] = useState(0);
  const refresh = () => setReload((current) => current + 1);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const { data, error } = await createClient().rpc("get_my_families");
        if (active) setFamilies(error ? null : (data ?? []));
      } catch {
        if (active) setFamilies(null);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [reload, revision]);

  return (
    <section aria-labelledby="family-heading" className="min-w-0">
      <h1 id="family-heading" className="font-serif text-[48px] leading-none font-normal">
        Family
      </h1>
      <p className="mt-2 text-sm text-ink-2">Invite family members. Everyone’s budget stays private.</p>
      {families === undefined ? (
        <p role="status" className="mt-6 text-sm text-ink-2">
          Loading Family…
        </p>
      ) : !families ? (
        <div role="alert" className="mt-6 rounded-2xl border border-line bg-tile p-5 text-sm text-ink-2">
          Could not load Family.{" "}
          <button type="button" className="font-semibold underline" onClick={refresh}>
            Try again
          </button>
        </div>
      ) : (
        <FamilyClient families={families} onChanged={refresh} />
      )}
    </section>
  );
}
