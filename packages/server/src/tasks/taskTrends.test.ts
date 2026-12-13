import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import type { Database } from "../db/client.ts";
import { messages, tasks } from "../db/schema.ts";
import { createConversation, createPgliteDatabase, seedWorkspace, startRun, type Workspace } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient, type WebSessionCaller } from "../http/testing.ts";

let database: Database;
let api: ApiClient;
let workspace: Workspace;
let page: WebSessionCaller;
const now = new Date("2026-11-02T10:00:00Z");
const query = "?day=2026-11-01&tz=America/Los_Angeles";
const usage = "?period=7d&ending=2026-11-01&tz=America/Los_Angeles";
beforeAll(async () => {
  database = await createPgliteDatabase();
  workspace = await database.db.transaction(seedWorkspace);
  api = apiClient(createApp({ db: database.db, isDraining: () => false, now: () => now }));
  page = await api.webLogin(workspace.owner);
});
afterAll(async () => { await database.close(); });

it("limits dated totals to the owner web session and validates the calendar and zone", async () => {
  for (const caller of [workspace.agent, workspace.owner]) {
    expect((await api.taskTrends(caller, query)).status).toBe(403);
    expect((await api.workspaceUsage(caller, usage)).status).toBe(403);
    expect((await api.workspaceUsage(caller, "?period=7d")).status).toBe(200);
  }
  for (const invalid of ["?day=2026-02-29", "?day=2026-11-03", "?day=2026-10-01&tz=bad", "?day=oops"]) {
    expect((await api.taskTrends(page, invalid)).status).toBe(400);
  }
  expect((await api.workspaceUsage(page, "?period=90d&ending=2026-11-01")).status).toBe(400);
});

it("matches the daily list, deduplicates recorded merges, omits private Homes and stops a wait at local midnight", async () => {
  const { owner, agent } = workspace;
  const room = await database.db.transaction((tx) => createConversation(tx, { kind: "private" }, [agent.id]));
  for (const home of [null, null, "#" + room.name]) {
    const task = (await api.createTask(agent, { title: "Ship", home, assignee: agent.handle })).body.task;
    await api.updateTask(agent, task.ref, { status: "in_progress" });
    await api.updateTask(agent, task.ref, { status: "waiting", waiting_on: "external", waiting_note: "A reply." });
    await api.updateTask(agent, task.ref, { status: "in_progress" });
    await api.updateTask(agent, task.ref, { status: "done" });
    await database.db.transaction(async (tx) => {
      const rows = await tx.select({ id: messages.id }).from(messages)
        .where(eq(messages.conversationId, task.workroom_conversation_id)).orderBy(asc(messages.convSeq));
      expect(rows.length).toBe(5);
      const start = Date.parse("2026-11-01T07:00:00Z");
      for (const [i, row] of rows.entries()) {
        const content = i === 2 ? "in progress → waiting; waits for an answer from @" + owner.handle + ": Ready?"
          : i === 4 ? "in progress → done; merged: o/r#5 (5555555)" : undefined;
        await tx.update(messages).set({
          createdAt: new Date(start + (i - 3) * 60_000 + (i === 4 ? 24 * 3_600_000 : 0)), content,
        }).where(eq(messages.id, row.id));
      }
      await tx.update(tasks).set({ mergedPrs: [
        { repo: "O/R", number: 5, url: "https://github.com/O/R/pull/5", merge_commit: "5".repeat(40) },
      ] }).where(eq(tasks.id, task.id));
    });
  }
  const result = await api.taskTrends(page, query);
  expect(result.error).toBeUndefined();
  expect(result.body.days).toHaveLength(7);
  expect(result.body.days.at(-2)).toMatchObject({ date: "2026-10-31", asks: 2, waited_ms: 120000, done: 0 });
  expect(result.body.days.at(-1)).toMatchObject({ date: "2026-11-01", done: 2, merged: 1, asks: 0, waited_ms: 0 });
  expect(result.body.by_agent).toEqual([]);
  const previous = await api.taskTrends(page, query.replace("11-01", "10-31"));
  expect(previous.body.by_agent).toEqual([{ handle: agent.handle, asks: 2, waited_ms: 120000 }]);
  const daily = await api.taskDay(page, "?since=2026-11-01T07:00:00Z&until=2026-11-02T08:00:00Z");
  expect(daily.body.entries.filter((item) => item.kind === "done")).toHaveLength(2);
});

it("includes more than 50 overlapping Runs and clips elapsed time at the selected day end or the current instant", async () => {
  await database.db.transaction(async (tx) => {
    const end = Date.parse("2026-11-02T08:00:00Z");
    for (let index = 0; index < 52; index++) {
      await startRun(tx, workspace, { status: "failed", startedAt: new Date(end - 1000), endedAt: new Date(end + 1000) });
    }
    await startRun(tx, workspace, { startedAt: new Date(end) });
  });
  const result = await api.workspaceUsage(page, usage);
  expect(result.error).toBeUndefined();
  expect(result.body.days.at(-1)?.by_agent[0]).toMatchObject({ summary: { runs: 52 }, elapsed_ms: 52000 });
  const current = await api.workspaceUsage(page, usage.replace("11-01", "11-02"));
  expect(current.body.days.at(-2)?.by_agent[0]?.elapsed_ms).toBe(52000);
  expect(current.body.days.at(-1)?.by_agent[0]?.elapsed_ms).toBe(7200000);
  expect((await api.workspaceUsage(workspace.agent, "?period=7d")).body.days.at(-1)?.by_agent[0]).not.toHaveProperty("elapsed_ms");
});
