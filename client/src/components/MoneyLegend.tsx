/** Coloured dot + label + bold amount, used under split bars. */
export default function MoneyLegend({
  items,
  children,
}: {
  items: Array<[color: string, label: string, amount: string]>;
  /** Trailing text that stays on the last item's line, e.g. "of ₹X income". */
  children?: React.ReactNode;
}) {
  return (
    <div className="tabular flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-muted">
      {items.map(([color, label, amount], i) => (
        <span key={label} className="flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden className="h-2 w-2 flex-none rounded-full" style={{ background: color }} />
          {label} <strong className="font-semibold text-ink">{amount}</strong>
          {i === items.length - 1 && children}
        </span>
      ))}
    </div>
  );
}
