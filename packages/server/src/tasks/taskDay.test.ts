import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { TaskDayResponse, TaskDto } from "@pier/shared/protocol";

import type { Database, DbTx } from "../db/client.ts";
import { createConversation, createPgliteDatabase, seedWorkspace, type TestActor } from "../db/testing.ts";
import { messages, tasks } from "../db/schema.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient } from "../http/testing.ts";
import { readDay, type DayEvent } from "./taskDay.ts";

/** What a day did (T-422): how one Task's day counts, and the day as the API reads it. */

const at = (iso: string): Date => new Date(iso);
const event = (iso: string, content: string): DayEvent => ({ at: at(iso), content, metadata: {} });
const UNTIL = at("2026-12-12T00:00:00Z");

describe("readDay", () => {
  it("counts a Task done in the span as done, when, and the pull requests that closing recorded", () => {
    const day = readDay(
      [
        event("2026-12-11T09:00:00Z", "todo → in progress"),
        event("2026-12-11T15:00:00Z", "in progress → done; merged: o/r#5 (abcdef1), O/R#6 (1234567); result: shipped; merged: x/y#9 (fff0000)"),
      ],
      "done",
      UNTIL,
    );
    expect(day.kind).toBe("done");
    expect(day.closedAt).toEqual(at("2026-12-11T15:00:00Z"));
    // Read only up to the free text: the result's words are not a record.
    expect([...day.merged]).toEqual(["o/r#5", "o/r#6"]);
  });

  it("keeps a Task done in the span as done there, though it was reopened since", () => {
    const day = readDay(
      [event("2026-12-11T15:00:00Z", "in progress → done"), event("2026-12-12T08:00:00Z", "done → in progress")],
      "in_progress",
      UNTIL,
    );
    expect(day.kind).toBe("done");
  });

  it("counts a Task still moving at the span's end as moving, though it was done since", () => {
    const day = readDay(
      [event("2026-12-11T09:00:00Z", "todo → in progress"), event("2026-12-12T08:00:00Z", "in progress → done")],
      "done",
      UNTIL,
    );
    expect(day).toMatchObject({ kind: "moving", closedAt: null });
  });

  it("counts a Task by its last change in the span: done, reopened and done again is done once, at the last", () => {
    const day = readDay(
      [
        event("2026-12-11T09:00:00Z", "in progress → done; merged: o/r#1 (aaaaaaa)"),
        event("2026-12-11T10:00:00Z", "done → in progress"),
        event("2026-12-11T11:00:00Z", "in progress → done; merged: o/r#2 (bbbbbbb)"),
      ],
      "done",
      UNTIL,
    );
    expect(day.kind).toBe("done");
    expect(day.closedAt).toEqual(at("2026-12-11T11:00:00Z"));
    expect([...day.merged].toSorted()).toEqual(["o/r#1", "o/r#2"]);
  });

  it("counts a canceled Task as canceled", () => {
    expect(readDay([event("2026-12-11T09:00:00Z", "in progress → canceled")], "canceled", UNTIL).kind).toBe("canceled");
  });

  it("leaves out a Task closed before the span and only talked about in it, and one still to do", () => {
    expect(readDay([], "done", UNTIL).kind).toBeNull();
    expect(readDay([event("2026-12-11T09:00:00Z", "@keel took it")], "done", UNTIL).kind).toBeNull();
    expect(readDay([event("2026-12-11T09:00:00Z", "Created this Task for @keel: x")], "todo", UNTIL).kind).toBeNull();
    expect(readDay([event("2026-12-11T09:00:00Z", "todo → backlog")], "backlog", UNTIL).kind).toBeNull();
  });

  it("counts a Task waiting at the span's end, put back to work by an answer since, as moving", () => {
    const day = readDay(
      [
        event("2026-12-11T09:00:00Z", "in progress → waiting; waits for an answer from @tibo: plan?"),
        event("2026-12-12T01:00:00Z", "answered: yes; waiting → in progress"),
      ],
      "in_progress",
      UNTIL,
    );
    expect(day.kind).toBe("moving");
  });
});

const ok = <T>(response: { status: number; body: T; error?: { code: string; message?: string } | undefined }): T => {
  expect(response.error).toBeUndefined();
  return response.body;
};
const span = (since: string, until: string): string => `?since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}`;
const kinds = (day: TaskDayResponse): Record<string, string> => Object.fromEntries(day.entries.map((entry) => [entry.task.title, entry.kind]));
const pr = (number: number) => ({ repo: "o/r", number, url: `https://github.com/o/r/pull/${number}`, merge_commit: `${number}`.repeat(40).slice(0, 40) });

