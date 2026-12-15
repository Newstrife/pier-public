/**
 * Grants: what the owner let an agent call of a remote MCP server (docs/DESIGN.md §4.5 item 6; T-602).
 *
 * An agent asks from the Run of a Task it has (`waiting_action` of kind `grant_mcp`), the owner approves the request
 * shown, and only then is a row written. A grant holds in that Task, or, asked with `for_agent`, wherever the agent
 * works. It stops holding when its days are over, when the owner revokes it, when the server calls upstream as
 * another account, when the agent is archived, and, for a Task's grant, when the Task is closed or handed on.
 * Nothing brings a grant back: reopening a Task or unarchiving an agent means asking again.
 *
 * Everything that gives, replaces or revokes an agent's grants for a connection takes one lock (`lockGrants`), so
 * that at most one grant per scope is not revoked, and a request approved after its grant was revoked gives nothing.
 */

import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import {
  MCP_CONNECTIONS,
  MCP_ENTRY_RUNTIMES,
  MCP_GRANT_DAYS,
  mcpGrantExpiry,
  taskRef,
  type McpConnectionName,
  type McpGrantDto,
  type McpGrantRevocation,
  type McpGrantScope,
  type McpGrantsResponse,
  type RevokeMcpGrantBody,
  type RevokeMcpGrantResponse,
  type TaskWaitingActionRequest,
} from "@pier/shared/protocol";

import { isOwner, requireOwner, requireOwnerOrAgent } from "../auth/permissions.ts";
import type { Actor } from "../auth/tokens.ts";
import type { DbPool, DbTx } from "../db/client.ts";
import { actors, mcpGrants, taskDecisions, tasks } from "../db/schema.ts";
import { AgentNotFoundError, ForbiddenError, InvalidRequestError, TaskNotFoundError } from "../errors.ts";
import { actorByHandle } from "../tasks/taskActors.ts";
import { namedBy, visibleTaskIds } from "../tasks/taskView.ts";
import type { McpConnection, McpConnections } from "./connections.ts";

type GrantRow = typeof mcpGrants.$inferSelect;

/** What a request for a grant holds: every value fixed when it was asked. */
export interface HeldMcpGrant {
  readonly kind: "grant_mcp";
  readonly connection: McpConnectionName;
  readonly title: string;
  readonly organization: string;
  readonly project: string;
  readonly fingerprint: string;
  readonly tools: readonly string[];
  readonly scope: McpGrantScope;
  readonly days: number;
  readonly agent: { readonly id: string; readonly handle: string };
  /** The Task it was asked in, which a grant of scope `task` holds in. */
  readonly task: { readonly id: string; readonly ref: string };
  /**
   * The agent's latest grant of this scope when it was asked, and whether that was revoked. Approving gives a grant
   * only while this still stands: one revoked or replaced since is not brought back by an older request.
   */
  readonly latest: { readonly id: string; readonly revoked: boolean } | null;
}

/** Where a request is asked from: the Task being changed, and the Task of the Run that asks. */
export interface McpAskContext {
  readonly mcp: McpConnections;
  readonly task: { readonly id: string; readonly number: number; readonly assigneeId: string | null };
  readonly runTaskId: string | null | undefined;
}

type McpGrantRequest = Extract<TaskWaitingActionRequest, { kind: "grant_mcp" }>;

