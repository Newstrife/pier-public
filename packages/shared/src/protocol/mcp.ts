/**
 * Remote MCP servers that the Pier server calls for agents (docs/DESIGN.md §4.5 item 6; T-602).
 *
 * The upstream credential stays on the server. An agent's session gets an MCP entry that points at Pier, and every
 * call is checked against a grant the owner approved: for one Task, or for the agent wherever it works.
 */

/** The connections this server knows. One for now: Sentry's hosted MCP server, bound to one organization and project. */
export const MCP_CONNECTIONS = ["sentry"] as const;
export type McpConnectionName = (typeof MCP_CONNECTIONS)[number];

/**
 * The runtimes whose sessions can be given the server's entry: those that take an MCP server over HTTP with a header
 * for one session, as their OAR adapters say and as was tried. Antigravity keeps such a header in plain text in its own
 * database, so OAR refuses it there; Pi is not tried yet.
 */
export const MCP_ENTRY_RUNTIMES = ["claude", "codex"] as const;

/** Where a grant holds: in the Task it was asked in, or in every Run of the agent. */
export const MCP_GRANT_SCOPES = ["task", "agent"] as const;
export type McpGrantScope = (typeof MCP_GRANT_SCOPES)[number];

/** How long a grant holds from its approval, in days. Fixed, and written on the request the owner approves. */
export const MCP_GRANT_DAYS: Readonly<Record<McpGrantScope, number>> = { task: 7, agent: 30 };

/** Why a grant stopped holding before its time ran out. */
export const MCP_GRANT_REVOCATIONS = ["owner", "replaced", "task_closed", "task_handed_on", "agent_archived"] as const;
export type McpGrantRevocation = (typeof MCP_GRANT_REVOCATIONS)[number];

/** Why a call was not let through. */
export const MCP_CALL_REFUSALS = ["not_granted", "tool_not_granted", "expired", "revoked", "account_changed"] as const;
export type McpCallRefusal = (typeof MCP_CALL_REFUSALS)[number];

export const MCP_LIMITS = { tools: 50, toolName: 100, calls: 200 } as const;

/** When a grant given then stops holding by itself. */
export function mcpGrantExpiry(grantedAt: Date, scope: McpGrantScope): Date {
  return new Date(grantedAt.getTime() + MCP_GRANT_DAYS[scope] * 24 * 60 * 60 * 1000);
}

/** A grant as its agent and the owner read it. It never carries the credential. */
export interface McpGrantDto {
  readonly id: string;
  readonly connection: McpConnectionName;
  /** The upstream organization and project it was approved for. */
  readonly organization: string;
  readonly project: string;
  /** Handle of the agent that may call. */
  readonly agent: string;
  readonly scope: McpGrantScope;
  /** The Task it holds in (`T-42`) when its scope is `task`; null when the reader cannot see that Task. */
  readonly task: string | null;
  readonly tools: readonly string[];
  /** Handle of the owner who approved it. */
  readonly approved_by: string;
  readonly granted_at: string;
  readonly expires_at: string;
  readonly revoked_at: string | null;
  readonly revoked_because: McpGrantRevocation | null;
  /** Whether a call under it is let through now: not revoked, not expired, and for the account the server holds now. */
  readonly holds: boolean;
}

/** A remote MCP server this server calls, as an agent needs to know it to ask: never its credential. */
export interface McpConnectionDto {
  readonly name: McpConnectionName;
  /** The service by its own name, such as `Sentry`. */
  readonly title: string;
  readonly organization: string;
  readonly project: string;
  /** The tools that can be asked for. */
  readonly tools: readonly string[];
}

export interface McpGrantsResponse {
  readonly grants: readonly McpGrantDto[];
  /** The connections this server has set up. Absent from a server older than `pier mcp`. */
  readonly connections?: readonly McpConnectionDto[];
}

/** Which grants to end: an agent's for a connection, in one Task (`task`) or the one that holds everywhere. */
export interface RevokeMcpGrantBody {
  readonly agent: string;
  readonly connection: McpConnectionName;
  /** `T-42`: the grant for that Task. Left out: the one for the agent wherever it works. */
  readonly task?: string | undefined;
}

export interface RevokeMcpGrantResponse {
  /** The grant that was ended; null when none held. */
  readonly revoked: McpGrantDto | null;
  /** What the agent may still call for this connection under its other grants. */
  readonly remaining: readonly McpGrantDto[];
}

/** One tool call an agent made through the server, let through or refused. Never its arguments or its answer. */
export interface McpCallDto {
  readonly id: string;
  readonly called_at: string;
  readonly connection: McpConnectionName;
  readonly tool: string;
  /** Handle of the agent that called. */
  readonly agent: string;
  /** The Run it called from; null once that Run's row is gone. */
  readonly run_id: string | null;
  /** The conversation the Run worked in. A call is read by whoever sees this conversation. */
  readonly conversation_id: string;
  /** The Run's Task (`T-42`); null for a Run that was not a Task's. */
  readonly task: string | null;
  /** The grant it was let through under and where that grant holds; both null when it was refused. */
  readonly grant_id: string | null;
  readonly grant_scope: McpGrantScope | null;
  /** Why it was not let through; null when it was. */
  readonly refused: McpCallRefusal | null;
}

/** `GET /api/mcp/calls?agent=<handle>&limit=<n>`: the latest calls made where the reader can see, newest first. */
export interface McpCallsResponse {
  readonly calls: readonly McpCallDto[];
}
