import type { BoardColumnId } from "../tasks/board.ts";

/** Empty columns stay narrow unless a note, an explicit request to open the column, or a fixed place needs the space. */
export type BoardColumnLayout = "single" | "full" | "compact" | "rail";

export function boardColumnLayout(column: {
  readonly id: BoardColumnId;
  readonly singleColumn: boolean;
  readonly empty: boolean;
  readonly hasNote: boolean;
}): BoardColumnLayout {
  if (column.singleColumn) return "single";
  if (column.empty && !column.hasNote) return "rail";
  return column.id === "backlog" || column.id === "closed" ? "compact" : "full";
}

/** Leave a hint of the next column on phones. From lg, share the width with extra room for follow-up details. */
export const BOARD_LANE_WIDTH = "w-[min(24rem,calc(100vw-3.5rem))] sm:w-64 lg:w-auto lg:min-w-60 lg:basis-0";

/** An empty list is a dashed outline with nothing behind it, so a clear column reads as clear at a glance. */
const EMPTY_LIST = "rounded-lg border-dashed border-ink-300 dark:border-ink-700";

export function boardColumnClasses(layout: BoardColumnLayout, id: BoardColumnId, stacked: boolean, empty = false) {
  if (layout === "rail") return { section: "w-12 shrink-0 snap-start", heading: "flex-col rounded-lg bg-ink-100 py-2.5 text-xs dark:bg-ink-800", list: "hidden" };
  const width = layout === "single" ? "w-full max-w-xl" : `${BOARD_LANE_WIDTH} ${id === "waiting" ? "lg:grow-[1.28]" : "lg:grow"}`;
  // The list clips its cards to its rounded corners; round the first and last card to the list's inner radius (its
  // radius less the 1px border), so a selected or focused card's ring follows the corner instead of being cut by it.
  const top = "[&>li:first-child>div]:rounded-t-[calc(var(--radius-lg)-1px)]";
  const bottom = "[&>li:last-child>div]:rounded-b-[calc(var(--radius-lg)-1px)]";
  return {
    section: stacked ? "min-h-[min(40%,8rem)] w-full shrink" : `shrink-0 snap-start ${width}`,
    heading: "h-[34px] px-1 pb-1 text-sm",
    list: empty
      ? EMPTY_LIST
      : id === "requests"
      ? `rounded-lg border-signal-300 bg-signal-50/30 dark:border-signal-800 dark:bg-signal-950/30 ${top} ${bottom}`
      : `border-ink-200 bg-white dark:border-ink-700 dark:bg-ink-900 ${id === "unattended" ? `rounded-b-lg ${bottom}` : `rounded-lg ${top} ${bottom}`}`,
  };
}
