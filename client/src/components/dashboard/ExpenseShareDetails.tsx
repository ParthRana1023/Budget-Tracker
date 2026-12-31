import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

export default function ExpenseShareDetails({
  title,
  total,
  children,
}: {
  title: string;
  total?: string;
  children: ReactNode;
}) {
  return (
    <details open className="group/expense-shares mb-1.5 ml-3">
      <summary className="flex min-h-9 cursor-pointer list-none flex-wrap items-center gap-x-2 rounded-lg px-2 text-[13px] text-ink-2 hover:bg-tile-2 [&::-webkit-details-marker]:hidden">
        <ChevronDown
          size={15}
          aria-hidden
          className="shrink-0 text-muted transition-transform group-open/expense-shares:rotate-180 motion-reduce:transition-none"
        />
        <span className="font-semibold">{title}</span>
        {total && <span className="tabular text-muted">{total}</span>}
      </summary>
      <div className="ml-2 border-l border-line-2 pl-3">{children}</div>
    </details>
  );
}
