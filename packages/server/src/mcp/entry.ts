/**
 * The MCP entry an agent's session calls instead of the remote server (docs/DESIGN.md §4.5 item 6; T-602):
 * `POST /api/mcp/<connection>`, from a Run through its machine's daemon.
 *
 * It answers `initialize`, `ping`, `tools/list` and `tools/call` with plain JSON and keeps no session, so every
 * request stands alone. **Every call is checked against the grants as they are then**, not once when a session
 * opens: a grant revoked, run out or made for another account refuses the next call of a session already open.
 * `tools/list` shows only what the Run may call now, the grant for its Task and the agent's grant for everywhere
 * taken together.
 *
 * A call is checked and written to `mcp_calls` in one transaction that holds the Run's Task and then the Run
 * (DESIGN §6 rule 4), and is sent upstream only after that commits. So a call recorded as let through may still have
 * failed upstream; the record says what Pier allowed, not what upstream did. Neither the arguments nor the answer are
 * stored or logged. A refused call is answered as a tool's error, in words the agent can act on.
 */

import { eq } from "drizzle-orm";

import { MCP_GRANT_DAYS, MCP_LIMITS, mcpGrantExpiry, type McpCallRefusal, type McpConnectionName } from "@pier/shared/protocol";

import type { Actor } from "../auth/tokens.ts";
import type { DbPool } from "../db/client.ts";
import { mcpCalls, mcpGrants, runs, tasks } from "../db/schema.ts";
import { holdRunLive } from "../runs/liveRun.ts";
import type { McpConnection, McpConnections } from "./connections.ts";
import { callableTools, grantsOfRun, grantStanding } from "./grants.ts";
import { McpUpstreamError, McpUpstreamRpcError, type McpUpstream } from "./upstream.ts";

type GrantRow = typeof mcpGrants.$inferSelect;
type RunActor = Actor & { readonly run: NonNullable<Actor["run"]> };

/** The versions of MCP this entry answers in, newest first. A client that asks for another is offered the newest. */
export const MCP_ENTRY_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;

export interface McpEntry {
  readonly db: DbPool;
  readonly mcp: McpConnections;
  readonly upstream: McpUpstream;
  readonly now: () => Date;
}

/** What the route sends back: a JSON-RPC message, or nothing (202) for a notification. */
export type McpEntryAnswer = { readonly status: 200; readonly body: Record<string, unknown> } | { readonly status: 202 };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const result = (id: unknown, value: unknown): McpEntryAnswer => ({ status: 200, body: { jsonrpc: "2.0", id, result: value } });
const failure = (id: unknown, code: number, message: string): McpEntryAnswer => ({ status: 200, body: { jsonrpc: "2.0", id, error: { code, message } } });
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

type Verdict = { readonly grant: GrantRow } | { readonly refused: McpCallRefusal; readonly rows: readonly GrantRow[] };

/** A grant for the Task is named before the one for everywhere when both allow the tool. */
function verdictOn(rows: readonly GrantRow[], connection: McpConnection | undefined, tool: string, now: Date): Verdict {
  const standings = rows.map((row) => ({ row, standing: grantStanding(row, connection, now) }));
  const holding = standings.filter((each) => each.standing === "holds").map((each) => each.row);
  const grant = holding.find((row) => row.tools.includes(tool) && connection?.tools.includes(tool) === true);
  if (grant !== undefined) return { grant };
  if (holding.length > 0) return { refused: "tool_not_granted", rows: holding };
  for (const reason of ["account_changed", "expired", "revoked"] as const) {
    const because = standings.filter((each) => each.standing === reason).map((each) => each.row);
    if (because.length > 0) return { refused: reason, rows: because };
  }
  return { refused: "not_granted", rows: [] };
}

/** What a refused call is told: why, and what to do next. */
function refusalText(refused: McpCallRefusal, rows: readonly GrantRow[], connection: McpConnectionName, title: string, tool: string): string {
  const again = `Ask from a Task you have: pier mcp request ${connection} --task T-n --tools ${tool}`;
  const first = rows[0];
  switch (refused) {
    case "not_granted":
      return `Not allowed: you have no grant to call ${title} here. The owner gives one for a Task (${MCP_GRANT_DAYS.task} days) or for you everywhere (${MCP_GRANT_DAYS.agent} days). ${again}`;
    case "tool_not_granted":
      return `Not allowed: your grant for ${title} does not include ${tool}. It allows: ${[...new Set(rows.flatMap((row) => row.tools))].toSorted().join(", ")}. A new request replaces it whole, so name every tool you need. ${again}`;
    case "expired":
      return `Not allowed: your grant for ${title} ran out${first === undefined ? "" : ` on ${mcpGrantExpiry(first.grantedAt, first.taskId === null ? "agent" : "task").toISOString()}`}. ${again}`;
    case "revoked":
      return `Not allowed: your grant for ${title} was ended${first?.revokedBecause == null ? "" : ` (${first.revokedBecause.replaceAll("_", " ")})`}, and nothing brings it back. ${again}`;
    case "account_changed":
      return `Not allowed: the server now calls ${title} as another account than your grant was approved for. ${again}`;
  }
}

