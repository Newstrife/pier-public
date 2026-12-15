import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { McpGrantsResponse, RevokeMcpGrantResponse, TaskDto } from "@pier/shared/protocol";

import type { Database } from "../db/client.ts";
import { conversationMembers, mcpGrants, messages } from "../db/schema.ts";
import { createActor, createPgliteDatabase, seedWorkspace, startRun, type TestActor, type Workspace } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient } from "../http/testing.ts";
import { createMcpConnections, mcpConnectionsFromEnv, sentryConnection, type McpConnection } from "./connections.ts";

const TOOLS = ["find_issues", "get_issue", "whoami"];
const sentry = (values: Partial<{ organization: string; project: string; token: string }> = {}): McpConnection =>
  sentryConnection({ organization: "acme", project: "web", token: "sntryu_one", tools: TOOLS, ...values });

let database: Database;
let workspace: Workspace;
let scout: TestActor;
let other: TestActor;
let clock: Date;
let app: ReturnType<typeof createApp>;
let api: ApiClient;

type AsRun = { readonly token: string; readonly runId: string };
interface Held {
  readonly task: TaskDto;
  readonly asRun: AsRun;
}

const build = (connections: readonly McpConnection[]): void => {
  app = createApp({ db: database.db, isDraining: () => false, mcp: createMcpConnections(connections), now: () => clock });
  api = apiClient(app);
};

/** A Task the agent has, and the Task's own Run, which the agent asks from. */
async function taskOf(agent: TestActor, title = "Look into the errors"): Promise<Held> {
  const created = await api.createTask(workspace.owner, { title, home: `#${workspace.channelName}`, assignee: agent.handle });
  const task = created.body.task;
  const run = await database.db.transaction((tx) =>
    startRun(tx, workspace, { agentId: agent.id, taskId: task.id, targetConversationId: task.workroom_conversation_id, status: "running" }),
  );
  await api.updateTask(run.asRun, task.ref, { status: "in_progress" });
  return { task, asRun: run.asRun };
}

const ask = (held: Held, action: { tools?: readonly string[]; for_agent?: boolean } = {}, asRun: AsRun = held.asRun) =>
  api.updateTask(asRun, held.task.ref, {
    status: "waiting",
    waiting_on: "approval",
    waiting_action: { kind: "grant_mcp", connection: "sentry", tools: action.tools ?? ["get_issue"], ...(action.for_agent === undefined ? {} : { for_agent: action.for_agent }) },
  });

async function approve(held: Held, eventId: string | null | undefined): Promise<string> {
  const decided = await api.decideTask(workspace.owner, held.task.ref, "approve", { waiting_event_id: eventId });
  expect(decided.status).toBe(200);
  // What the workroom's record of the decision says: `Done: …` or `Not done: …`.
  const [event] = await database.db
    .select({ content: messages.content })
    .from(messages)
    .where(and(eq(messages.conversationId, held.task.workroom_conversation_id), eq(messages.kind, "event")))
    .orderBy(desc(messages.convSeq))
    .limit(1);
  return event?.content ?? "";
}

const reopen = (ref: string): Promise<Response> =>
  Promise.resolve(
    app.request(`/api/tasks/${ref}/reopen`, {
      method: "POST",
      headers: { authorization: `Bearer ${workspace.owner.token}`, "content-type": "application/json" },
      body: JSON.stringify({ note: "One more thing." }),
    }),
  );

async function grantsOf(caller: { readonly token: string }): Promise<McpGrantsResponse["grants"]> {
  const response = await app.request("/api/mcp/grants", { headers: { authorization: `Bearer ${caller.token}` } });
  expect(response.status).toBe(200);
  return ((await response.json()) as McpGrantsResponse).grants;
}

/** What the owner reads of this test's agents: the database is shared by the tests, and the owner reads every agent's. */
const seenByOwner = async (): Promise<McpGrantsResponse["grants"]> =>
  (await grantsOf(workspace.owner)).filter((grant) => grant.agent === scout.handle || grant.agent === other.handle);

