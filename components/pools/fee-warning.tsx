export type FeeWarningItem = {
  name: string;
  address: string;
  warning: string;
  /** No fee at all was resolved, so net values for these days are not verified. */
  unverified: boolean;
};

/** One item per pool and warning, however many days repeat it. */
export function collectFeeWarnings(
  entries: Iterable<{ name: string; address: string; warning?: string; feeVerified: boolean }>
): FeeWarningItem[] {
  const items = new Map<string, FeeWarningItem>();
  for (const { name, address, warning, feeVerified } of entries) {
    if (!warning) continue;
    items.set(`${address}\n${warning}`, { name, address, warning, unverified: !feeVerified });
  }
  return [...items.values()];
}

const poolCount = (n: number) => `${n} pool${n === 1 ? "" : "s"}`;

/** Compact, keyboard-accessible summary; each pool's reason stays one click away. */
export function FeeWarnings({ items }: { items: readonly FeeWarningItem[] }) {
  if (items.length === 0) return null;
  const unverified = new Set(items.filter((i) => i.unverified).map((i) => i.address)).size;
  const configured = new Set(items.filter((i) => !i.unverified).map((i) => i.address)).size;
  const summary = [
    unverified > 0 && `Fee not verified for ${poolCount(unverified)}; net returns unverified`,
    configured > 0 && `${poolCount(configured)} using configured fees`,
  ].filter(Boolean).join(" · ");

  return (
    <details className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
      <summary className="cursor-pointer font-medium">{summary} — details</summary>
      <ul className="mt-2 flex flex-col gap-1">
        {items.map(({ name, address, warning }) => (
          <li key={`${address}\n${warning}`}>
            <span className="font-medium">{name}</span>{" "}
            <code className="break-all">{address}</code>: {warning}
          </li>
        ))}
      </ul>
    </details>
  );
}
