import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { RUN_ID_HEADER, type McpCallsResponse, type TaskDto } from "@pier/shared/protocol";

import type { Database } from "../db/client.ts";
import { conversationMembers, mcpCalls } from "../db/schema.ts";
import { createActor, createConversation, createPgliteDatabase, seedWorkspace, setRunStatus, startRun, type TestActor, type Workspace } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient } from "../http/testing.ts";
import { createMcpConnections, sentryConnection, type McpConnection } from "./connections.ts";
import { httpMcpUpstream } from "./upstream.ts";

const TOOLS = ["find_issues", "get_issue", "whoami"];
const TOKEN = "sntryu_one";
const sentry = (values: Partial<{ organization: string; project: string; token: string }> = {}): McpConnection =>
  sentryConnection({ organization: "acme", project: "web", token: TOKEN, tools: TOOLS, ...values });

interface Sent {
  readonly method: string;
  readonly url: string;
  readonly redirect: string | undefined;
  readonly headers: Headers;
  readonly rpc: { readonly method?: string; readonly params?: Record<string, unknown> } | undefined;
}

/** A stand-in for Sentry's MCP server: what it was sent, and how it answers. */
function fakeSentry() {
  const sent: Sent[] = [];
  const how = {
    /** Answer requests as an event stream instead of JSON. */
    stream: false,
    /** Open a session at `initialize`, as a server that keeps one does. */
    session: undefined as string | undefined,
    /** Answer `tools/call` with this HTTP status instead. */
    callStatus: undefined as number | undefined,
    /** Answer `tools/call` with this JSON-RPC error instead. */
    callError: undefined as { code: number; message: string } | undefined,
  };
  const answer = (id: unknown, result: unknown, headers: Record<string, string> = {}): Response => {
    const message = JSON.stringify({ jsonrpc: "2.0", id, result });
    return how.stream
      ? new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress" })}\n\nevent: message\ndata: ${message}\n\n`, { headers: { "content-type": "text/event-stream", ...headers } })
      : new Response(message, { headers: { "content-type": "application/json", ...headers } });
  };
  const send: typeof fetch = (input, init) => {
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as { id?: unknown; method?: string; params?: Record<string, unknown> }) : undefined;
    sent.push({ method: init?.method ?? "GET", url: String(input), redirect: init?.redirect, headers: new Headers(init?.headers), rpc: body });
    if (init?.method === "DELETE") return Promise.resolve(new Response(null, { status: 204 }));
    switch (body?.method) {
      case "initialize":
        return Promise.resolve(answer(body.id, { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "sentry", version: "0" } }, how.session === undefined ? {} : { "mcp-session-id": how.session }));
      case "notifications/initialized":
        return Promise.resolve(new Response(null, { status: 202 }));
      case "tools/list":
        // Upstream offers more than was checked: `update_issue` must never be listed or called.
        return Promise.resolve(answer(body.id, { tools: [...TOOLS, "update_issue"].map((name) => ({ name, description: `Sentry's ${name}`, inputSchema: { type: "object" } })) }));
      case "tools/call":
        if (how.callStatus !== undefined) return Promise.resolve(new Response(`denied for ${TOKEN}`, { status: how.callStatus }));
        if (how.callError !== undefined) return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, error: how.callError }), { headers: { "content-type": "application/json" } }));
        return Promise.resolve(answer(body.id, { content: [{ type: "text", text: `answer of ${String(body.params?.name)}` }] }));
      default:
        return Promise.resolve(new Response(null, { status: 400 }));
    }
  };
  return { sent, how, send, calls: () => sent.filter((each) => each.rpc?.method === "tools/call") };
}

let database: Database;
let workspace: Workspace;
let scout: TestActor;
let other: TestActor;
let clock: Date;
let app: ReturnType<typeof createApp>;
let api: ApiClient;
let upstream: ReturnType<typeof fakeSentry>;

type AsRun = { readonly token: string; readonly runId: string };
interface Held {
  readonly task: TaskDto;
  readonly asRun: AsRun;
}
type Rpc = { readonly result?: Record<string, unknown>; readonly error?: { readonly code: number; readonly message: string } };