/** Takes the lock on an agent's grants for a connection, until commit. After any row lock on a Task, a Run or the agent. */
export async function lockGrants(tx: DbTx, agentId: string, connection: McpConnectionName): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`mcp-grants:${agentId.toLowerCase()}:${connection}`}, 0))`);
}

const scopeRows = (agentId: string, connection: McpConnectionName, taskId: string | null) =>
  and(eq(mcpGrants.agentId, agentId), eq(mcpGrants.connection, connection), taskId === null ? isNull(mcpGrants.taskId) : eq(mcpGrants.taskId, taskId));

async function latestGrant(tx: DbPool, agentId: string, connection: McpConnectionName, taskId: string | null): Promise<GrantRow | undefined> {
  const [row] = await tx.select().from(mcpGrants).where(scopeRows(agentId, connection, taskId)).orderBy(desc(mcpGrants.grantedAt), desc(mcpGrants.id)).limit(1);
  return row;
}

/** Checks a request and fixes its values. Only the agent that has the Task asks, from that Task's own Run, for itself. */
export async function holdMcpGrant(tx: DbTx, actor: Actor, asked: McpGrantRequest, context: McpAskContext): Promise<HeldMcpGrant> {
  const ref = taskRef(context.task.number);
  if (actor.kind !== "agent" || actor.run === undefined || context.runTaskId !== context.task.id || context.task.assigneeId !== actor.id) {
    throw new ForbiddenError(`Only the agent that has ${ref} asks for this, from ${ref}'s own session.`);
  }
  const connection = context.mcp.named(asked.connection);
  if (connection === undefined) throw new InvalidRequestError(`This server has no connection to ${asked.connection} set up. Ask the owner.`);
  const [self] = await tx.select({ runtime: actors.runtime }).from(actors).where(eq(actors.id, actor.id));
  if (!(MCP_ENTRY_RUNTIMES as readonly (string | null | undefined)[]).includes(self?.runtime)) {
    throw new InvalidRequestError(
      `Your runtime (${self?.runtime ?? "none"}) cannot be given ${connection.title}'s tools: only sessions of ${MCP_ENTRY_RUNTIMES.join(" and ")} can. Ask an agent on one of them to do this part.`,
    );
  }
  const tools = [...new Set(asked.tools)].toSorted();
  const unknown = tools.filter((tool) => !connection.tools.includes(tool));
  if (unknown.length > 0) {
    throw new InvalidRequestError(
      `${unknown.join(", ")} cannot be asked for. The tools of ${connection.title} that can: ${connection.tools.length === 0 ? "none yet" : connection.tools.join(", ")}.`,
    );
  }
  const scope: McpGrantScope = asked.for_agent === true ? "agent" : "task";
  const latest = await latestGrant(tx, actor.id, connection.name, scope === "task" ? context.task.id : null);
  return {
    kind: "grant_mcp",
    connection: connection.name,
    title: connection.title,
    organization: connection.organization,
    project: connection.project,
    fingerprint: connection.fingerprint,
    tools,
    scope,
    days: MCP_GRANT_DAYS[scope],
    agent: { id: actor.id, handle: actor.handle },
    task: { id: context.task.id, ref },
    latest: latest === undefined ? null : { id: latest.id, revoked: latest.revokedAt !== null },
  };
}

const account = (held: Pick<HeldMcpGrant, "title" | "organization" | "project">): string => `${held.title} (${held.organization}/${held.project})`;

/** The request's note: what the owner approves, with where it holds and for how long said first. */
export function describeMcpGrant(held: HeldMcpGrant): string {
  const first =
    held.scope === "agent"
      ? `Let @${held.agent.handle} use ${account(held)} wherever it works: every Task, direct conversation and channel, for ${held.days} days from approval. Closing ${held.task.ref} does not end it.`
      : `Let @${held.agent.handle} use ${account(held)} in ${held.task.ref} only, for ${held.days} days from approval. It ends earlier when ${held.task.ref} is closed or handed on.`;
  return [
    first,
    `- tools: ${held.tools.join(", ")}`,
    `- credential: the one the server holds now (${held.fingerprint.slice(0, 8)})`,
    held.latest === null || held.latest.revoked ? "- replaces: nothing" : "- replaces: the grant it has now for the same, which holds until this is approved",
    "- you can revoke it at any time: pier mcp revoke",
  ].join("\n");
}

export const approveMcpGrantText = (held: HeldMcpGrant): string => (held.scope === "agent" ? `Allow for ${held.days} days, everywhere` : `Allow in ${held.task.ref}`);

