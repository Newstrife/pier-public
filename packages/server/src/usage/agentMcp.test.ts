import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AGENT_MCP_WINDOW, RUN_MCP_LIMITS, type AgentMcpResponse, type ConversationDto, type RunMcpReading } from "@pier/shared/protocol";

import type { Database } from "../db/client.ts";
import { createActor, createConversation, createPgliteDatabase, emptyDatabase, insertTask, seedWorkspace, startRun, type TestActor, type Workspace } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient } from "../http/testing.ts";
import type { RunLogs } from "../runs/runLogs.ts";
import { askMachines, summarizeAgentMcp, type McpAnswer, type McpRun } from "./agentMcp.ts";

const CHANNEL: ConversationDto = { id: "c1", kind: "channel", name: "dev", target: "#dev" };
const runOf = (id: string, runtime: string | null, conversation: ConversationDto | null = CHANNEL, runner = "mini"): McpRun => ({
  id,
  runnerId: `${runner}-id`,
  runnerName: runner,
  runtime,
  conversation,
});
const reading = (runId: string, calls: RunMcpReading["calls"] = [], more: Partial<RunMcpReading> = {}): RunMcpReading => ({
  run_id: runId,
  calls,
  unmarked: 0,
  partial: false,
  ...more,
});

describe("summarizeAgentMcp", () => {
  it("is empty with no gap when every Run was read whole on a runtime that names its MCP calls", () => {
    const runs = [runOf("r1", "claude"), runOf("r2", "pi")];
    expect(summarizeAgentMcp(runs, new Map([["r1", reading("r1")], ["r2", reading("r2")]]), 0, 2)).toEqual({
      days: AGENT_MCP_WINDOW.days,
      runs_total: 2,
      runs_read: 2,
      servers: [],
      gaps: [],
    });
  });

  it("adds up by server and tool, newest first, and names where the last call was made", () => {
    const task: ConversationDto = { id: "t1", kind: "task", name: null, target: "T-7" };
    const runs = [runOf("r1", "claude"), runOf("r2", "claude", task)];
    const answers = new Map<string, McpAnswer>([
      ["r1", reading("r1", [{ server: "github", tool: "create_issue", calls: 2, last_at: "2026-12-13T10:00:00.000Z" }])],
      [
        "r2",
        reading("r2", [
          { server: "linear", tool: "list_issues", calls: 1, last_at: "2026-12-13T09:00:00.000Z" },
          { server: "github", tool: "get_pr", calls: 1, last_at: "2026-12-13T11:00:00.000Z" },
          { server: "github", tool: "create_issue", calls: 1, last_at: "2026-12-13T08:00:00.000Z" },
        ]),
      ],
    ]);
    expect(summarizeAgentMcp(runs, answers, 0, 2).servers).toEqual([
      {
        server: "github",
        calls: 4,
        last_at: "2026-12-13T11:00:00.000Z",
        last_conversation: task,
        tools: [
          { tool: "get_pr", calls: 1, last_at: "2026-12-13T11:00:00.000Z" },
          { tool: "create_issue", calls: 3, last_at: "2026-12-13T10:00:00.000Z" },
        ],
      },
      { server: "linear", calls: 1, last_at: "2026-12-13T09:00:00.000Z", last_conversation: task, tools: [{ tool: "list_issues", calls: 1, last_at: "2026-12-13T09:00:00.000Z" }] },
    ]);
  });

  it("keeps the count and time of a last call made where the caller does not look, and puts no earlier place in its stead", () => {
    const runs = [runOf("seen", "claude"), runOf("hidden", "claude", null)];
    const answers = new Map<string, McpAnswer>([
      ["seen", reading("seen", [{ server: "github", tool: "t", calls: 1, last_at: "2026-12-13T08:00:00.000Z" }])],
      ["hidden", reading("hidden", [{ server: "github", tool: "t", calls: 2, last_at: "2026-12-13T09:00:00.000Z" }])],
    ]);
    const [github] = summarizeAgentMcp(runs, answers, 0, 2).servers;
    expect(github).toMatchObject({ calls: 3, last_at: "2026-12-13T09:00:00.000Z", last_conversation: null });
  });

  it("keeps what is known on mixed runtimes and says each gap: old Codex transcripts, runtimes that do not say, cut ones, unread machines, older Runs", () => {
    const runs = [
      runOf("claude", "claude"),
      runOf("codex-new", "codex"),
      runOf("codex-old", "codex"),
      runOf("agy", "antigravity"),
      runOf("kimi", "kimi"),
      runOf("dsh", "dsh"),
      runOf("unknown", null),
      runOf("cut", "claude"),
      runOf("away", "claude", CHANNEL, "pro16"),
      runOf("gone", "claude"),
    ];
    const answers = new Map<string, McpAnswer>([
      ["claude", reading("claude")],
      ["codex-new", reading("codex-new", [{ server: "codex_apps", tool: "github.fetch_pr", calls: 3, last_at: "2026-12-13T10:00:00.000Z" }])],
      ["codex-old", reading("codex-old", [], { unmarked: 5 })],
      ["agy", reading("agy", [], { unmarked: 2 })],
      ["kimi", reading("kimi")],
      ["dsh", reading("dsh")],
      ["unknown", reading("unknown")],
      ["cut", reading("cut", [], { partial: true })],
      ["away", { missing: "runner_offline" }],
      ["gone", { missing: "no_transcript" }],
    ]);
    const summary = summarizeAgentMcp(runs, answers, 7, 17);
    expect(summary.runs_read).toBe(8);
    expect(summary.servers.map((server) => server.server)).toEqual(["codex_apps"]);
    expect(summary.gaps).toEqual([
      { reason: "unreported_runtime", runs: 1, runtime: "antigravity", runner: null },
      { reason: "unreported_runtime", runs: 1, runtime: "kimi", runner: null },
      { reason: "unreported_runtime", runs: 1, runtime: "dsh", runner: null },
      { reason: "unreported_runtime", runs: 1, runtime: null, runner: null },
      { reason: "unmarked", runs: 1, runtime: "codex", runner: null },
      { reason: "partial", runs: 1, runtime: null, runner: null },
      { reason: "runner_offline", runs: 1, runtime: null, runner: "pro16" },
      { reason: "no_transcript", runs: 1, runtime: null, runner: "mini" },
      { reason: "older_runs", runs: 7, runtime: null, runner: null },
    ]);
  });

  it("reads none when no machine answered", () => {
    const summary = summarizeAgentMcp([runOf("r1", "claude")], new Map([["r1", { missing: "timeout" }]]), 0, 1);
    expect(summary).toMatchObject({ runs_total: 1, runs_read: 0, servers: [], gaps: [{ reason: "timeout", runs: 1, runner: "mini" }] });
  });
});

