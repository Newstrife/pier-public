/**
 * Later (T-687): what the reader puts off from "Waiting on you" for an hour, a day or a week, and how a put-off item
 * reads. The server decides what is put off (`InboxEntry.later_until`, `TaskDto.waiting_later_until`) and brings it
 * back; nothing here is stored in the browser.
 */

import type { LaterChoice, SetLaterBody } from "@pier/shared/protocol";

/** The three spans, as the menu offers them. */
export const LATER_OPTIONS: readonly { readonly choice: LaterChoice; readonly label: string }[] = [
  { choice: "1h", label: "1 hour" },
  { choice: "1d", label: "1 day" },
  { choice: "1w", label: "1 week" },
];

/**
 * What the reader saw of an item when choosing Later: the question of the Task on screen and the newest message for
 * them. The server refuses when something newer waits, so a card on screen never hides what came after it.
 */
export interface LaterTarget {
  readonly conversationId: string;
  readonly waitingEventId?: string | null | undefined;
  readonly seq?: number | undefined;
}

export function laterBody(target: LaterTarget, choice: LaterChoice): SetLaterBody {
  return {
    for: choice,
    ...(target.waitingEventId == null ? {} : { waiting_event_id: target.waitingEventId }),
    ...(target.seq === undefined ? {} : { seq: target.seq }),
  };
}

/** Put-off items, the one coming back first on top. */
export function soonestBackFirst<Row>(rows: readonly Row[], untilOf: (row: Row) => string | undefined): Row[] {
  const at = (row: Row) => Date.parse(untilOf(row) ?? "") || Number.MAX_SAFE_INTEGER;
  return rows.toSorted((one, other) => at(one) - at(other));
}
