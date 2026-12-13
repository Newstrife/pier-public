import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { MCP_ENTRY_FEATURE, type RunDeliverFrame, type RunStartFrame, type ServerFrame } from "@pier/shared/protocol";

import type { Database } from "../db/client.ts";
import { createPgliteDatabase, emptyDatabase, seedWorkspace, type Workspace } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient } from "../http/testing.ts";
import { createOrchestrator, type Orchestrator } from "../runs/orchestrator.ts";
import { createMcpConnections, sentryConnection, type McpConnection } from "./connections.ts";

/**
 * What the server tells a Run's daemon of the remote MCP servers the Run may call (`run:deliver`'s `mcp`), which is
 * what its session is given the entry for.
 */

const sentry = sentryConnection({ organization: "acme", project: "web", token: "sntryu_one", tools: ["get_issue", "whoami"] });

let database: Database;
let workspace: Workspace;
let orchestrator: Orchestrator;
let app: ReturnType<typeof createApp>;
let api: ApiClient;
let sent: ServerFrame[];
let now: Date;

function build(connections: readonly McpConnection[]): void {
  const mcp = createMcpConnections(connections);
  orchestrator = createOrchestrator({ db: database.db, send: (_runnerId, frame) => {
      sent.push(frame);
      return true;
    }, config: { now: () => now }, mcp });
  app = createApp({
      db: database.db,
      isDraining: () => false,
      mcp,
      now: () => now,
      onMessageSent: (message) => orchestrator.messageSent(message),
      onTaskChanged: (change) => {
        if (change.endedRun !== undefined) orchestrator.runEnded(change.endedRun);
        orchestrator.taskChanged();
      },
      isRunnerOnline: () => true,
  });
  api = apiClient(app);
}

const readyAs = (features: string[]) => orchestrator.handleFrame(workspace.runnerId, { type: "runner:ready", runner_version: "test", active_run_ids: [], features });
const starts = () => sent.filter((frame): frame is RunStartFrame => frame.type === "run:start");
const deliveriesTo = (runId: string | undefined) => sent.filter((frame): frame is RunDeliverFrame => frame.type === "run:deliver" && frame.run_id === runId);

/** The owner says something to the agent in the channel, and the server acts on it. */
async function mention(text: string): Promise<void> {
  expect((await api.send(workspace.owner, `#${workspace.channelName}`, `@${workspace.agent.handle} ${text}`)).status).toBe(201);
  await orchestrator.reconcile();
}

beforeAll(async () => {
  database = await createPgliteDatabase();
});
afterAll(async () => {
  await database.close();
});
beforeEach(async () => {
  await emptyDatabase(database.db);
  workspace = await database.db.transaction(seedWorkspace);
  sent = [];
  now = new Date("2026-12-14T00:00:00Z");
  build([sentry]);
});
afterEach(async () => {
  await orchestrator.stop();
});

describe("what a Run's daemon is told of the remote MCP servers the Run may call", () => {
  it("is nothing before a grant, the connection once the agent has one that holds, and nothing again once it is revoked", async () => {
    await readyAs([MCP_ENTRY_FEATURE]);
    await mention("hello");
    const inChannel = starts()[0]?.run_id;
    expect(deliveriesTo(inChannel).map((frame) => frame.mcp)).toEqual([[]]);

    // A Task of the agent's, whose own Run asks for a grant for the agent everywhere; the owner approves.
    const task = (await api.createTask(workspace.owner, { title: "Look into the errors", home: `#${workspace.channelName}`, assignee: workspace.agent.handle })).body.task;
    await orchestrator.reconcile();
    const ofTask = starts()[1]?.run_id ?? "";
    expect(deliveriesTo(ofTask).map((frame) => frame.mcp)).toEqual([[]]);
    const asRun = { token: workspace.runnerToken, runId: ofTask };
    expect((await api.updateTask(asRun, task.ref, { status: "in_progress" })).status).toBe(200);
    const asked = await api.updateTask(asRun, task.ref, { status: "waiting", waiting_on: "approval", waiting_action: { kind: "grant_mcp", connection: "sentry", tools: ["get_issue"], for_agent: true } });
    expect(asked.status).toBe(200);
    expect((await api.decideTask(workspace.owner, task.ref, "approve", { waiting_event_id: asked.body.task.waiting_event_id })).status).toBe(200);
    await orchestrator.reconcile();

    // The approval wakes the Task's Run, and what is said next in the channel reaches the Run there: both are told.
    expect(deliveriesTo(ofTask).at(-1)?.mcp).toEqual([{ name: "sentry", tools: ["get_issue"] }]);
    await mention("and now?");
    expect(deliveriesTo(inChannel).at(-1)?.mcp).toEqual([{ name: "sentry", tools: ["get_issue"] }]);

    const revoked = await app.request("/api/mcp/grants/revoke", {
      method: "POST",
      headers: { authorization: `Bearer ${workspace.owner.token}`, "content-type": "application/json" },
      body: JSON.stringify({ agent: workspace.agent.handle, connection: "sentry" }),
    });
    expect(revoked.status).toBe(200);
    await mention("and after that?");
    expect(deliveriesTo(inChannel).at(-1)?.mcp).toEqual([]);
  });

  it("is left out for a daemon that does not say it heeds it, and on a server with no connection", async () => {
    await readyAs([]);
    await mention("hello");
    expect(deliveriesTo(starts()[0]?.run_id)).toHaveLength(1);
    expect("mcp" in (deliveriesTo(starts()[0]?.run_id)[0] ?? {})).toBe(false);

    await orchestrator.stop();
    build([]);
    await readyAs([MCP_ENTRY_FEATURE]);
    await mention("hello again");
    const last = sent.filter((frame): frame is RunDeliverFrame => frame.type === "run:deliver").at(-1);
    expect(last?.text).toContain("hello again");
    expect("mcp" in (last ?? {})).toBe(false);
  });
});
