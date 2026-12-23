import type { Metadata } from "next";
import Link from "next/link";
import { Calendar, CalendarRange, ChevronLeft, ChevronRight } from "lucide-react";
import { recapList } from "@/lib/recap.mjs";
import { recapRange, recapTitle } from "@/components/recap/recapCards";
import { loadRecapData } from "./load";
import PaletteStyle from "@/components/PaletteStyle";

export const metadata: Metadata = { title: "Recaps · SaveFirst" };

// Recaps list (handoff v10 §5.2): Still running, Pay cycles (newest first), then Years.
export default async function RecapsPage() {
  const d = await loadRecapData();
  const list = recapList({ transactions: d.transactions, settings: d.settings, today: d.today });
  const groups = (
    [
      ["Still running", list.filter((p) => p.running)],
      ["Pay cycles", list.filter((p) => !p.running && p.kind === "cycle")],
      ["Years", list.filter((p) => !p.running && p.kind === "year")],
    ] as const
  ).filter(([, rows]) => rows.length);

  return (
    <main
      data-testid="recap-list"
      className="mx-auto flex max-w-[720px] flex-col gap-2.5 px-4 pt-6 pb-[calc(48px+env(safe-area-inset-bottom,0px))] text-[15px] leading-normal"
    >
      <PaletteStyle value={d.settings?.color_palette} />
      <Link
        href="/dashboard"
        className="-ml-2 flex min-h-11 items-center gap-1 self-start rounded-full pr-3 pl-1.5 text-[14px] font-semibold text-ink-2 hover:text-ink"
      >
        <ChevronLeft size={18} aria-hidden />
        Dashboard
      </Link>
      <h1 className="m-0 mb-1 font-serif text-[48px] leading-none font-normal">Recaps</h1>
      <p className="m-0 mb-3 text-ink-2 [text-wrap:pretty]">
        A short story for each pay cycle and each year. A new one lands when a cycle or year ends.
      </p>
      {groups.length === 0 && <p className="m-0 text-muted">Your first recap shows up once you log an entry.</p>}
      {groups.map(([label, rows]) => (
        <section key={label} aria-label={label} className="flex flex-col gap-2.5">
          <span className="px-1 pt-3 text-[12px] font-semibold tracking-[.09em] text-muted uppercase">{label}</span>
          <div className="flex flex-col overflow-hidden rounded-[18px] border border-line bg-tile">
            {rows.map((p) => {
              const Icon = p.kind === "year" ? CalendarRange : Calendar;
              return (
                <Link
                  key={p.key}
                  href={`/recap/${p.key}`}
                  className="flex min-h-[68px] items-center gap-3.5 border-t border-line py-3 pr-3.5 pl-4 text-ink first:border-t-0 hover:bg-tile-2 hover:text-ink active:bg-tile-2"
                >
                  <span
                    className={`flex h-10 w-10 flex-none items-center justify-center rounded-xl ${p.running ? "bg-lime-soft text-lime-text" : "bg-tile-2 text-ink-2"}`}
                  >
                    <Icon size={18} aria-hidden />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[15px] font-semibold">{recapTitle(p)}</span>
                    <span className="text-[13px] text-muted">{recapRange(p)}</span>
                  </span>
                  {p.running ? (
                    <span className="flex-none rounded-full border border-lime px-2 py-0.5 text-[11px] font-semibold text-lime-text">
                      So far
                    </span>
                  ) : (
                    <span className="tabular flex-none text-[14px] text-ink-2">Saved {d.money(p.saved)}</span>
                  )}
                  <ChevronRight size={18} aria-hidden className="flex-none text-muted" />
                </Link>
              );
            })}
          </div>
        </section>
      ))}
    </main>
  );
}
