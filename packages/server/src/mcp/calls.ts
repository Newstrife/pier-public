/**
 * Reading `mcp_calls` (docs/DESIGN.md §4.5 item 6; T-602): what agents called through the server, let through or refused.
 *
 * A call is read by whoever sees the conversation its Run worked in (`visibleTo`), the owner included: seeing the
 * Task a grant was asked in does not show a call made under it in a direct conversation, nor the other way round.
 * So a call names its grant by id and scope only, never the Task the grant was approved in.
 */

import { and, desc, eq } from "drizzle-orm";

import { MCP_LIMITS, taskRef, type McpCallsResponse } from "@pier/shared/protocol";

import { requireOwnerOrAgent } from "../auth/permissions.ts";
import type { Actor } from "../auth/tokens.ts";
import { isRootOfConversation, root, visibleTo } from "../conversations/access.ts";
import type { DbPool } from "../db/client.ts";
import { actors, conversations, mcpCalls, mcpGrants, tasks } from "../db/schema.ts";
import { AgentNotFoundError, InvalidRequestError } from "../errors.ts";
import { actorByHandle } from "../tasks/taskActors.ts";

export async function listMcpCalls(db: DbPool, reader: Actor, query: { readonly agent?: string | undefined; readonly limit?: string | undefined }): Promise<McpCallsResponse> {
  requireOwnerOrAgent(reader, "Only the owner or an agent reads calls.");
  const limit = query.limit === undefined ? 50 : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MCP_LIMITS.calls) throw new InvalidRequestError(`limit is a whole number from 1 to ${MCP_LIMITS.calls}.`);
  let agentId: string | undefined;
  if (query.agent !== undefined) {
    const agent = await actorByHandle(db, query.agent.replace(/^@/, ""));
    if (agent.kind !== "agent") throw new AgentNotFoundError(`@${agent.handle}`);
    agentId = agent.id;
  }
  const rows = await db
    .select({ call: mcpCalls, agent: actors.handle, taskNumber: tasks.taskNumber, grantTaskId: mcpGrants.taskId })
    .from(mcpCalls)
    .innerJoin(conversations, eq(conversations.id, mcpCalls.conversationId))
    .innerJoin(root, isRootOfConversation)
    .innerJoin(actors, eq(actors.id, mcpCalls.agentId))
    .leftJoin(tasks, eq(tasks.id, mcpCalls.taskId))
    .leftJoin(mcpGrants, eq(mcpGrants.id, mcpCalls.grantId))
    .where(and(visibleTo(reader.id), agentId === undefined ? undefined : eq(mcpCalls.agentId, agentId)))
    .orderBy(desc(mcpCalls.calledAt), desc(mcpCalls.id))
    .limit(limit);
  return {
    calls: rows.map(({ call, agent, taskNumber, grantTaskId }) => ({
      id: call.id,
      called_at: call.calledAt.toISOString(),
      connection: call.connection,
      tool: call.tool,
      agent,
      run_id: call.runId,
      conversation_id: call.conversationId,
      task: taskNumber === null ? null : taskRef(taskNumber),
      grant_id: call.grantId,
      grant_scope: call.grantId === null ? null : grantTaskId === null ? "agent" : "task",
      refused: call.refused,
    })),
  };
}
