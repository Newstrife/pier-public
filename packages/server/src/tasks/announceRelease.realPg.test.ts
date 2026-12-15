import { eq } from "drizzle-orm";
import pg from "pg";
import { afterEach, beforeEach, expect, it } from "vitest";

import { messages, releaseAnnouncements, tasks } from "../db/schema.ts";
import { createConversation, createRealPgDatabase, seedWorkspace, type RealPgDatabase } from "../db/testing.ts";
import type { RuntimeRelease } from "../release.ts";
import { announceRelease } from "./announceRelease.ts";

const B = "b".repeat(40);
const release: RuntimeRelease = {
  build: { version: `0.0.0-${B}`, commit: B, built_at: "2026-12-08T12:00:00.000Z" },
  repo: "rubycatco/pier",
  previous_commit: "a".repeat(40),
  added_pr_count: 2,
  pull_requests: [2, 3].map((number) => ({ number, commit: String(number).repeat(40), notes: [] })),
  checkpoints: {},
};

let database: RealPgDatabase;
beforeEach(async () => {
  database = await createRealPgDatabase();
});
afterEach(async () => {
  await database.drop();
});

it("is said once when two servers of the same build start at the same time", async () => {
  const first = database.connect().db;
  const second = database.connect().db;
  const workspace = await first.transaction((tx) => seedWorkspace(tx));
  const workrooms: string[] = [];
  for (const number of [2, 3]) {
    workrooms.push(
      await first.transaction(async (tx) => {
        const workroom = await createConversation(tx, { kind: "task", parentConversationId: workspace.channelId });
        await tx.insert(tasks).values({
          workroomConversationId: workroom.id,
          title: "Work",
          status: "done",
          createdBy: workspace.ownerId,
          mergedPrs: [{ repo: "rubycatco/pier", number, url: `https://github.com/rubycatco/pier/pull/${number}`, merge_commit: String(number).repeat(40) }],
        });
        return workroom.id;
      }),
    );
  }

  // Both have found no record of the build, and look for its Tasks at the same moment.
  const holder = new pg.Client({ connectionString: database.url });
  await holder.connect();
  let both: string[][];
  let starting: Promise<string[]>[] = [];
  try {
    await holder.query("BEGIN");
    await holder.query("LOCK TABLE tasks IN ACCESS EXCLUSIVE MODE");
    starting = [first, second].map((db) => announceRelease(db, release));
    // Count the waiters in pg_locks alone: inside this transaction pg_stat_activity stays as it was when first read,
    // so a connection opened after that never shows in it and the wait would not end.
    const deadline = Date.now() + 10_000;
    for (let waiting = 0; waiting < 2; ) {
      if (Date.now() > deadline) throw new Error(`Only ${waiting} of the 2 connections came to wait for the tasks table.`);
      await new Promise((resolve) => setTimeout(resolve, 10));
      const { rows } = await holder.query(
        "SELECT count(DISTINCT pid)::int AS n FROM pg_locks WHERE locktype = 'relation' AND NOT granted AND relation = 'tasks'::regclass AND database = (SELECT oid FROM pg_database WHERE datname = current_database())",
      );
      waiting = (rows[0] as { n: number }).n;
    }
    await holder.query("COMMIT");
    both = await Promise.all(starting);
  } finally {
    // Ending the connection gives the lock back, so neither announcement is left waiting when the database is dropped.
    await holder.end();
    await Promise.allSettled(starting);
  }

  expect(both.flat().toSorted()).toEqual([...workrooms, workspace.channelId].toSorted());
  expect(await first.select().from(releaseAnnouncements)).toHaveLength(1);
  for (const conversationId of [...workrooms, workspace.channelId]) {
    expect(await first.select().from(messages).where(eq(messages.conversationId, conversationId))).toHaveLength(1);
  }
});