describe("GET /api/tasks/day", () => {
  let database: Database;
  let api: ApiClient;
  let owner: TestActor;
  let scout: TestActor;
  beforeAll(async () => {
    database = await createPgliteDatabase();
    api = apiClient(createApp({ db: database.db, isDraining: () => false }));
    ({ owner, agent: scout } = await database.db.transaction(seedWorkspace));
  });
  afterAll(async () => {
    await database.close();
  });

  const inTx = <T>(work: (tx: DbTx) => Promise<T>): Promise<T> => database.db.transaction(work);

  /** Says each message of the Task's workroom, in order, at the times given. */
  async function backdate(task: TaskDto, times: readonly string[]): Promise<void> {
    await inTx(async (tx) => {
      const said = await tx
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.conversationId, task.workroom_conversation_id))
        .orderBy(asc(messages.convSeq));
      expect(said).toHaveLength(times.length);
      for (const [index, message] of said.entries()) {
        await tx.update(messages).set({ createdAt: at(times[index] ?? "") }).where(eq(messages.id, message.id));
      }
    });
  }

  it("counts each Task once, by where the span left it, and only what the reader sees", async () => {
    // Moving on the 10th, done on the 11th.
    const shipped = ok(await api.createTask(owner, { title: "shipped", assignee: scout.handle, home: null })).task;
    ok(await api.updateTask(scout, shipped.ref, { status: "in_progress" }));
    ok(await api.send(scout, shipped.ref, { content: "halfway", force: true }));
    ok(await api.send(scout, shipped.ref, { content: "almost", force: true }));
    ok(await api.updateTask(scout, shipped.ref, { status: "done" }));
    await backdate(shipped, ["2026-12-10T08:00:00Z", "2026-12-10T09:00:00Z", "2026-12-10T10:00:00Z", "2026-12-10T11:00:00Z", "2026-12-11T09:00:00Z"]);
    // Done on the 10th, only talked about on the 11th.
    const old = ok(await api.createTask(owner, { title: "old", assignee: scout.handle, home: null })).task;
    ok(await api.updateTask(scout, old.ref, { status: "in_progress" }));
    ok(await api.updateTask(scout, old.ref, { status: "done" }));
    ok(await api.send(owner, old.ref, { content: "thanks", force: true }));
    await backdate(old, ["2026-12-10T08:00:00Z", "2026-12-10T09:00:00Z", "2026-12-10T12:00:00Z", "2026-12-11T12:00:00Z"]);
    // Moving on the 11th in a private Home only the owner is in.
    const secret = await inTx((tx) => createConversation(tx, { kind: "private" }, [owner.id]));
    const hidden = ok(await api.createTask(owner, { title: "hidden", assignee: owner.handle, home: `#${secret.name}` })).task;
    ok(await api.updateTask(owner, hidden.ref, { status: "in_progress" }));
    await backdate(hidden, ["2026-12-11T07:00:00Z", "2026-12-11T08:00:00Z"]);

    const tenth = ok(await api.taskDay(owner, span("2026-12-10T00:00:00Z", "2026-12-11T00:00:00Z")));
    expect(kinds(tenth)).toEqual({ shipped: "moving", old: "done" });
    expect(tenth.entries.find((entry) => entry.task.title === "shipped")).toMatchObject({ at: "2026-12-10T11:00:00.000Z", messages: 2 });

    const eleventh = ok(await api.taskDay(owner, span("2026-12-11T00:00:00Z", "2026-12-12T00:00:00Z")));
    expect(kinds(eleventh)).toEqual({ shipped: "done", hidden: "moving" });
    expect(eleventh.entries.find((entry) => entry.task.title === "shipped")).toMatchObject({ at: "2026-12-11T09:00:00.000Z", messages: 0 });
    // The latest active first.
    expect(eleventh.entries.map((entry) => entry.task.title)).toEqual(["shipped", "hidden"]);
    expect(eleventh).toMatchObject({ since: "2026-12-11T00:00:00.000Z", until: "2026-12-12T00:00:00.000Z", truncated: false });

    expect(kinds(ok(await api.taskDay(scout, span("2026-12-11T00:00:00Z", "2026-12-12T00:00:00Z"))))).toEqual({ shipped: "done" });
  });

  it("names the pull requests a closing in the span recorded, not those recorded before", async () => {
    const task = ok(await api.createTask(owner, { title: "with prs", assignee: scout.handle, home: null })).task;
    ok(await api.updateTask(scout, task.ref, { status: "in_progress" }));
    ok(await api.updateTask(scout, task.ref, { status: "done" }));
    await inTx(async (tx) => {
      await tx.update(tasks).set({ mergedPrs: [pr(4), pr(5)] }).where(eq(tasks.id, task.id));
      const [done] = await tx
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.conversationId, task.workroom_conversation_id))
        .orderBy(asc(messages.convSeq))
        .offset(2);
      await tx.update(messages).set({ content: "in progress → done; merged: o/r#5 (5555555)" }).where(eq(messages.id, done?.id ?? ""));
    });
    await backdate(task, ["2026-12-05T08:00:00Z", "2026-12-05T08:30:00Z", "2026-12-05T09:00:00Z"]);
    const [entry] = ok(await api.taskDay(owner, span("2026-12-05T00:00:00Z", "2026-12-06T00:00:00Z"))).entries;
    expect(entry?.merged_prs.map((each) => each.number)).toEqual([5]);
  });

  it("answers one day at a time", async () => {
    expect((await api.taskDay(owner, span("2026-12-11T00:00:00Z", "2026-12-11T00:00:00Z"))).error?.code).toBe("INVALID_REQUEST");
    expect((await api.taskDay(owner, span("2026-12-11T00:00:00Z", "2026-12-12T02:00:00Z"))).error?.code).toBe("INVALID_REQUEST");
    // The day the clocks go back is 25 hours long.
    expect((await api.taskDay(owner, span("2026-11-01T04:00:00Z", "2026-11-02T05:00:00Z"))).status).toBe(200);
    expect((await api.taskDay(owner, "?since=yesterday&until=today")).status).toBe(400);
  });
});