const build = (connections: readonly McpConnection[]): void => {
  app = createApp({ db: database.db, isDraining: () => false, mcp: createMcpConnections(connections), mcpUpstream: httpMcpUpstream({ fetch: upstream.send }), now: () => clock });
  api = apiClient(app);
};

async function taskOf(agent: TestActor, title = "Look into the errors"): Promise<Held> {
  const created = await api.createTask(workspace.owner, { title, home: `#${workspace.channelName}`, assignee: agent.handle });
  const task = created.body.task;
  const run = await database.db.transaction((tx) =>
    startRun(tx, workspace, { agentId: agent.id, taskId: task.id, targetConversationId: task.workroom_conversation_id, status: "running" }),
  );
  await api.updateTask(run.asRun, task.ref, { status: "in_progress" });
  return { task, asRun: run.asRun };
}

/** The agent asks in the Task and the owner approves: a grant for the Task, or for the agent everywhere. */
async function granted(held: Held, tools: readonly string[], forAgent = false): Promise<void> {
  const asked = await api.updateTask(held.asRun, held.task.ref, {
    status: "waiting",
    waiting_on: "approval",
    waiting_action: { kind: "grant_mcp", connection: "sentry", tools, ...(forAgent ? { for_agent: true } : {}) },
  });
  expect(asked.status).toBe(200);
  expect((await api.decideTask(workspace.owner, held.task.ref, "approve", { waiting_event_id: asked.body.task.waiting_event_id })).status).toBe(200);
}

const post = (asRun: AsRun | { readonly token: string }, message: unknown, connection = "sentry"): Promise<Response> =>
  Promise.resolve(
    app.request(`/api/mcp/${connection}`, {
      method: "POST",
      headers: { authorization: `Bearer ${asRun.token}`, "content-type": "application/json", ...("runId" in asRun ? { [RUN_ID_HEADER]: asRun.runId } : {}) },
      body: JSON.stringify(message),
    }),
  );

async function rpc(asRun: AsRun, method: string, params?: unknown): Promise<Rpc> {
  const response = await post(asRun, { jsonrpc: "2.0", id: 7, method, ...(params === undefined ? {} : { params }) });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("application/json");
  return (await response.json()) as Rpc;
}

/** Calls a tool, a second after whatever came before, so that the calls recorded have an order. */
const call = (asRun: AsRun, name: string, args: Record<string, unknown> = { issue: "WEB-1" }): Promise<Rpc> => {
  clock = new Date(clock.getTime() + 1000);
  return rpc(asRun, "tools/call", { name, arguments: args });
};
const textOf = (answer: Rpc): string => ((answer.result?.content as { text: string }[] | undefined) ?? []).map((part) => part.text).join("\n");
const refusedWith = (answer: Rpc): string => (answer.result?.isError === true ? textOf(answer) : "");
const listed = async (asRun: AsRun): Promise<string[]> => (((await rpc(asRun, "tools/list")).result?.tools as { name: string }[] | undefined) ?? []).map((tool) => tool.name);

/** What was recorded for an agent, oldest first: the tool, then why it was refused or `ok`. */
async function recorded(agent: TestActor): Promise<string[]> {
  const rows = await database.db.select().from(mcpCalls).where(eq(mcpCalls.agentId, agent.id)).orderBy(desc(mcpCalls.calledAt), desc(mcpCalls.id));
  return rows.toReversed().map((row) => `${row.tool}: ${row.refused ?? "ok"}`);
}

async function callsSeenBy(reader: { readonly token: string }, query = ""): Promise<McpCallsResponse["calls"]> {
  const response = await app.request(`/api/mcp/calls${query}`, { headers: { authorization: `Bearer ${reader.token}` } });
  expect(response.status).toBe(200);
  return ((await response.json()) as McpCallsResponse).calls;
}

beforeAll(async () => {
  database = await createPgliteDatabase();
});
afterAll(async () => {
  await database.close();
});
beforeEach(async () => {
  clock = new Date("2026-12-14T00:00:00Z");
  upstream = fakeSentry();
  workspace = await database.db.transaction(seedWorkspace);
  [scout, other] = await database.db.transaction(async (tx) => {
    const made = [];
    for (let index = 0; index < 2; index += 1) {
      const agent = await createActor(tx, "agent", { defaultRunnerId: workspace.runnerId, runtime: "claude" });
      await tx.insert(conversationMembers).values({ conversationId: workspace.channelId, actorId: agent.id });
      made.push(agent);
    }
    return made as [TestActor, TestActor];
  });
  build([sentry()]);
});

