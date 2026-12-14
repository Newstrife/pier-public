import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type {
  ConversationContextResponse,
  ConversationUsageResponse,
  ConversationUsageSummaryResponse,
  RunContextPartsDto,
} from "@pier/shared/protocol";

import type { Database } from "../db/client.ts";
import { runTurnUsage } from "../db/schema.ts";
import { createActor, createConversation, createPgliteDatabase, emptyDatabase, seedWorkspace, startRun, type TestActor, type Workspace } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient } from "../http/testing.ts";
import type { RunLogs } from "../runs/runLogs.ts";
import { writeTraces } from "../runs/wakeTraces.ts";
import { CURRENT_PRICE_VERSION } from "./prices.ts";

let database: Database;
let workspace: Workspace;
let api: ApiClient;
let conversation: { readonly id: string };
const asked: { runnerId: string; runIds: readonly string[] }[] = [];
let answer: Awaited<ReturnType<RunLogs["context"]>> = { missing: "not_supported" };

const runLogs: RunLogs = {
  read: () => Promise.reject(new Error("not here")),
  context: (runnerId, runIds) => {
    asked.push({ runnerId, runIds });
    return Promise.resolve(answer);
  },
  mcp: () => Promise.reject(new Error("not here")),
  answered: () => undefined,
  ready: () => undefined,
  disconnected: () => undefined,
};

beforeAll(async () => {
  database = await createPgliteDatabase();
});
afterAll(async () => {
  await database.close();
});
beforeEach(async () => {
  await emptyDatabase(database.db);
  workspace = await database.db.transaction(seedWorkspace);
  conversation = await database.db.transaction((tx) => createConversation(tx, { kind: "private" }, [workspace.ownerId, workspace.agentId]));
  api = apiClient(createApp({ db: database.db, isDraining: () => false, runLogs }));
  asked.length = 0;
});

const get = async <T>(caller: TestActor, path: string, status = 200): Promise<T> => {
  const result = await api.call<T>(caller.token, "GET", `/api/conversations/${encodeURIComponent(conversation.id)}/usage${path}`);
  expect(result.status).toBe(status);
  return result.body;
};

const run = (values: Parameters<typeof startRun>[2] = {}) =>
  database.db.transaction((tx) =>
    startRun(tx, workspace, { status: "stopped", runtime: "claude", priceVersion: CURRENT_PRICE_VERSION, targetConversationId: conversation.id, ...values }),
  );

describe("a conversation's usage", () => {
  it("adds up the Runs started for it, says how each began and what led to it, and is not found by those who cannot see it", async () => {
    const said = await api.send(workspace.owner, conversation.id, "Look into the slow page");
    expect(said.status).toBe(201);
    const messageId = said.body.message?.id ?? "";
    const fresh = await run({ sessionStart: "fresh", inputNewTokens: 1_000, outputTokens: 100, startedAt: new Date("2026-12-13T08:00:00Z") });
    const resumed = await run({ sessionStart: "resumed", inputNewTokens: 200, outputTokens: 20, lastContextTokens: 50_000, startedAt: new Date("2026-12-13T09:00:00Z") });
    const old = await run({ inputNewTokens: 5, outputTokens: 0, startedAt: new Date("2026-12-12T09:00:00Z") });
    // Elsewhere: not counted here.
    await database.db.transaction((tx) => startRun(tx, workspace, { status: "stopped", inputNewTokens: 9_999, outputTokens: 0 }));
    await database.db.insert(runTurnUsage).values([
      { runId: fresh.id, turnSeq: 1, endedAt: new Date(), inputTokens: 500, outputTokens: 50 },
      { runId: fresh.id, turnSeq: 3, endedAt: new Date(), inputTokens: 1_000, outputTokens: 100 },
    ]);
    const base = { agentId: workspace.agentId, conversationId: conversation.id, runId: fresh.id };
    await writeTraces(
      database.db,
      [
        { ...base, step: "run_started", sources: [messageId], detail: { from_human: true, resumed: false } },
        { ...base, step: "delivered", sources: [messageId], detail: { starts_turn: true } },
        { ...base, step: "delivered", detail: { starts_turn: false } },
        { ...base, step: "turn_end", turnSeq: 1 },
      ],
      new Date(),
    );

    const summary = await get<ConversationUsageSummaryResponse>(workspace.owner, "/summary");
    expect(summary.total.runs).toBe(3);
    expect(summary.total.tokens.input.value).toBe(1_205);

    const usage = await get<ConversationUsageResponse>(workspace.owner, "");
    expect(usage.starts).toEqual({ fresh: 1, fresh_cold: 0, resumed: 1, unknown: 1 });
    expect(usage.turns).toEqual({ value: 3, status: "partial" });
    expect(usage.runs.map((one) => [one.id, one.session_start, one.turns, one.last_context_tokens])).toEqual([
      [resumed.id, "resumed", null, 50_000],
      [fresh.id, "fresh", 3, null],
      [old.id, null, null, null],
    ]);
    const first = usage.runs[1];
    expect(first?.agent_handle).toBe(workspace.agent.handle);
    const source = { id: messageId, conv_seq: 1, author_handle: workspace.owner.handle, created_at: said.body.message?.created_at, kind: "chat" };
    expect(first?.started_by).toEqual({ messages: [source], from_human: true, retry: null });
    expect(first?.later_deliveries).toEqual({ woke: 1, joined: 1 });
    expect(first?.timeline.deliveries.map((one) => [one.started_run, one.starts_turn, one.source.messages.length])).toEqual([
      [true, null, 1],
      [false, true, 1],
      [false, false, 0],
    ]);
    expect(first?.timeline.turns).toEqual([{ seq: 1, started_at: null, ended_at: expect.any(String), outcome: null }]);
    expect(usage.runs[0]?.timeline).toEqual({ deliveries: [], turns: [], trimmed: false });
    // Nothing recorded of how the others began: unknown, not none.
    expect(usage.runs[0]?.started_by).toBeNull();
    expect(usage.runs[0]?.later_deliveries).toBeNull();

    const stranger = await database.db.transaction((tx) => createActor(tx, "human"));
    await get(stranger, "/summary", 404);
    await get(stranger, "", 404);
  });

  it("shows no Run for a conversation that has none", async () => {
    const summary = await get<ConversationUsageSummaryResponse>(workspace.owner, "/summary");
    expect(summary.total.runs).toBe(0);
  });
});

describe("what a conversation's transcripts record", () => {
  const parts: RunContextPartsDto = { input: { memory: 10 }, tool_output: [], text: 1, reasoning: 0, sub_agents: 0, compactions: 0, partial: false };

  it("is asked of each Run's machine, and says why a Run has none", async () => {
    const one = await run({ startedAt: new Date("2026-12-13T08:00:00Z") });
    const two = await run({ startedAt: new Date("2026-12-13T09:00:00Z") });
    answer = { runs: new Map([[one.id, parts]]) };
    const context = await get<ConversationContextResponse>(workspace.owner, "/context");
    expect(asked).toEqual([{ runnerId: workspace.runnerId, runIds: [two.id, one.id] }]);
    expect(context).toEqual({ conversation_id: conversation.id, runs_total: 2, runs: [{ run_id: two.id, missing: "no_transcript" }, { run_id: one.id, parts }] });

    answer = { missing: "runner_offline" };
    const offline = await get<ConversationContextResponse>(workspace.owner, "/context");
    expect(offline.runs.map((each) => each.missing)).toEqual(["runner_offline", "runner_offline"]);
  });

  it("is only for those who may read transcripts", async () => {
    await get(workspace.agent, "/context", 403);
    expect(asked).toEqual([]);
  });
});
