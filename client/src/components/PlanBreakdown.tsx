import { useExampleMoney } from "@/components/site/ExampleMoney";

const ROW =
  "grid items-center gap-x-4 gap-y-1.5 border-0 border-b border-line bg-transparent py-2.5 text-left grid-cols-[minmax(0,1fr)_auto] min-[720px]:grid-cols-[clamp(12rem,18vw,16rem)_minmax(0,1fr)_6.5rem]";

type Row = { label: string; sub: string; amount: number; color: string; part?: boolean; go?: () => void };

export default function PlanBreakdown({
  rows,
  income,
  animateWaterfall = false,
}: {
  rows: Row[];
  income: number;
  animateWaterfall?: boolean;
}) {
  const { inr } = useExampleMoney();
  let cursor = income;
  const base = Math.max(1, income);
  return (
    <div data-grow-group={animateWaterfall ? "sequential" : undefined} className="flex flex-col">
      {rows.map((r, k) => {
        let left = 0;
        // A part of savings (investments) sits inside the savings bar instead of taking its own share.
        if (r.part) left = (cursor / base) * 100;
        else if (k > 0 && k < rows.length - 1) {
          cursor += r.amount;
          left = (cursor / base) * 100;
        }
        const Row = r.go ? "button" : "div";
        return (
          <Row
            key={r.label}
            {...(r.go && { type: "button", onClick: r.go })}
            className={`${ROW} ${r.go ? "cursor-pointer" : ""}`}
          >
            <span className="col-start-1 row-start-1 flex min-w-0 flex-col">
              <span className="font-semibold">{r.label}</span>
              <span className="text-xs text-muted">{r.sub}</span>
            </span>
            <span className="relative col-span-2 col-start-1 row-start-2 h-3 rounded-md bg-track min-[720px]:col-span-1 min-[720px]:col-start-2 min-[720px]:row-start-1">
              <span
                data-grow={animateWaterfall && k > 0 ? "reverse" : ""}
                className="absolute inset-y-0 origin-right rounded-md"
                style={{
                  left: `${Math.max(0, left)}%`,
                  width: `${Math.max(0, Math.min(100, (Math.abs(r.amount) / base) * 100))}%`,
                  background: r.color,
                }}
              />
            </span>
            <span
              className="tabular col-start-2 row-start-1 text-right font-semibold whitespace-nowrap min-[720px]:col-start-3"
              style={{ color: k === rows.length - 1 ? "var(--lime-text)" : "var(--ink)" }}
            >
              {r.amount < 0 ? `−${inr(-r.amount)}` : inr(r.amount)}
            </span>
          </Row>
        );
      })}
    </div>
  );
}