/** Refused while giving the grant: said as `Not done`, and the decision stays recorded. */
export class McpGrantNotGiven extends Error {}

/**
 * Gives the grant an approved request holds, replacing the agent's grant of the same scope. Refused, with nothing
 * changed, when what the owner read no longer stands: the account, the tools, who has the Task, or the grant it was
 * to replace.
 */
export async function giveMcpGrant(
  tx: DbTx,
  held: HeldMcpGrant,
  context: { readonly mcp: McpConnections; readonly decisionId: string; readonly approvedBy: Actor; readonly now: Date },
): Promise<{ readonly said: string }> {
  requireOwner(context.approvedBy);
  const again = `Ask again: pier mcp request ${held.connection} --task ${held.task.ref}`;
  await lockGrants(tx, held.agent.id, held.connection);
  const connection = context.mcp.named(held.connection);
  if (connection === undefined || connection.organization !== held.organization || connection.project !== held.project || connection.fingerprint !== held.fingerprint) {
    throw new McpGrantNotGiven(`the server calls ${held.title} as another account now than the one this request names. ${again}`);
  }
  const gone = held.tools.filter((tool) => !connection.tools.includes(tool));
  if (gone.length > 0) throw new McpGrantNotGiven(`${gone.join(", ")} can no longer be asked for. ${again}`);
  const [task] = await tx.select({ assigneeId: tasks.assigneeId }).from(tasks).where(eq(tasks.id, held.task.id));
  if (task?.assigneeId !== held.agent.id) throw new McpGrantNotGiven(`@${held.agent.handle} no longer has ${held.task.ref}.`);
  const [agent] = await tx.select({ archivedAt: actors.archivedAt, kind: actors.kind }).from(actors).where(eq(actors.id, held.agent.id));
  if (agent === undefined || agent.kind !== "agent" || agent.archivedAt !== null) throw new McpGrantNotGiven(`@${held.agent.handle} is archived or gone.`);

  const taskId = held.scope === "task" ? held.task.id : null;
  const latest = await latestGrant(tx, held.agent.id, held.connection, taskId);
  const stands = held.latest === null ? latest === undefined : latest !== undefined && latest.id === held.latest.id && (latest.revokedAt !== null) === held.latest.revoked;
  if (!stands) {
    throw new McpGrantNotGiven(`@${held.agent.handle}'s grant for ${held.title} was given, replaced or revoked after this was asked, so this request gives nothing. ${again}`);
  }
  if (latest !== undefined && latest.revokedAt === null) {
    await tx.update(mcpGrants).set({ revokedAt: context.now, revokedBecause: "replaced", revokedBy: context.approvedBy.id }).where(eq(mcpGrants.id, latest.id));
  }
  await tx.insert(mcpGrants).values({
    connection: held.connection,
    agentId: held.agent.id,
    taskId,
    organization: held.organization,
    project: held.project,
    credentialFingerprint: held.fingerprint,
    tools: [...held.tools],
    decisionId: context.decisionId,
    grantedAt: context.now,
  });
  const until = mcpGrantExpiry(context.now, held.scope).toISOString();
  const where = held.scope === "agent" ? "wherever it works" : `in ${held.task.ref}`;
  return { said: `@${held.agent.handle} may call ${held.tools.join(", ")} of ${account(held)} ${where} until ${until}.` };
}

/** The agent's latest grant for a Task, then its latest for everywhere: the two a call of a Run can be let through under. */
export async function grantsOfRun(db: DbPool, agentId: string, connection: McpConnectionName, taskId: string | null): Promise<GrantRow[]> {
  const ofTask = taskId === null ? undefined : await latestGrant(db, agentId, connection, taskId);
  const everywhere = await latestGrant(db, agentId, connection, null);
  return [ofTask, everywhere].filter((row) => row !== undefined);
}

