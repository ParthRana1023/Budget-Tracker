"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { createClient } from "@/utils/supabase/client";
import FamilyClient, { type Family } from "./FamilyClient";
import FamilySupervision, { type GuardianRequest, type Supervision } from "./FamilySupervision";

type FamilyData = {
  families: Family[] | null;
  supervision: { teens: Supervision[]; requests: GuardianRequest[] } | null;
  month: string;
};

export default function FamilyView({
  teenInvitesEnabled,
  revision,
  onLedgerChanged,
}: {
  teenInvitesEnabled: boolean;
  revision: number;
  onLedgerChanged: () => Promise<boolean>;
}) {
  const requested = useSearchParams().get("month");
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata", dateStyle: "short" }).format(new Date());
  const currentMonth = today.slice(0, 7);
  const month =
    requested && /^20\d\d-(0[1-9]|1[0-2])$/.test(requested) && requested <= currentMonth ? requested : currentMonth;
  const [data, setData] = useState<FamilyData | null>(null);
  const [reload, setReload] = useState(0);
  const refresh = () => setReload((current) => current + 1);

  useEffect(() => {
    let active = true;
    async function load() {
      const supabase = createClient();
      const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
      try {
        const [families, supervision, requests] = await Promise.all([
          supabase.rpc("get_my_families"),
          supabase.rpc("get_family_supervision", { p_from: `${month}-01`, p_to: end }),
          supabase.rpc("get_my_guardian_requests"),
        ]);
        if (!active) return;
        setData({
          families: families.error ? null : (families.data ?? []),
          supervision:
            supervision.error || requests.error
              ? null
              : { teens: supervision.data ?? [], requests: requests.data ?? [] },
          month,
        });
      } catch {
        if (active) setData({ families: null, supervision: null, month });
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [month, reload, revision]);

  return (
    <section aria-labelledby="family-heading" className="min-w-0">
      <h1 id="family-heading" className="font-serif text-[48px] leading-none font-normal">
        Family
      </h1>
      <p className="mt-2 text-sm text-ink-2">Invite family members. Everyone’s budget stays private.</p>
      {!data ? (
        <p role="status" className="mt-6 text-sm text-ink-2">
          Loading Family…
        </p>
      ) : !data.families ? (
        <div role="alert" className="mt-6 rounded-2xl border border-line bg-tile p-5 text-sm text-ink-2">
          Could not load Family.{" "}
          <button type="button" className="font-semibold underline" onClick={refresh}>
            Try again
          </button>
        </div>
      ) : (
        <>
          <FamilyClient families={data.families} teenInvitesEnabled={teenInvitesEnabled} onChanged={refresh} />
          {!data.supervision ? (
            <div role="alert" className="mt-6 text-sm text-ink-2">
              Could not load supervision details.{" "}
              <button type="button" className="font-semibold underline" onClick={refresh}>
                Try again
              </button>
            </div>
          ) : (
            <FamilySupervision
              families={data.families}
              teens={data.supervision.teens}
              requests={data.supervision.requests}
              month={data.month}
              today={today}
              testEnabled={teenInvitesEnabled}
              onChanged={refresh}
              onLedgerChanged={onLedgerChanged}
              onMonthChange={(nextMonth) => {
                const url = new URL(window.location.href);
                url.searchParams.set("month", nextMonth);
                if (url.href !== window.location.href) window.history.pushState(null, "", url);
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
