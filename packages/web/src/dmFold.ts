// The sidebar lists direct messages behind channels (T-693): folded, it shows only those with something new to read
// and the one that is open, and one row stands for the rest. A message that needs the reader always has a row.

export interface DmFold<T> {
  /** Rows listed now. */
  readonly shown: readonly T[];
  /** Rows the fold row stands for; empty while unfolded. */
  readonly hidden: readonly T[];
}

/** Splits direct-message rows, kept in their order, into those listed and those behind the fold row. */
export function foldDirectMessages<T>(rows: readonly T[], stays: (row: T) => boolean, unfolded: boolean): DmFold<T> {
  if (unfolded) return { shown: rows, hidden: [] };
  const shown: T[] = [];
  const hidden: T[] = [];
  for (const row of rows) (stays(row) ? shown : hidden).push(row);
  return { shown, hidden };
}

/** What the fold row says, or undefined when it has nothing to do (no rows hidden and none to hide). */
export function dmFoldLabel(fold: DmFold<unknown>, unfolded: boolean, total: number): string | undefined {
  if (unfolded) return total > 0 && fold.shown.length > 0 ? "Show fewer" : undefined;
  if (fold.hidden.length === 0) return undefined;
  return fold.shown.length === 0 ? `Show all ${fold.hidden.length}` : `${fold.hidden.length} more`;
}