/** The tools of a connection a Run of this agent, for this Task or none, may call now: what its holding grants allow, of those checked. */
export async function callableTools(db: DbPool, connection: McpConnection, agentId: string, taskId: string | null, now: Date): Promise<string[]> {
  const rows = await grantsOfRun(db, agentId, connection.name, taskId);
  const granted = rows.filter((row) => grantStanding(row, connection, now) === "holds").flatMap((row) => row.tools);
  return [...new Set(granted.filter((tool) => connection.tools.includes(tool)))].toSorted();
}

/**
 * The connections of which such a Run may call something now, each with those tools: what its session is given the
 * entry for, and reads again when a tool is new to it (`run:deliver`'s `mcp`). Nothing is asked of the database on a
 * server with no connection.
 */
export async function callableConnections(db: DbPool, mcp: McpConnections, agentId: string, taskId: string | null, now: Date): Promise<{ readonly name: McpConnectionName; readonly tools: readonly string[] }[]> {
  const callable = [];
  for (const connection of mcp.all()) {
    const tools = await callableTools(db, connection, agentId, taskId, now);
    if (tools.length > 0) callable.push({ name: connection.name, tools });
  }
  return callable;
}

/** Whether a grant lets a call through now, and if not, why. */
export function grantStanding(row: Pick<GrantRow, "grantedAt" | "revokedAt" | "taskId" | "organization" | "project" | "credentialFingerprint">, connection: McpConnection | undefined, now: Date): "holds" | "revoked" | "expired" | "account_changed" {
  if (row.revokedAt !== null) return "revoked";
  if (mcpGrantExpiry(row.grantedAt, row.taskId === null ? "agent" : "task").getTime() <= now.getTime()) return "expired";
  if (connection === undefined || connection.organization !== row.organization || connection.project !== row.project || connection.fingerprint !== row.credentialFingerprint) {
    return "account_changed";
  }
  return "holds";
}

/**
 * Ends every grant held in a Task, when it is closed or handed on. The caller holds the Task's row, as approving a
 * request in that Task does, so none is given meanwhile.
 */
export async function revokeTaskGrants(tx: DbTx, taskId: string, because: Extract<McpGrantRevocation, "task_closed" | "task_handed_on">, byId: string, now = new Date()): Promise<number> {
  const ended = await tx
    .update(mcpGrants)
    .set({ revokedAt: now, revokedBecause: because, revokedBy: byId })
    .where(and(eq(mcpGrants.taskId, taskId), isNull(mcpGrants.revokedAt)))
    .returning({ id: mcpGrants.id });
  return ended.length;
}

/** Ends every grant of an agent being archived. The caller holds the agent's row; unarchiving brings none back. */
export async function revokeAgentGrants(tx: DbTx, agentId: string, byId: string, now = new Date()): Promise<number> {
  for (const connection of MCP_CONNECTIONS) await lockGrants(tx, agentId, connection);
  const ended = await tx
    .update(mcpGrants)
    .set({ revokedAt: now, revokedBecause: "agent_archived", revokedBy: byId })
    .where(and(eq(mcpGrants.agentId, agentId), isNull(mcpGrants.revokedAt)))
    .returning({ id: mcpGrants.id });
  return ended.length;
}

