// Message traffic may commit without waiting for Postgres to flush its log to disk (T-756).
//
// A commit normally returns once its WAL record is on disk. On a database whose disk stalls for seconds, every
// commit queues behind the stalled flush, and so does whoever waits for a row a committing transaction locked.
// With `synchronous_commit = off` the commit returns at once and the log is flushed shortly after. The database
// stays consistent, but a crash can lose commits the server already answered: normally the last fraction of a
// second, and everything since a stall began if it crashes during one. docs/self-hosting.md says what that looks
// like and how to recover.
//
// It is off unless this deployment asks for it, and only the transactions that go through `messageTransaction`
// take part: sending, reading and marking read. Approvals, permissions, Runs and audit records keep waiting.
import { sql } from "drizzle-orm";

import type { DbPool, DbTx } from "./client.ts";

const enabledHere = process.env.PIER_ASYNC_MESSAGE_COMMIT?.trim() === "1";

interface Options<T> {
  /** A result whose commit must still wait for the disk, such as a send that also put someone in a channel. */
  readonly durable?: (result: T) => boolean;
  /** Defaults to what PIER_ASYNC_MESSAGE_COMMIT says. */
  readonly enabled?: boolean;
}

/**
 * Runs `work` in a transaction of its own, like `db.transaction`. Where enabled, its commit does not wait for the
 * disk. The setting is made after `work`, because Postgres applies the value in force when the commit starts,
 * and with SET LOCAL, because a pooled connection is shared with every other transaction.
 */
export function messageTransaction<T>(db: DbPool, work: (tx: DbTx) => Promise<T>, options: Options<T> = {}): Promise<T> {
  if (!(options.enabled ?? enabledHere)) return db.transaction(work);
  return db.transaction(async (tx) => {
    const result = await work(tx);
    if (!options.durable?.(result)) await tx.execute(sql`SET LOCAL synchronous_commit = off`);
    return result;
  });
}