const many = (count: number, runner = "mini") => Array.from({ length: count }, (_, i) => runOf(`${runner}-${i}`, "claude", CHANNEL, runner));

describe("askMachines", () => {
  it("asks each machine in batches, and a Run a machine kept no transcript of has none", async () => {
    const asked: { runnerId: string; runIds: readonly string[] }[] = [];
    const runLogs = {
      mcp: (runnerId: string, runIds: readonly string[]) => {
        asked.push({ runnerId, runIds });
        return Promise.resolve({ runs: new Map(runIds.slice(1).map((id) => [id, reading(id)])) });
      },
    } as unknown as RunLogs;
    const runs = [...many(RUN_MCP_LIMITS.runs + 1), ...many(1, "pro16")];
    const answers = await askMachines(runs, runLogs, Date.now() + 10_000);
    expect(asked.map((one) => [one.runnerId, one.runIds.length])).toEqual([
      ["mini-id", RUN_MCP_LIMITS.runs],
      ["pro16-id", 1],
      ["mini-id", 1],
    ]);
    expect(answers.get("mini-0")).toEqual({ missing: "no_transcript" });
    expect(answers.get("mini-1")).toEqual(reading("mini-1"));
    expect(answers.get("pro16-0")).toEqual({ missing: "no_transcript" });
  });

  it("does not ask a machine again once it is not there or too old, and starts no batch after the deadline", async () => {
    let asks = 0;
    const offline = { mcp: () => (asks++, Promise.resolve({ missing: "runner_offline" as const })) } as unknown as RunLogs;
    const answers = await askMachines(many(RUN_MCP_LIMITS.runs * 2), offline, Date.now() + 10_000);
    expect(asks).toBe(1);
    expect(answers.get(`mini-${RUN_MCP_LIMITS.runs}`)).toEqual({ missing: "runner_offline" });

    const late = await askMachines(many(1), { mcp: () => Promise.reject(new Error("not asked")) } as unknown as RunLogs, Date.now() - 1);
    expect(late.get("mini-0")).toEqual({ missing: "timeout" });
  });
});