/** The owner ends one grant: an agent's for a connection, in the Task named or the one that holds everywhere. */
export async function revokeMcpGrant(tx: DbTx, actor: Actor, body: RevokeMcpGrantBody, mcp: McpConnections, now = new Date()): Promise<RevokeMcpGrantResponse> {
  requireOwner(actor, "Only the owner revokes a grant. A grant held in a Task ends when the Task is closed; to end one sooner, ask the owner: pier manual owner says how.");
  const agent = await actorByHandle(tx, body.agent);
  if (agent.kind !== "agent") throw new AgentNotFoundError(`@${agent.handle}`);
  let taskId: string | null = null;
  if (body.task !== undefined) {
    const named = namedBy(body.task);
    const [task] = named === undefined ? [] : await tx.select({ id: tasks.id }).from(tasks).where(named);
    if (task === undefined || !(await visibleTaskIds(tx, actor.id, [task.id])).has(task.id)) throw new TaskNotFoundError(body.task);
    taskId = task.id;
  }
  await lockGrants(tx, agent.id, body.connection);
  const [ended] = await tx
    .update(mcpGrants)
    .set({ revokedAt: now, revokedBecause: "owner", revokedBy: actor.id })
    .where(and(scopeRows(agent.id, body.connection, taskId), isNull(mcpGrants.revokedAt)))
    .returning({ id: mcpGrants.id });
  const all = await grantDtos(tx, actor, and(eq(mcpGrants.agentId, agent.id), eq(mcpGrants.connection, body.connection)), mcp, now);
  return { revoked: all.find((grant) => grant.id === ended?.id) ?? null, remaining: all.filter((grant) => grant.holds) };
}

/** The grants not revoked and not run out: every agent's for the owner, its own for an agent. */
export async function listMcpGrants(db: DbPool, actor: Actor, mcp: McpConnections, now = new Date()): Promise<McpGrantsResponse> {
  requireOwnerOrAgent(actor, "Only the owner, or an agent for itself, reads grants.");
  const whose = isOwner(actor) ? undefined : eq(mcpGrants.agentId, actor.id);
  const grants = await grantDtos(db, actor, and(isNull(mcpGrants.revokedAt), whose), mcp, now);
  const connections = mcp.all().map(({ name, title, organization, project, tools }) => ({ name, title, organization, project, tools: [...tools] }));
  return { grants: grants.filter((grant) => new Date(grant.expires_at).getTime() > now.getTime()), connections };
}

async function grantDtos(db: DbPool, reader: Actor, where: ReturnType<typeof and>, mcp: McpConnections, now: Date): Promise<McpGrantDto[]> {
  const rows = await db.select().from(mcpGrants).where(where).orderBy(desc(mcpGrants.grantedAt), desc(mcpGrants.id));
  if (rows.length === 0) return [];
  const taskIds = [...new Set(rows.flatMap((row) => (row.taskId === null ? [] : [row.taskId])))];
  const seen = await visibleTaskIds(db, reader.id, taskIds);
  const numbers = new Map(
    (seen.size === 0 ? [] : await db.select({ id: tasks.id, number: tasks.taskNumber }).from(tasks).where(inArray(tasks.id, [...seen]))).map((task) => [task.id, task.number]),
  );
  const approvers = await db
    .select({ id: taskDecisions.id, handle: actors.handle })
    .from(taskDecisions)
    .innerJoin(actors, eq(actors.id, taskDecisions.decidedBy))
    .where(inArray(taskDecisions.id, rows.map((row) => row.decisionId)));
  const approvedBy = new Map(approvers.map((row) => [row.id, row.handle]));
  const handles = new Map(
    (await db.select({ id: actors.id, handle: actors.handle }).from(actors).where(inArray(actors.id, [...new Set(rows.map((row) => row.agentId))]))).map((agent) => [agent.id, agent.handle]),
  );
  return rows.map((row) => {
    const scope: McpGrantScope = row.taskId === null ? "agent" : "task";
    const number = row.taskId === null ? undefined : numbers.get(row.taskId);
    return {
      id: row.id,
      connection: row.connection,
      organization: row.organization,
      project: row.project,
      agent: handles.get(row.agentId) ?? "",
      scope,
      task: number === undefined ? null : taskRef(number),
      tools: row.tools,
      approved_by: approvedBy.get(row.decisionId) ?? "",
      granted_at: row.grantedAt.toISOString(),
      expires_at: mcpGrantExpiry(row.grantedAt, scope).toISOString(),
      revoked_at: row.revokedAt?.toISOString() ?? null,
      revoked_because: row.revokedBecause,
      holds: grantStanding(row, mcp.named(row.connection), now) === "holds",
    };
  });
}