describe("the entry as an MCP server", () => {
  it("answers a Run in plain JSON, keeps no session, and is for a Run only", async () => {
    const held = await taskOf(scout);

    const started = await rpc(held.asRun, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude", version: "1" } });
    expect(started.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "pier-sentry" } });
    // A version this entry does not speak is answered with the newest it does.
    expect((await rpc(held.asRun, "initialize", { protocolVersion: "1999-01-01" })).result?.protocolVersion).toBe("2025-11-25");

    // A notification gets 202 and no body; there is no stream to GET and no session to DELETE.
    const noted = await post(held.asRun, { jsonrpc: "2.0", method: "notifications/initialized" });
    expect([noted.status, await noted.text()]).toEqual([202, ""]);
    for (const method of ["GET", "DELETE"]) {
      const response = await app.request("/api/mcp/sentry", { method, headers: { authorization: `Bearer ${held.asRun.token}`, [RUN_ID_HEADER]: held.asRun.runId } });
      expect([response.status, response.headers.get("allow")]).toEqual([405, "POST"]);
    }

    expect((await rpc(held.asRun, "ping")).result).toEqual({});
    expect((await rpc(held.asRun, "resources/list")).error?.code).toBe(-32601);
    expect(((await (await post(held.asRun, [{ jsonrpc: "2.0", id: 1, method: "ping" }])).json()) as Rpc).error?.code).toBe(-32600);
    expect((await rpc(held.asRun, "tools/call", { arguments: {} })).error?.code).toBe(-32602);

    // With an agent's own token and no Run, as the owner, and for a connection that does not exist.
    expect((await post({ token: scout.token }, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(403);
    expect((await post({ token: workspace.owner.token }, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(403);
    expect((await post(held.asRun, { jsonrpc: "2.0", id: 1, method: "ping" }, "github")).status).toBe(400);
    // None of this reached upstream or was recorded as a call.
    expect(upstream.sent).toEqual([]);
    expect(await recorded(scout)).toEqual([]);
  });
});

describe("a call under a grant for one Task", () => {
  it("lets the agent that was granted call the granted tools, and refuses another agent and other tools", async () => {
    const mine = await taskOf(scout);
    const theirs = await taskOf(other, "Another Task");

    // Before any grant: nothing is listed, and upstream is not asked.
    expect(await listed(mine.asRun)).toEqual([]);
    expect(upstream.sent).toEqual([]);

    await granted(mine, ["get_issue", "whoami"]);
    expect(await listed(mine.asRun)).toEqual(["get_issue", "whoami"]);
    expect(await listed(theirs.asRun)).toEqual([]);

    const answer = await call(mine.asRun, "get_issue", { issue: "WEB-1", secret: "in-the-arguments" });
    expect(textOf(answer)).toBe("answer of get_issue");
    expect(answer.result?.isError).toBeUndefined();
    const [forwarded] = upstream.calls();
    expect(forwarded?.url).toBe("https://mcp.sentry.dev/mcp/acme/web?skills=inspect");
    expect(forwarded?.redirect).toBe("error");
    expect(forwarded?.headers.get("authorization")).toBe(`Sentry-Bearer ${TOKEN}`);
    expect(forwarded?.headers.get("mcp-protocol-version")).toBe("2025-06-18");
    expect(forwarded?.rpc?.params).toEqual({ name: "get_issue", arguments: { issue: "WEB-1", secret: "in-the-arguments" } });

    // Another agent, a tool outside the grant, and a tool upstream has that was never checked: none reaches upstream.
    expect(refusedWith(await call(theirs.asRun, "get_issue"))).toContain("you have no grant to call Sentry here");
    const outside = refusedWith(await call(mine.asRun, "find_issues"));
    expect(outside).toContain("does not include find_issues. It allows: get_issue, whoami.");
    expect(outside).toContain("pier mcp request sentry --task T-n --tools find_issues");
    expect(refusedWith(await call(mine.asRun, "update_issue"))).toContain("does not include update_issue");
    expect(upstream.calls()).toHaveLength(1);

    expect(await recorded(scout)).toEqual(["get_issue: ok", "find_issues: tool_not_granted", "update_issue: tool_not_granted"]);
    expect(await recorded(other)).toEqual(["get_issue: not_granted"]);
    // The record holds neither the arguments nor the answer nor the credential.
    const everything = JSON.stringify(await database.db.select().from(mcpCalls).where(eq(mcpCalls.agentId, scout.id)));
    expect(everything).not.toContain("in-the-arguments");
    expect(everything).not.toContain("answer of");
    expect(everything).not.toContain(TOKEN);
  });

  it("refuses the next call of an open session once the grant is revoked, ran out, or the Task is closed or handed on", async () => {
    const revoked = await taskOf(scout, "Revoked");
    await granted(revoked, ["get_issue"]);
    expect(textOf(await call(revoked.asRun, "get_issue"))).toBe("answer of get_issue");
    await app.request("/api/mcp/grants/revoke", {
      method: "POST",
      headers: { authorization: `Bearer ${workspace.owner.token}`, "content-type": "application/json" },
      body: JSON.stringify({ agent: scout.handle, connection: "sentry", task: revoked.task.ref }),
    });
    expect(refusedWith(await call(revoked.asRun, "get_issue"))).toContain("was ended (owner), and nothing brings it back");
    expect(await listed(revoked.asRun)).toEqual([]);

    const expired = await taskOf(scout, "Expired");
    await granted(expired, ["get_issue"]);
    const before = clock;
    clock = new Date(before.getTime() + 7 * 24 * 60 * 60 * 1000 - 2000);
    expect(textOf(await call(expired.asRun, "get_issue"))).toBe("answer of get_issue");
    expect(refusedWith(await call(expired.asRun, "get_issue"))).toContain("ran out on 2026-12-21T00:00:0");

    const handedOn = await taskOf(scout, "Handed on");
    await granted(handedOn, ["get_issue"]);
    await api.updateTask(workspace.owner, handedOn.task.ref, { assignee: other.handle });
    // Handing a Task on also ends its Run, which is refused before any grant is looked at.
    expect((await post(handedOn.asRun, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_issue" } })).status).toBe(409);
    // A Run of the same agent that is still live in that Task finds the grant ended.
    const stillThere = await database.db.transaction((tx) =>
      startRun(tx, workspace, { agentId: scout.id, taskId: handedOn.task.id, targetConversationId: handedOn.task.workroom_conversation_id, status: "running" }),
    );
    expect(refusedWith(await call(stillThere.asRun, "get_issue"))).toContain("was ended (task handed on)");

    const closed = await taskOf(scout, "Closed");
    await granted(closed, ["get_issue"]);
    await api.updateTask(closed.asRun, closed.task.ref, { status: "done", result: "Found it." });
    expect(refusedWith(await call(closed.asRun, "get_issue"))).toContain("was ended (task closed)");

    expect(upstream.calls()).toHaveLength(2);
    expect(await recorded(scout)).toEqual(["get_issue: ok", "get_issue: revoked", "get_issue: ok", "get_issue: expired", "get_issue: revoked", "get_issue: revoked"]);
  });

  it("refuses once the server calls upstream as another account, and when the connection is gone", async () => {
    const held = await taskOf(scout);
    await granted(held, ["get_issue"]);

    build([sentry({ token: "sntryu_two" })]);
    expect(refusedWith(await call(held.asRun, "get_issue"))).toContain("as another account than your grant was approved for");
    build([sentry({ project: "api" })]);
    expect(await listed(held.asRun)).toEqual([]);
    build([]);
    expect(refusedWith(await call(held.asRun, "get_issue"))).toContain("as another account");
    expect(await listed(held.asRun)).toEqual([]);
    expect(upstream.sent).toEqual([]);
    expect(await recorded(scout)).toEqual(["get_issue: account_changed", "get_issue: account_changed"]);
  });

  it("refuses a Run that has ended", async () => {
    const held = await taskOf(scout);
    await granted(held, ["get_issue"]);
    await setRunStatus(database.db, held.asRun.runId, "stopped");
    expect((await post(held.asRun, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_issue" } })).status).toBe(409);
    expect(await recorded(scout)).toEqual([]);
    expect(upstream.sent).toEqual([]);
  });
});

describe("a call under a grant for the agent wherever it works", () => {
  it("holds in every Task and outside Tasks, for that agent only, and is taken together with a Task's grant", async () => {
    const asked = await taskOf(scout, "Where it was asked");
    await granted(asked, ["get_issue"], true);
    const elsewhere = await taskOf(scout, "Another Task of the same agent");
    await granted(elsewhere, ["whoami"]);
    const outside = await database.db.transaction((tx) => startRun(tx, workspace, { agentId: scout.id, status: "running" }));
    const theirs = await taskOf(other, "Another agent's Task");

    expect(await listed(asked.asRun)).toEqual(["get_issue"]);
    expect(await listed(elsewhere.asRun)).toEqual(["get_issue", "whoami"]);
    expect(await listed(outside.asRun)).toEqual(["get_issue"]);
    expect(await listed(theirs.asRun)).toEqual([]);

    for (const asRun of [asked.asRun, elsewhere.asRun, outside.asRun]) {
      expect(textOf(await call(asRun, "get_issue"))).toBe("answer of get_issue");
    }
    expect(textOf(await call(elsewhere.asRun, "whoami"))).toBe("answer of whoami");
    expect(refusedWith(await call(outside.asRun, "whoami"))).toContain("does not include whoami. It allows: get_issue.");
    expect(refusedWith(await call(theirs.asRun, "get_issue"))).toContain("you have no grant");

    // Each call says which Run and Task it came from and which grant let it through.
    const seen = (await callsSeenBy(workspace.owner, `?agent=${scout.handle}`)).toReversed();
    expect(seen.map((each) => [each.tool, each.task, each.grant_scope, each.refused])).toEqual([
      ["get_issue", asked.task.ref, "agent", null],
      ["get_issue", elsewhere.task.ref, "agent", null],
      ["get_issue", null, "agent", null],
      ["whoami", elsewhere.task.ref, "task", null],
      ["whoami", null, null, "tool_not_granted"],
    ]);
    expect(seen[2]?.run_id).toBe(outside.asRun.runId);

    // Closing the Task it was asked in does not end it; the owner's revoking does, from the next call on.
    await api.updateTask(asked.asRun, asked.task.ref, { status: "done", result: "Done." });
    expect(textOf(await call(outside.asRun, "get_issue"))).toBe("answer of get_issue");
    await app.request("/api/mcp/grants/revoke", {
      method: "POST",
      headers: { authorization: `Bearer ${workspace.owner.token}`, "content-type": "application/json" },
      body: JSON.stringify({ agent: scout.handle, connection: "sentry" }),
    });
    expect(refusedWith(await call(outside.asRun, "get_issue"))).toContain("was ended (owner)");
    // The grant given for one Task is untouched.
    expect(await listed(elsewhere.asRun)).toEqual(["whoami"]);
  });

  it("names the Task's grant when both allow the tool, and goes on under the other when one is revoked", async () => {
    const held = await taskOf(scout);
    await granted(held, ["get_issue"], true);
    await granted(held, ["get_issue"]);

    expect(textOf(await call(held.asRun, "get_issue"))).toBe("answer of get_issue");
    await app.request("/api/mcp/grants/revoke", {
      method: "POST",
      headers: { authorization: `Bearer ${workspace.owner.token}`, "content-type": "application/json" },
      body: JSON.stringify({ agent: scout.handle, connection: "sentry", task: held.task.ref }),
    });
    expect(textOf(await call(held.asRun, "get_issue"))).toBe("answer of get_issue");
    expect((await callsSeenBy(workspace.owner, `?agent=${scout.handle}`)).toReversed().map((each) => each.grant_scope)).toEqual(["task", "agent"]);
  });
});

describe("reading the calls", () => {
  it("shows a call to whoever sees the conversation its Run worked in, and to nobody else", async () => {
    const held = await taskOf(scout);
    await granted(held, ["get_issue"], true);
    // A private conversation only the agent is in: the owner sees the Task the grant was asked in, not this.
    const hidden = await database.db.transaction(async (tx) => {
      const conversation = await createConversation(tx, { kind: "private" }, [scout.id]);
      return startRun(tx, workspace, { agentId: scout.id, targetConversationId: conversation.id, status: "running" });
    });
    await call(held.asRun, "get_issue");
    await call(hidden.asRun, "get_issue");

    const mine = await callsSeenBy(scout, `?agent=${scout.handle}`);
    expect(mine.map((each) => each.run_id)).toEqual([hidden.asRun.runId, held.asRun.runId]);
    for (const reader of [workspace.owner, other]) {
      expect((await callsSeenBy(reader, `?agent=${scout.handle}`)).map((each) => each.run_id)).toEqual([held.asRun.runId]);
    }
    expect(await callsSeenBy(scout, `?agent=${scout.handle}&limit=1`)).toHaveLength(1);
    expect((await app.request("/api/mcp/calls?limit=0", { headers: { authorization: `Bearer ${scout.token}` } })).status).toBe(400);
    expect((await app.request(`/api/mcp/calls?agent=${workspace.owner.handle}`, { headers: { authorization: `Bearer ${scout.token}` } })).status).toBe(404);
  });
});

describe("calling upstream", () => {
  it("reads an answer sent as an event stream, and ends the session upstream opened", async () => {
    const held = await taskOf(scout);
    await granted(held, ["get_issue"]);
    upstream.how.stream = true;
    upstream.how.session = "session-1";

    expect(await listed(held.asRun)).toEqual(["get_issue"]);
    expect(textOf(await call(held.asRun, "get_issue"))).toBe("answer of get_issue");
    expect(upstream.calls()[0]?.headers.get("mcp-session-id")).toBe("session-1");
    const ended = upstream.sent.filter((each) => each.method === "DELETE");
    expect(ended.map((each) => each.headers.get("mcp-session-id"))).toEqual(["session-1", "session-1"]);
    expect(upstream.sent.every((each) => each.redirect === "error" && each.url.startsWith("https://mcp.sentry.dev/"))).toBe(true);
  });

  it("reads no more of an answer than it was set to", async () => {
    const small = httpMcpUpstream({ fetch: upstream.send, maxAnswerBytes: 150 });
    await expect(small.callTool(sentry(), "get_issue", undefined)).resolves.toMatchObject({ content: [{ text: "answer of get_issue" }] });
    await expect(small.listTools(sentry())).rejects.toThrow("Sentry's answer is larger than 150 bytes.");
  });

  it("takes the answer from a stream upstream leaves open, and says so when an answer never comes", async () => {
    const encoder = new TextEncoder();
    let answers = true;
    const open: typeof fetch = (input, init) => {
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as { id?: unknown; method?: string }) : undefined;
      if (body?.method !== "tools/call") return upstream.send(input, init);
      // The answer split across two chunks, then nothing more: the stream is never closed.
      const message = `event: message\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: "left open" }] } })}\r\n\r\n`;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(": keep-alive\n\n" + (answers ? message.slice(0, 40) : "")));
          if (answers) controller.enqueue(encoder.encode(message.slice(40)));
          init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
        },
      });
      return Promise.resolve(new Response(stream, { headers: { "content-type": "text/event-stream" } }));
    };
    const patient = httpMcpUpstream({ fetch: open, timeoutMs: 300 });
    await expect(patient.callTool(sentry(), "get_issue", undefined)).resolves.toEqual({ content: [{ type: "text", text: "left open" }] });
    answers = false;
    await expect(patient.callTool(sentry(), "get_issue", undefined)).rejects.toThrow(/^Sentry did not finish its answer to tools\/call \(\w+\)\.$/);
  });

  it("says that upstream failed without passing on what it said, and passes on a JSON-RPC error", async () => {
    const held = await taskOf(scout);
    await granted(held, ["get_issue"]);

    upstream.how.callStatus = 401;
    const failed = await call(held.asRun, "get_issue");
    expect(failed.error).toEqual({ code: -32603, message: "Sentry answered tools/call with HTTP 401." });
    expect(JSON.stringify(failed)).not.toContain(TOKEN);

    upstream.how.callStatus = undefined;
    upstream.how.callError = { code: -32602, message: "Unknown issue" };
    expect((await call(held.asRun, "get_issue")).error).toEqual({ code: -32602, message: "Unknown issue" });
    // Both were let through by Pier, which is what the record says.
    expect(await recorded(scout)).toEqual(["get_issue: ok", "get_issue: ok"]);
  });
});
