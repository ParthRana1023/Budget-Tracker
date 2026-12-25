"use client";

import { addDaysStr } from "@/lib/cycle.mjs";
import { recap, recapPeriod } from "@/lib/recap.mjs";
import { siteExampleBudget } from "@/lib/siteExampleBudget";
import PeopleCard from "../dashboard/PeopleCard";
import { recapCards, recapRange, recapTitle } from "../recap/recapCards";
import { REPORT_CARD, ReportHead } from "../ReportCard";
import { useExampleMoney } from "./ExampleMoney";
import LandingShowcase from "./LandingShowcase";

const { family, categories, settings, period, today, transactions, goals, contributions, trips } = siteExampleBudget;
const previous = recapPeriod(`cycle-${addDaysStr(period.startStr, -1).slice(0, 7)}-01`, settings)!;
const story = recap({ period: previous, transactions, categories, settings, today, goals, contributions, trips });

export default function LandingConnections({ signedIn }: { signedIn: boolean }) {
  const { inr } = useExampleMoney();
  const cards = recapCards(story, inr).filter(({ k }) => ["Saved", "Spent", "Biggest day"].includes(k));
  return (
    <>
      <LandingShowcase
        id="people"
        label="People"
        title="Keep track of shared expenses."
        description="See what friends owe you and what you owe them after splitting meals, travel, and other shared costs."
        appHref={signedIn ? "/people" : undefined}
      >
        <PeopleCard entries={transactions} today={today} />
      </LandingShowcase>
      <LandingShowcase
        id="family"
        label="Family"
        title="Stay connected with your family."
        description="Invite adult family members to join a family group. Each person keeps their own account and private budget."
        appHref={signedIn ? "/family" : undefined}
      >
        <div className={REPORT_CARD}>
          <ReportHead
            title={family.name}
            sub={`${family.member_count} member · ${family.pending_count} pending invitation`}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-semibold">Demo organizer</span>
            <span className="text-muted">Organizer</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-sm">
            <span className="font-semibold">Adult family invitation</span>
            <span className="text-muted">Pending</span>
          </div>
        </div>
      </LandingShowcase>
      <LandingShowcase
        id="recaps"
        label="Recaps"
        title="Look back on your pay cycle."
        description="See what you saved, where spending went, and which days stood out when a cycle ends."
        appHref={signedIn ? "/recap" : undefined}
      >
        <div className={REPORT_CARD}>
          <ReportHead title={recapTitle(previous)} sub={recapRange(previous)} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {cards.map((card) => (
              <article
                key={card.k}
                className={`flex min-w-0 flex-col gap-2 rounded-[14px] p-4 ${card.theme === "lime" ? "bg-lime text-lime-ink" : "bg-tile-2 text-ink"}`}
              >
                <h3 className="m-0 text-xs font-semibold">{card.k}</h3>
                <span className="tabular font-serif text-[clamp(24px,4vw,34px)] leading-none">{card.v}</span>
                <p className="m-0 text-sm">{card.s}</p>
              </article>
            ))}
          </div>
        </div>
      </LandingShowcase>
    </>
  );
}