describe("GET /api/agents/:handle/mcp", () => {
  let database: Database;
  let workspace: Workspace;
  let api: ApiClient;
  let answer: (runIds: readonly string[]) => Awaited<ReturnType<RunLogs["mcp"]>>;
  const runLogs: RunLogs = {
    read: () => Promise.reject(new Error("not here")),
    context: () => Promise.reject(new Error("not here")),
    mcp: (_runnerId, runIds) => Promise.resolve(answer(runIds)),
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
    api = apiClient(createApp({ db: database.db, isDraining: () => false, runLogs }));
    answer = () => ({ runs: new Map() });
  });

  const get = async (caller: TestActor, status = 200): Promise<AgentMcpResponse> => {
    const result = await api.call<AgentMcpResponse>(caller.token, "GET", `/api/agents/${workspace.agent.handle}/mcp`);
    expect(result.status).toBe(status);
    return result.body;
  };

  it("is empty for an agent with no Runs, and only for the owner and admin agents", async () => {
    expect(await get(workspace.owner)).toEqual({ days: AGENT_MCP_WINDOW.days, runs_total: 0, runs_read: 0, servers: [], gaps: [] });
    await get(workspace.agent, 403);
  });

  it("names no place an admin agent does not see, the Task under a private Home, nor an earlier one it does", async () => {
    const admin = await database.db.transaction((tx) => createActor(tx, "agent", { role: "admin", defaultRunnerId: workspace.runnerId, runtime: "claude" }));
    const { home, task } = await database.db.transaction(async (tx) => {
      const privateHome = await createConversation(tx, { kind: "private" }, [workspace.ownerId, workspace.agentId]);
      return { home: privateHome, task: await insertTask(tx, workspace.ownerId, { homeId: privateHome.id }) };
    });
    await database.db.transaction((tx) => startRun(tx, workspace, { status: "stopped", runtime: "claude", startedAt: new Date(Date.now() - 60_000) }));
    const hidden = await database.db.transaction((tx) => startRun(tx, workspace, { status: "stopped", runtime: "claude", targetConversationId: task.workroomId }));
    answer = (runIds) => ({
      runs: new Map(
        runIds.map((id) => [
          id,
          reading(id, [{ server: "github", tool: "create_issue", calls: 1, last_at: id === hidden.id ? "2026-12-13T11:00:00.000Z" : "2026-12-13T10:00:00.000Z" }]),
        ]),
      ),
    });

    const byAdmin = await get(admin as TestActor);
    expect(byAdmin.servers).toEqual([
      { server: "github", calls: 2, last_at: "2026-12-13T11:00:00.000Z", last_conversation: null, tools: [{ tool: "create_issue", calls: 2, last_at: "2026-12-13T11:00:00.000Z" }] },
    ]);
    expect(JSON.stringify(byAdmin)).not.toContain(task.workroomId);
    expect(JSON.stringify(byAdmin)).not.toContain(home.id);
    expect(JSON.stringify(byAdmin)).not.toContain(`T-${task.number}`);

    const byOwner = await get(workspace.owner);
    expect(byOwner.servers[0]?.last_conversation).toMatchObject({ id: task.workroomId, target: `T-${task.number}` });
  });
});
