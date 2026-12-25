import type { ReactNode } from "react";
import { CARD_H2 } from "./dashboard/types";

export const REPORT_CARD =
  "min-w-0 flex flex-col gap-4 rounded-[18px] border border-line bg-tile p-[clamp(20px,4vw,26px)]";
const SUB = "text-[13px] text-muted";

export function ReportHead({ title, sub, children }: { title: ReactNode; sub?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-line-2 pb-2.5">
      <div className="flex flex-col gap-1">
        <h2 className={CARD_H2}>{title}</h2>
        {sub && <span className={SUB}>{sub}</span>}
      </div>
      {children}
    </div>
  );
}
export const ReportKey = ({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) => (
  <span className="flex items-center gap-1.5 text-xs text-muted">
    <span
      className="h-2 w-2 rounded-full"
      style={dashed ? { border: `1.5px dashed ${color}` } : { background: color }}
    />
    {label}
  </span>
);
