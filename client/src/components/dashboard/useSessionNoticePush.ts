import { useEffect, useRef } from "react";
import { createClient } from "@/utils/supabase/client";

/** Report notices triggered by this app session. The database deduplicates across devices. */
export function useSessionNoticePush(refs: string[]) {
  const reported = useRef(new Set<string>());
  const key = JSON.stringify(refs);
  useEffect(() => {
    const next = (JSON.parse(key) as string[]).filter((ref) => !reported.current.has(ref));
    for (let i = 0; i < next.length; i += 20) {
      const batch = next.slice(i, i + 20);
      for (const ref of batch) reported.current.add(ref);
      void createClient()
        .rpc("queue_session_notices", { p_refs: batch })
        .then(({ error }) => {
          if (error) for (const ref of batch) reported.current.delete(ref);
        });
    }
  }, [key]);
}
