import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { recap, recapPeriod } from "@/lib/recap.mjs";
import RecapStory from "@/components/recap/RecapStory";
import { recapCards, recapRange, recapTitle } from "@/components/recap/recapCards";
import { recapShareContent } from "@/lib/recapShare.mjs";
import { loadRecapData } from "../load";
import PaletteStyle from "@/components/PaletteStyle";

export const metadata: Metadata = { title: "Recap · SaveFirst" };

// Recaps (v10): a pay cycle ('cycle-YYYY-MM-DD') or year ('year-YYYY'), finished or so far. The recap
// push and email open this page; /recap lists them.
export default async function RecapPage({ params }: { params: Promise<{ period: string }> }) {
  const { period: key } = await params;
  const d = await loadRecapData();
  const period = recapPeriod(key, d.settings);
  if (!period) notFound();
  const r = recap({ period, ...d });
  const title = recapTitle(r);
  const content = (showAmounts: boolean) => recapShareContent(r, { title, money: d.money, showAmounts });
  return (
    <>
      <PaletteStyle value={d.settings?.color_palette} />
      <RecapStory
        id={key}
        title={title}
        range={recapRange(r)}
        left={r.partial ? `${r.daysLeft} ${r.daysLeft === 1 ? "day" : "days"} left` : null}
        cards={recapCards(r, d.money)}
        share={{ hidden: content(false), shown: content(true) }}
      />
    </>
  );
}
