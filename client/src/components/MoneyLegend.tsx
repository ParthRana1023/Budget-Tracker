/** Coloured dot + label + bold amount, used under split bars. */
export default function MoneyLegend({
  items,
  children,
}: {
  items: Array<[color: string | null, label: string, amount: string, detail?: React.ReactNode]>;
  /** Trailing text that stays on the last item's line, e.g. "of ₹X income". */
  children?: React.ReactNode;
}) {
  return (
    <div className="tabular flex min-w-0 flex-wrap gap-x-[clamp(4px,2cqi,10px)] gap-y-1.5 text-[clamp(10px,3.5cqi,12px)] text-muted">
      {items.map(([color, label, amount, detail], i) => (
        <span key={label} className="flex w-max max-w-full items-baseline gap-1">
          {color && <span aria-hidden className="size-1.5 flex-none rounded-full" style={{ background: color }} />}
          <span className="min-w-0 wrap-anywhere">
            {label} <strong className="font-semibold text-ink">{amount}</strong>
            {detail}
            {i === items.length - 1 && children}
          </span>
        </span>
      ))}
    </div>
  );
}
