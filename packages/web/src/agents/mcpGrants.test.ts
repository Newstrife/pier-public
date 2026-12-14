import { describe, expect, it } from "vitest";

import type { McpGrantDto, McpGrantsResponse } from "@pier/shared/protocol";

import { accountOf, mcpGrantsView, revokeWarning, whereOf } from "./mcpGrants.ts";

const grant = (more: Partial<McpGrantDto> = {}): McpGrantDto => ({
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
  ...more,
});
const SENTRY = { name: "sentry", title: "Sentry", organization: "acme", project: "web", tools: ["get_issue"] } as const;

describe("the Remote MCP grants section", () => {
  it("is hidden while no remote MCP server is set up and the agent holds nothing", () => {
    expect(mcpGrantsView({ grants: [], connections: [] }, "scout")).toEqual({ kind: "hidden" });
    // An older server names no connections.
    expect(mcpGrantsView({ grants: [] }, "scout")).toEqual({ kind: "hidden" });
    expect(mcpGrantsView({ grants: [grant({ agent: "other" })], connections: [] }, "scout")).toEqual({ kind: "hidden" });
  });

  it("says the agent holds none once a server is set up", () => {
    expect(mcpGrantsView({ grants: [grant({ agent: "other" })], connections: [SENTRY] }, "scout")).toEqual({ kind: "none" });
  });

  it("lists this agent's grants that hold, the one for everywhere first, and leaves out one for another account", () => {
    const everywhere = grant({ id: "g2", scope: "agent", task: null });
    const response: McpGrantsResponse = { grants: [grant(), everywhere, grant({ id: "g3", holds: false }), grant({ id: "g4", agent: "other" })], connections: [SENTRY] };
    expect(mcpGrantsView(response, "scout")).toEqual({ kind: "held", grants: [everywhere, grant()] });
    expect(accountOf(everywhere, response)).toBe("Sentry (acme/web)");
    expect(accountOf(everywhere, { grants: [] })).toBe("sentry (acme/web)");
  });

  it("says where a grant holds and what revoking it ends", () => {
    expect([whereOf(grant()), whereOf(grant({ scope: "agent", task: null })), whereOf(grant({ task: null }))]).toEqual(["In T-7", "Everywhere it works", "In one Task"]);
    expect(revokeWarning(grant(), "scout")).toBe(
      "@scout can no longer call get_issue, whoami in T-7, from its next call on. Nothing brings the grant back: it has to ask again. A grant it holds elsewhere stays.",
    );
    expect(revokeWarning(grant({ scope: "agent", task: null }), "scout")).toContain("everywhere it works");
  });
});
