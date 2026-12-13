/**
 * How each Web Push ended, per person and UTC day (docs/DESIGN.md §4.7 item 6; `push_outcomes`).
 *
 * Each push to each device leaves one row when it settles, in the transaction that settles it: `accepted` (the push
 * service answered `2xx`), `refused` (any other final answer), `gone` (`404` or `410`, counted only when the
 * subscription was actually deleted), or `gave_up` (retries used up, a dropped connection included). What the server
 * decides itself (nothing left to send, an endpoint no longer supported) is no answer and leaves no row; neither does
 * an attempt that is retried. An event that would have pushed while the person had no device leaves one `no_device`
 * row (`push/queue.ts`). A row holds only the person, the UTC day and the outcome: no content, endpoint, device or
 * event. Rows rather than counters, so a long transaction that queues a push takes no shared lock. They are kept 30
 * days. `GET /api/push/outcomes` gives the signed-in person their counts for the last 7 days on all devices, which
 * Settings shows under **Device notifications** even when notifications are off on that device.
 */
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { PUSH_OUTCOMES, type PushOutcome, type PushOutcomes } from "@pier/shared/protocol";

import type { DbPool, DbTx } from "../db/client.ts";
import { pushOutcomes } from "../db/schema.ts";

/** How long outcomes are kept, and how many days a person sees in Settings. */
export const PUSH_OUTCOME_KEEP_DAYS = 30;
export const PUSH_OUTCOME_SHOWN_DAYS = 7;
const today = sql`(now() AT TIME ZONE 'UTC')::date`;

/** Records one outcome for `actorId` today (UTC), in the caller's transaction. Inserts only, so it waits on nothing. */
export async function recordPushOutcome(tx: DbTx | DbPool, actorId: string, outcome: PushOutcome): Promise<void> {
  await tx.insert(pushOutcomes).values({ actorId, outcome });
}

/** The person's outcomes over the last `PUSH_OUTCOME_SHOWN_DAYS` days, today included, on all their devices. */
export async function pushOutcomesOf(db: DbPool, actorId: string): Promise<PushOutcomes> {
  const rows = await db.select({ outcome: pushOutcomes.outcome, count: sql<number>`count(*)`.mapWith(Number) })
    .from(pushOutcomes)
    .where(and(eq(pushOutcomes.actorId, actorId), gte(pushOutcomes.day, sql`${today} - ${PUSH_OUTCOME_SHOWN_DAYS - 1}::int`)))
    .groupBy(pushOutcomes.outcome);
  const counts = Object.fromEntries(PUSH_OUTCOMES.map((outcome) => [outcome, 0])) as Record<PushOutcome, number>;
  for (const row of rows) counts[row.outcome] = row.count;
  return { days: PUSH_OUTCOME_SHOWN_DAYS, counts };
}

/** Deletes outcomes older than `PUSH_OUTCOME_KEEP_DAYS` days. */
export async function prunePushOutcomes(db: DbPool): Promise<void> {
  await db.delete(pushOutcomes).where(lt(pushOutcomes.day, sql`${today} - ${PUSH_OUTCOME_KEEP_DAYS - 1}::int`));
}
