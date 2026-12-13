import { describe, expect, it } from "vitest";

import type { McpCallsResponse, McpGrantDto, McpGrantsResponse, RevokeMcpGrantResponse } from "@pier/shared/protocol";

import { UsageError, type Client } from "./api.ts";
import { formatMcpCalls, formatMcpGrants, formatMcpRevoked, mcpCommand } from "./mcp.ts";

const fail = (): never => {
  throw new Error("not used");
};

/** A client that records what is asked and sent, and answers with `answer`. */
function recording(answer: unknown = { task: { ref: "T-7", waiting_note: "Let @scout use Sentry (acme/web) in T-7 only, for 7 days from approval." } }) {
  const sent: { method: string; path: string; body?: unknown }[] = [];
  const shown: string[] = [];
  const reply = <T>(method: string) => (path: string, body?: unknown): Promise<T> => {
    sent.push({ method, path, ...(body === undefined ? {} : { body }) });
    return Promise.resolve(answer as T);
  };
  const client: Client = { get: reply("GET"), post: reply("POST"), patch: reply("PATCH"), put: fail, delete: fail, upload: fail, download: fail };
  return { sent, shown, context: { client, show: <T>(response: T, asText: (response: T) => string) => void shown.push(asText(response)) } };
}

const grant = (values: Partial<McpGrantDto> = {}): McpGrantDto => ({
  id: "g1",
  connection: "sentry",
  organization: "acme",
  project: "web",
  agent: "scout",
  scope: "task",
  task: "T-7",
  tools: ["get_issue", "whoami"],
  approved_by: "alice",
  granted_at: "2026-12-14T00:00:00.000Z",
  expires_at: "2026-12-21T00:00:00.000Z",
  revoked_at: null,
  revoked_because: null,
  holds: true,
  ...values,
});

describe("pier mcp request", () => {
  it("has the Task wait for the owner's approval of a grant, for the Task or for the agent everywhere", async () => {
    const { sent, shown, context } = recording();
    await mcpCommand(context, ["request", "sentry", "--task", "t-7", "--tools", "get_issue, whoami", "--reason", "Release 1.4"]);
    await mcpCommand(context, ["request", "sentry", "--task", "T-7", "--tools", "get_issue", "--for-agent"]);

    expect(sent).toEqual([
      { method: "PATCH", path: "/api/tasks/T-7", body: { status: "waiting", waiting_on: "approval", waiting_action: { kind: "grant_mcp", connection: "sentry", tools: ["get_issue", "whoami"] }, waiting_note: "Release 1.4" } },
      { method: "PATCH", path: "/api/tasks/T-7", body: { status: "waiting", waiting_on: "approval", waiting_action: { kind: "grant_mcp", connection: "sentry", tools: ["get_issue"], for_agent: true } } },
    ]);
    expect(shown[0]).toContain("Asked; T-7 waits for the owner.");
    expect(shown[0]).toContain("Let @scout use Sentry (acme/web) in T-7 only");
  });

  it("asks nothing of the server without a connection, a Task and tools", async () => {
    const { sent, context } = recording();
    for (const args of [["request", "--task", "T-7", "--tools", "a"], ["request", "sentry", "--tools", "a"], ["request", "sentry", "--task", "T-7"], ["request", "sentry", "--task", "seven", "--tools", "a"], ["grant"], []]) {
      await expect(mcpCommand(context, args)).rejects.toThrow(UsageError);
    }
    expect(sent).toEqual([]);
  });
});

describe("pier mcp revoke, list and calls", () => {
  it("ends the grant for everywhere, or the one for a Task, and says what the agent may still call", async () => {
    const answer: RevokeMcpGrantResponse = { revoked: grant({ scope: "agent", task: null, revoked_at: "2026-12-15T00:00:00.000Z", revoked_because: "owner", holds: false }), remaining: [grant()] };
    const { sent, shown, context } = recording(answer);
    await mcpCommand(context, ["revoke", "@scout", "sentry"]);
    await mcpCommand(context, ["revoke", "scout", "sentry", "--task", "T-7"]);

    expect(sent).toEqual([
      { method: "POST", path: "/api/mcp/grants/revoke", body: { agent: "scout", connection: "sentry" } },
      { method: "POST", path: "/api/mcp/grants/revoke", body: { agent: "scout", connection: "sentry", task: "T-7" } },
    ]);
    expect(shown[0]).toBe(
      "Ended: @scout  sentry (acme/web)  wherever it works  ended (owner)\n    tools: get_issue, whoami\n" +
        "It may still call under:\n@scout  sentry (acme/web)  in T-7  until 2026-12-21 00:00 UTC\n    tools: get_issue, whoami",
    );
    expect(formatMcpRevoked({ revoked: null, remaining: [] })).toBe("No such grant held: nothing was ended.\nIt has no other grant for this connection: every call is refused now.");
    await expect(mcpCommand(context, ["revoke", "@scout"])).rejects.toThrow(UsageError);
  });

  it("lists what can be asked for and what holds", async () => {
    const answer: McpGrantsResponse = { grants: [grant()], connections: [{ name: "sentry", title: "Sentry", organization: "acme", project: "web", tools: ["find_issues", "get_issue"] }] };
    const { sent, shown, context } = recording(answer);
    await mcpCommand(context, ["list"]);

    expect(sent).toEqual([{ method: "GET", path: "/api/mcp/grants" }]);
    expect(shown[0]).toBe(
      "sentry  Sentry (acme/web)\n    can be asked for: find_issues, get_issue\n@scout  sentry (acme/web)  in T-7  until 2026-12-21 00:00 UTC\n    tools: get_issue, whoami",
    );
    expect(formatMcpGrants({ grants: [], connections: [] })).toBe("No remote MCP server is set up on this server.\nNo grant holds.");
    expect(formatMcpGrants({ grants: [], connections: [{ name: "sentry", title: "Sentry", organization: "acme", project: "web", tools: [] }] })).toContain("can be asked for: nothing yet");
    // An older server says nothing of its connections.
    expect(formatMcpGrants({ grants: [] })).toBe("No grant holds.");
  });

  it("shows the calls, let through or refused, of one agent or of all", async () => {
    const call = { id: "c1", connection: "sentry" as const, agent: "scout", run_id: "r1", conversation_id: "v1" };
    const answer: McpCallsResponse = {
      calls: [
        { ...call, called_at: "2026-12-14T10:05:09.000Z", tool: "whoami", task: null, grant_id: null, grant_scope: null, refused: "tool_not_granted" },
        { ...call, called_at: "2026-12-14T10:04:00.000Z", tool: "get_issue", task: "T-7", grant_id: "g1", grant_scope: "task", refused: null },
      ],
    };
    const { sent, shown, context } = recording(answer);
    await mcpCommand(context, ["calls", "--agent", "@scout", "--limit", "20"]);
    await mcpCommand(context, ["calls"]);

    expect(sent.map((each) => each.path)).toEqual(["/api/mcp/calls?agent=scout&limit=20", "/api/mcp/calls"]);
    expect(shown[0]).toBe(
      "2026-12-14 10:05 UTC  @scout  sentry whoami  outside a Task  refused: tool not granted\n2026-12-14 10:04 UTC  @scout  sentry get_issue  T-7  let through (the Task's grant)",
    );
    expect(formatMcpCalls({ calls: [] })).toBe("No calls where you can see.");
  });
});