async function revoke(caller: { readonly token: string }, body: unknown): Promise<{ readonly status: number; readonly body: RevokeMcpGrantResponse }> {
  const response = await app.request("/api/mcp/grants/revoke", {
    method: "POST",
    headers: { authorization: `Bearer ${caller.token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as RevokeMcpGrantResponse };
}

beforeAll(async () => {
  database = await createPgliteDatabase();
});
afterAll(async () => {
  await database.close();
});
beforeEach(async () => {
  clock = new Date("2026-12-14T00:00:00Z");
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

describe("the connections a server is started with", () => {
  it("needs the organization, the project and the token together, and builds the address itself", () => {
    expect(mcpConnectionsFromEnv({})).toEqual([]);
    expect(() => mcpConnectionsFromEnv({ PIER_MCP_SENTRY_ORG: "acme" })).toThrow(/together/);
    expect(() => mcpConnectionsFromEnv({ PIER_MCP_SENTRY_ORG: "acme/../x", PIER_MCP_SENTRY_PROJECT: "web", PIER_MCP_SENTRY_TOKEN: "t" })).toThrow(/slug/);
    const [connection] = mcpConnectionsFromEnv({ PIER_MCP_SENTRY_ORG: "acme", PIER_MCP_SENTRY_PROJECT: "web", PIER_MCP_SENTRY_TOKEN: "sntryu_one" });
    expect(connection?.url).toBe("https://mcp.sentry.dev/mcp/acme/web?skills=inspect");
    expect(connection?.authorization).toBe("Sentry-Bearer sntryu_one");
    expect(connection?.fingerprint).not.toContain("sntryu_one");
    // Nothing can be asked for until the tools were checked against the real service.
    expect(connection?.tools).toEqual([]);
  });
});

describe("asking for a grant", () => {
  it("is for the agent that has the Task, from the Task's own Run, and for tools that were checked", async () => {
    const mine = await taskOf(scout);
    const theirs = await taskOf(other, "Another Task");

    // With its own token and no Run, from another Task's Run, and for a Task that is another agent's.
    expect((await ask(mine, {}, { token: scout.token } as AsRun)).status).toBe(403);
    expect((await ask(mine, {}, theirs.asRun)).status).toBe(409);
    const elsewhere = await taskOf(scout, "A second Task of the same agent");
    expect((await ask(mine, {}, elsewhere.asRun)).status).toBe(403);

    // What can be asked for is read with the grants, by an agent as by the owner; never the credential.
    const read = (await (await app.request("/api/mcp/grants", { headers: { authorization: `Bearer ${scout.token}` } })).json()) as McpGrantsResponse;
    expect(read.connections).toEqual([{ name: "sentry", title: "Sentry", organization: "acme", project: "web", tools: TOOLS }]);
    expect(JSON.stringify(read)).not.toContain("sntryu_one");

    const unknown = await ask(mine, { tools: ["get_issue", "delete_project"] });
    expect(unknown.status).toBe(400);
    expect(JSON.stringify(unknown.body)).toContain("delete_project cannot be asked for");
    expect(JSON.stringify(unknown.body)).toContain("find_issues, get_issue, whoami");

    // An agent whose runtime cannot be given the entry is told so when it asks, not after the owner approved.
    const { actors } = await import("../db/schema.ts");
    await database.db.update(actors).set({ runtime: "antigravity" }).where(eq(actors.id, scout.id));
    const cannot = await ask(mine);
    expect(cannot.status).toBe(400);
    expect(JSON.stringify(cannot.body)).toContain("Your runtime (antigravity) cannot be given Sentry's tools: only sessions of claude and codex can.");
    await database.db.update(actors).set({ runtime: "claude" }).where(eq(actors.id, scout.id));

    build([]);
    expect((await ask(mine)).status).toBe(400);
    expect(await seenByOwner()).toEqual([]);
  });

  it("says on the request where it holds and for how long, and gives nothing until the owner approves", async () => {
    const held = await taskOf(scout);
    const asked = (await ask(held, { tools: ["whoami", "get_issue", "get_issue"] })).body.task;
    expect(asked.waiting_action).toEqual({ kind: "grant_mcp" });
    expect(asked.waiting_note).toContain(`Let @${scout.handle} use Sentry (acme/web) in ${held.task.ref} only, for 7 days from approval.`);
    expect(asked.waiting_note).toContain("- tools: get_issue, whoami");
    expect(asked.waiting_note).not.toContain("sntryu_one");
    expect(await seenByOwner()).toEqual([]);

    const everywhere = (await ask(held, { for_agent: true })).body.task;
    expect(everywhere.waiting_note).toContain(`wherever it works: every Task, direct conversation and channel, for 30 days from approval. Closing ${held.task.ref} does not end it.`);

    // Answered to discuss it first, it gives nothing.
    expect((await api.answerTask(workspace.owner, held.task.ref, { answer: "Why every Task?", waiting_event_id: everywhere.waiting_event_id })).status).toBe(200);
    expect(await seenByOwner()).toEqual([]);

    // Declined, it gives nothing.
    const again = (await ask(held, { for_agent: true })).body.task;
    await api.decideTask(workspace.owner, held.task.ref, "decline", { waiting_event_id: again.waiting_event_id });
    expect(await seenByOwner()).toEqual([]);
  });
});

describe("a grant for one Task", () => {
  it("is given by the approval, to the agent, in that Task, for seven days", async () => {
    const held = await taskOf(scout);
    const asked = (await ask(held, { tools: ["get_issue", "whoami"] })).body.task;
    expect(await approve(held, asked.waiting_event_id)).toContain(`Done: @${scout.handle} may call get_issue, whoami of Sentry (acme/web) in ${held.task.ref} until 2026-12-21T00:00:00.000Z.`);

    const [grant] = await seenByOwner();
    expect(grant).toMatchObject({
      connection: "sentry",
      organization: "acme",
      project: "web",
      agent: scout.handle,
      scope: "task",
      task: held.task.ref,
      tools: ["get_issue", "whoami"],
      approved_by: workspace.owner.handle,
      expires_at: "2026-12-21T00:00:00.000Z",
      revoked_at: null,
      holds: true,
    });
    // The agent reads its own, and no other agent's.
    expect((await grantsOf(scout)).map((each) => each.id)).toEqual([grant?.id]);
    expect(await grantsOf(other)).toEqual([]);

    clock = new Date("2026-12-21T00:00:00Z");
    expect(await seenByOwner()).toEqual([]);
  });

  it("ends when the Task is closed, and reopening does not bring it back", async () => {
    const held = await taskOf(scout);
    await approve(held, (await ask(held)).body.task.waiting_event_id);
    expect(await grantsOf(scout)).toHaveLength(1);

    await api.updateTask(held.asRun, held.task.ref, { status: "done", result: "Found it." });
    expect(await grantsOf(scout)).toEqual([]);
    expect((await reopen(held.task.ref)).status).toBe(200);
    expect(await grantsOf(scout)).toEqual([]);
    const [row] = await database.db.select().from(mcpGrants).where(eq(mcpGrants.agentId, scout.id));
    expect(row?.revokedBecause).toBe("task_closed");
  });

  it("ends when the Task is handed on, and handing it back does not bring it back", async () => {
    const held = await taskOf(scout);
    await approve(held, (await ask(held)).body.task.waiting_event_id);

    await api.updateTask(workspace.owner, held.task.ref, { assignee: other.handle });
    await api.updateTask(workspace.owner, held.task.ref, { assignee: scout.handle });
    expect(await seenByOwner()).toEqual([]);
    const [row] = await database.db.select().from(mcpGrants).where(eq(mcpGrants.agentId, scout.id));
    expect(row?.revokedBecause).toBe("task_handed_on");
  });

  it("gives nothing when the Task was handed on between the request and its approval", async () => {
    const held = await taskOf(scout);
    const asked = (await ask(held)).body.task;
    // Handed on while it waits, the Task asks anew without the request: approving records the decision alone.
    const handed = (await api.updateTask(workspace.owner, held.task.ref, { assignee: other.handle })).body.task;
    expect(handed.waiting_event_id).not.toBe(asked.waiting_event_id);
    expect((await api.decideTask(workspace.owner, held.task.ref, "approve", { waiting_event_id: asked.waiting_event_id })).status).toBe(409);
    await api.decideTask(workspace.owner, held.task.ref, "approve", { waiting_event_id: handed.waiting_event_id });
    expect(await seenByOwner()).toEqual([]);
  });
});

describe("asking again", () => {
  it("leaves the grant as it is while the new request waits and when it is declined, and replaces it whole when approved", async () => {
    const held = await taskOf(scout);
    await approve(held, (await ask(held, { tools: ["get_issue"] })).body.task.waiting_event_id);
    const [first] = await grantsOf(scout);

    clock = new Date("2026-12-16T00:00:00Z");
    const wider = (await ask(held, { tools: ["get_issue", "find_issues"] })).body.task;
    expect(wider.waiting_note).toContain("- replaces: the grant it has now for the same");
    expect((await grantsOf(scout)).map((each) => [each.id, each.tools, each.expires_at])).toEqual([[first?.id, ["get_issue"], "2026-12-21T00:00:00.000Z"]]);
    await api.decideTask(workspace.owner, held.task.ref, "decline", { waiting_event_id: wider.waiting_event_id });
    expect((await grantsOf(scout)).map((each) => [each.id, each.expires_at])).toEqual([[first?.id, "2026-12-21T00:00:00.000Z"]]);

    const again = (await ask(held, { tools: ["find_issues"] })).body.task;
    await approve(held, again.waiting_event_id);
    const now = await grantsOf(scout);
    expect(now.map((each) => [each.tools, each.expires_at])).toEqual([[["find_issues"], "2026-12-23T00:00:00.000Z"]]);
    const rows = await database.db.select().from(mcpGrants).where(eq(mcpGrants.agentId, scout.id));
    expect(rows.find((row) => row.id === first?.id)?.revokedBecause).toBe("replaced");
  });

  it("gives nothing for a request older than the owner's revoking", async () => {
    const held = await taskOf(scout);
    await approve(held, (await ask(held)).body.task.waiting_event_id);
    const pending = (await ask(held, { tools: ["whoami"] })).body.task;

    const revoked = await revoke(workspace.owner, { agent: scout.handle, connection: "sentry", task: held.task.ref });
    expect(revoked.body.revoked?.revoked_because).toBe("owner");
    expect(await approve(held, pending.waiting_event_id)).toContain("Not done:");
    expect(await grantsOf(scout)).toEqual([]);

    // Asked after the revoking, it is a request the owner can approve.
    await approve(held, (await ask(held, { tools: ["whoami"] })).body.task.waiting_event_id);
    expect((await grantsOf(scout)).map((each) => each.tools)).toEqual([["whoami"]]);
  });
});

describe("a grant for the agent wherever it works", () => {
  it("holds for thirty days, and outlives the Task it was asked in", async () => {
    const held = await taskOf(scout);
    const asked = (await ask(held, { for_agent: true })).body.task;
    expect(await approve(held, asked.waiting_event_id)).toContain("wherever it works until 2027-01-13T00:00:00.000Z");

    await api.updateTask(held.asRun, held.task.ref, { status: "done", result: "Done." });
    const [grant] = await grantsOf(scout);
    expect(grant).toMatchObject({ scope: "agent", task: null, expires_at: "2027-01-13T00:00:00.000Z", holds: true });
    clock = new Date("2027-01-13T00:00:00Z");
    expect(await grantsOf(scout)).toEqual([]);
  });

  it("is one per agent: of two requests waiting in two Tasks, the second approved gives nothing", async () => {
    const a = await taskOf(scout, "A");
    const b = await taskOf(scout, "B");
    const inA = (await ask(a, { for_agent: true, tools: ["get_issue"] })).body.task;
    const inB = (await ask(b, { for_agent: true, tools: ["find_issues"] })).body.task;

    await approve(a, inA.waiting_event_id);
    const said = await approve(b, inB.waiting_event_id);
    expect(said).toContain("Not done:");
    expect(said).toContain("Ask again: pier mcp request sentry");
    expect((await grantsOf(scout)).map((each) => each.tools)).toEqual([["get_issue"]]);
  });

  it("is not brought back by an older request once the owner revoked it", async () => {
    const a = await taskOf(scout, "A");
    const b = await taskOf(scout, "B");
    const inA = (await ask(a, { for_agent: true })).body.task;
    const inB = (await ask(b, { for_agent: true })).body.task;

    await approve(a, inA.waiting_event_id);
    expect((await revoke(workspace.owner, { agent: scout.handle, connection: "sentry" })).body.revoked?.scope).toBe("agent");
    expect(await approve(b, inB.waiting_event_id)).toContain("Not done:");
    expect(await grantsOf(scout)).toEqual([]);
  });

  it("stands beside a Task's grant: revoking one says what the other still allows", async () => {
    const held = await taskOf(scout);
    await approve(held, (await ask(held, { for_agent: true, tools: ["get_issue"] })).body.task.waiting_event_id);
    await approve(held, (await ask(held, { tools: ["get_issue", "find_issues"] })).body.task.waiting_event_id);
    expect((await grantsOf(scout)).map((each) => each.scope).toSorted()).toEqual(["agent", "task"]);

    const first = await revoke(workspace.owner, { agent: scout.handle, connection: "sentry", task: held.task.ref });
    expect(first.body.revoked?.scope).toBe("task");
    expect(first.body.remaining.map((each) => [each.scope, each.tools])).toEqual([["agent", ["get_issue"]]]);
    const second = await revoke(workspace.owner, { agent: scout.handle, connection: "sentry" });
    expect(second.body.remaining).toEqual([]);
    // Nothing left to revoke is said, not an error.
    expect((await revoke(workspace.owner, { agent: scout.handle, connection: "sentry" })).body.revoked).toBeNull();
  });

  it("ends when the agent is archived, and unarchiving does not bring it back", async () => {
    const held = await taskOf(scout);
    await approve(held, (await ask(held, { for_agent: true })).body.task.waiting_event_id);
    await api.updateTask(held.asRun, held.task.ref, { status: "done", result: "Done." });
    expect(await seenByOwner()).toHaveLength(1);

    const headers = { authorization: `Bearer ${workspace.owner.token}` };
    expect((await app.request(`/api/agents/${scout.handle}/archive`, { method: "POST", headers })).status).toBe(200);
    expect((await app.request(`/api/agents/${scout.handle}/unarchive`, { method: "POST", headers })).status).toBe(200);
    expect(await seenByOwner()).toEqual([]);
    const [row] = await database.db.select().from(mcpGrants).where(eq(mcpGrants.agentId, scout.id));
    expect(row?.revokedBecause).toBe("agent_archived");
  });
});

describe("who revokes, and the account a grant is for", () => {
  it("lets only the owner revoke", async () => {
    const held = await taskOf(scout);
    await approve(held, (await ask(held)).body.task.waiting_event_id);
    expect((await revoke(scout, { agent: scout.handle, connection: "sentry", task: held.task.ref })).status).toBe(403);
    expect((await revoke(other, { agent: scout.handle, connection: "sentry", task: held.task.ref })).status).toBe(403);
    expect(await grantsOf(scout)).toHaveLength(1);
  });

  it("holds for the organization, project and credential it was approved for, not for the name", async () => {
    const held = await taskOf(scout);
    await approve(held, (await ask(held)).body.task.waiting_event_id);
    const pending = (await ask(held, { tools: ["whoami"] })).body.task;

    for (const changed of [sentry({ project: "api" }), sentry({ token: "sntryu_two" }), sentry({ organization: "other" })]) {
      build([changed]);
      expect((await grantsOf(scout)).map((each) => each.holds)).toEqual([false]);
    }
    // The request the owner read names the old account: approving it gives nothing, and the old grant is not replaced.
    const said = await approve(held, pending.waiting_event_id);
    expect(said).toContain("Not done: the server calls Sentry as another account now");
    build([sentry()]);
    expect((await grantsOf(scout)).map((each) => [each.tools, each.holds])).toEqual([[["get_issue"], true]]);
  });
});
