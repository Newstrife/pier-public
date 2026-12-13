import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "../db/client.ts";
import { conversationMembers, mcpGrants } from "../db/schema.ts";
import { createActor, createRealPgDatabase, seedWorkspace, startRun, type RealPgDatabase } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient } from "../http/testing.ts";
import { createMcpConnections, sentryConnection } from "./connections.ts";

let real: RealPgDatabase;
let database: Database;

beforeAll(async () => {
  real = await createRealPgDatabase();
  database = real.connect({ maxConnections: 8 });
});
afterAll(async () => {
  await real.drop();
});

describe("two requests for the same grant, approved at the same moment", () => {
  it("give one grant: the approvals happen one after the other, and the later one finds its request overtaken", async () => {
    const mcp = createMcpConnections([sentryConnection({ organization: "acme", project: "web", token: "sntryu_one", tools: ["get_issue", "find_issues"] })]);
    const app = createApp({ db: database.db, isDraining: () => false, mcp });
    const api = apiClient(app);
    const workspace = await database.db.transaction(seedWorkspace);
    const scout = await database.db.transaction(async (tx) => {
      const made = await createActor(tx, "agent", { defaultRunnerId: workspace.runnerId, runtime: "claude" });
      await tx.insert(conversationMembers).values({ conversationId: workspace.channelId, actorId: made.id });
      return made;
    });

    for (let round = 0; round < 5; round += 1) {
      const asked = [];
      for (const tools of [["get_issue"], ["find_issues"]]) {
        const task = (await api.createTask(workspace.owner, { title: `Round ${round}`, home: `#${workspace.channelName}`, assignee: scout.handle })).body.task;
        const run = await database.db.transaction((tx) =>
          startRun(tx, workspace, { agentId: scout.id, taskId: task.id, targetConversationId: task.workroom_conversation_id, status: "running" }),
        );
        await api.updateTask(run.asRun, task.ref, { status: "in_progress" });
        const waiting = await api.updateTask(run.asRun, task.ref, {
          status: "waiting",
          waiting_on: "approval",
          waiting_action: { kind: "grant_mcp", connection: "sentry", tools, for_agent: true },
        });
        asked.push({ ref: task.ref, eventId: waiting.body.task.waiting_event_id, asRun: run.asRun });
      }
      const decided = await Promise.all(asked.map((each) => api.decideTask(workspace.owner, each.ref, "approve", { waiting_event_id: each.eventId })));
      expect(decided.map((each) => each.status)).toEqual([200, 200]);

      const live = await database.db.select().from(mcpGrants).where(and(eq(mcpGrants.agentId, scout.id), isNull(mcpGrants.revokedAt)));
      expect(live).toHaveLength(1);
      const all = await database.db.select().from(mcpGrants).where(eq(mcpGrants.agentId, scout.id));
      // One more row a round: the request that came second gave nothing, and replaced nothing.
      expect(all).toHaveLength(round + 1);
      for (const each of asked) await api.updateTask(each.asRun, each.ref, { status: "done", result: "Done." });
    }
  });
});