/** Checks one call and records it, let through or refused. Sent upstream by the caller, after this has committed. */
async function checkAndRecord(entry: McpEntry, actor: RunActor, name: McpConnectionName, tool: string): Promise<Verdict> {
  const now = entry.now();
  return entry.db.transaction(async (tx) => {
    // The Task before the Run, as changing a Task takes them: closing or handing on a Task ends its grants under
    // the Task's row, so a call is checked wholly before that or wholly after it.
    const [ofRun] = await tx.select({ taskId: runs.taskId }).from(runs).where(eq(runs.id, actor.run.id));
    if (ofRun?.taskId != null) await tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, ofRun.taskId)).for("share");
    const run = await holdRunLive(tx, actor.run.id);
    const verdict = verdictOn(await grantsOfRun(tx, actor.id, name, run.taskId), entry.mcp.named(name), tool, now);
    await tx.insert(mcpCalls).values({
      calledAt: now,
      connection: name,
      tool,
      agentId: actor.id,
      runId: actor.run.id,
      conversationId: run.targetConversationId,
      taskId: run.taskId,
      grantId: "grant" in verdict ? verdict.grant.id : null,
      refused: "refused" in verdict ? verdict.refused : null,
    });
    return verdict;
  });
}

/** The tools the Run may call now. */
async function allowedTools(entry: McpEntry, actor: RunActor, connection: McpConnection): Promise<Set<string>> {
  const [run] = await entry.db.select({ taskId: runs.taskId }).from(runs).where(eq(runs.id, actor.run.id));
  return new Set(await callableTools(entry.db, connection, actor.id, run?.taskId ?? null, entry.now()));
}

/** Answers one JSON-RPC message sent to a connection's entry by a Run. */
export async function answerMcp(entry: McpEntry, actor: RunActor, name: McpConnectionName, message: unknown): Promise<McpEntryAnswer> {
  if (!isRecord(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return failure(null, INVALID_REQUEST, "Send one JSON-RPC 2.0 request at a time.");
  }
  // A notification (`notifications/initialized`, a cancellation) asks for no answer.
  if (!("id" in message)) return { status: 202 };
  const { id, method } = message;
  const params = isRecord(message.params) ? message.params : {};
  const connection = entry.mcp.named(name);
  const title = connection?.title ?? name;
  try {
    switch (method) {
      case "initialize": {
        const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
        const protocolVersion = (MCP_ENTRY_PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : MCP_ENTRY_PROTOCOL_VERSIONS[0];
        return result(id, {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: `pier-${name}`, version: "1" },
          instructions: `${title}, called by the Pier server for you. Only tools the owner granted are listed; a refused call says how to ask.`,
        });
      }
      case "ping":
        return result(id, {});
      case "tools/list": {
        const allowed = connection === undefined ? new Set<string>() : await allowedTools(entry, actor, connection);
        if (connection === undefined || allowed.size === 0) return result(id, { tools: [] });
        return result(id, { tools: (await entry.upstream.listTools(connection)).filter((tool) => allowed.has(tool.name)) });
      }
      case "tools/call": {
        const tool = params.name;
        if (typeof tool !== "string" || tool === "" || tool.length > MCP_LIMITS.toolName) return failure(id, INVALID_PARAMS, "Name the tool to call.");
        if (params.arguments !== undefined && !isRecord(params.arguments)) return failure(id, INVALID_PARAMS, "A tool's arguments are an object.");
        const verdict = await checkAndRecord(entry, actor, name, tool);
        if ("refused" in verdict) {
          return result(id, { content: [{ type: "text", text: refusalText(verdict.refused, verdict.rows, name, title, tool) }], isError: true });
        }
        // A grant that holds is for the account the server has now, so there is a connection.
        if (connection === undefined) return failure(id, INTERNAL_ERROR, `${title} is not set up on this server.`);
        return result(id, await entry.upstream.callTool(connection, tool, params.arguments));
      }
      default:
        return failure(id, METHOD_NOT_FOUND, `${method} is not offered here: only tools are.`);
    }
  } catch (error) {
    if (error instanceof McpUpstreamRpcError) return failure(id, error.code, error.message);
    if (error instanceof McpUpstreamError) return failure(id, INTERNAL_ERROR, error.message);
    throw error;
  }
}
