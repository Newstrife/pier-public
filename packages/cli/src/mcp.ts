/**
 * `pier mcp ...`: the remote MCP servers the Pier server calls for agents (T-602). An agent asks for a grant in a
 * Task it has, and the owner approves it there; the owner revokes; both read what holds and what was called.
 */

import { parseArgs } from "node:util";

import {
  MCP_GRANT_DAYS,
  unhandledVerb,
  verbOf,
  type McpCallsResponse,
  type McpGrantDto,
  type McpGrantsResponse,
  type RevokeMcpGrantBody,
  type RevokeMcpGrantResponse,
  type TaskResponse,
  type UpdateTaskBody,
} from "@pier/shared/protocol";

import { UsageError, type Client } from "./api.ts";

interface McpContext {
  readonly client: Client;
  readonly show: <T>(response: T, asText: (response: T) => string) => void;
}

const EXIT = { done: 0 } as const;

export const MCP_HELP = `  mcp request <connection> --task <T-n> --tools <a,b>
                                 In a Task you have, from its own session: ask the owner to let you call these
                                 tools of a remote MCP server the Pier server calls for you, such as sentry. The
                                 Task waits for the owner; approved, you may call them in this Task for ${MCP_GRANT_DAYS.task} days,
                                 or until it is closed or handed on. A new request replaces the grant whole, so
                                 name every tool you need (pier manual mcp)
      --for-agent                  ask for yourself wherever you work, every Task and conversation, for ${MCP_GRANT_DAYS.agent} days
      --reason <text>              why, added to the request
  mcp revoke @handle <connection>
                                 The owner: end the agent's grant that holds wherever it works. Its next call is
                                 refused, and nothing brings the grant back
      --task <T-n>                 end its grant for that Task instead
  mcp list                       The connections and the tools that can be asked for, and the grants that hold:
                                 yours, or as the owner every agent's
  mcp calls                      The latest calls made through the server where you can see, let through or refused
      --agent @handle              only that agent's
      --limit <n>                  how many (default 50)`;

const until = (iso: string): string => iso.slice(0, 16).replace("T", " ") + " UTC";

function formatGrant(grant: McpGrantDto): string {
  const where = grant.scope === "agent" ? "wherever it works" : `in ${grant.task ?? "a Task you cannot see"}`;
  const state = grant.holds ? `until ${until(grant.expires_at)}` : grant.revoked_at !== null ? `ended (${(grant.revoked_because ?? "revoked").replaceAll("_", " ")})` : "does not hold now";
  return `@${grant.agent}  ${grant.connection} (${grant.organization}/${grant.project})  ${where}  ${state}\n    tools: ${grant.tools.join(", ")}`;
}

export function formatMcpGrants({ grants, connections }: McpGrantsResponse): string {
  const set =
    connections === undefined
      ? []
      : connections.length === 0
        ? ["No remote MCP server is set up on this server."]
        : connections.map((each) => `${each.name}  ${each.title} (${each.organization}/${each.project})\n    can be asked for: ${each.tools.length === 0 ? "nothing yet" : each.tools.join(", ")}`);
  const held = grants.length === 0 ? ["No grant holds."] : grants.map(formatGrant);
  return [...set, ...held].join("\n");
}

export function formatMcpCalls({ calls }: McpCallsResponse): string {
  if (calls.length === 0) return "No calls where you can see.";
  return calls
    .map((call) => {
      const where = call.task ?? "outside a Task";
      const outcome = call.refused === null ? `let through (${call.grant_scope === "agent" ? "the agent's grant" : "the Task's grant"})` : `refused: ${call.refused.replaceAll("_", " ")}`;
      return `${until(call.called_at)}  @${call.agent}  ${call.connection} ${call.tool}  ${where}  ${outcome}`;
    })
    .join("\n");
}

export function formatMcpRevoked({ revoked, remaining }: RevokeMcpGrantResponse): string {
  const first = revoked === null ? "No such grant held: nothing was ended." : `Ended: ${formatGrant(revoked)}`;
  const still = remaining.length === 0 ? "It has no other grant for this connection: every call is refused now." : `It may still call under:\n${remaining.map(formatGrant).join("\n")}`;
  return `${first}\n${still}`;
}

export async function mcpCommand({ client, show }: McpContext, args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      task: { type: "string" },
      tools: { type: "string" },
      "for-agent": { type: "boolean" },
      reason: { type: "string" },
      agent: { type: "string" },
      limit: { type: "string" },
    },
  });
  const [action, ...rest] = positionals;
  const verb = verbOf("mcp", action);
  if (verb === undefined) throw new UsageError("Use pier mcp request, pier mcp revoke, pier mcp list or pier mcp calls (pier manual mcp).");
  const task = values.task?.toUpperCase();
  if (task !== undefined && !/^T-\d+$/.test(task)) throw new UsageError(`Name the Task as T-<n>, not "${values.task}".`);

  switch (verb) {
    case "request": {
      const [connection, ...extra] = rest;
      const tools = (values.tools ?? "").split(",").map((tool) => tool.trim()).filter((tool) => tool !== "");
      if (connection === undefined || extra.length > 0 || task === undefined || tools.length === 0) {
        throw new UsageError("Say which connection, in which Task, and which tools: pier mcp request sentry --task T-12 --tools get_issue,find_issues. pier mcp list shows what can be asked for.");
      }
      const body: UpdateTaskBody = {
        status: "waiting",
        waiting_on: "approval",
        // The server knows the connections; a name it does not have is refused with those it has.
        waiting_action: { kind: "grant_mcp", connection: connection as "sentry", tools, ...(values["for-agent"] === true ? { for_agent: true } : {}) },
        ...(values.reason === undefined || values.reason.trim() === "" ? {} : { waiting_note: values.reason }),
      };
      show(await client.patch<TaskResponse>(`/api/tasks/${task}`, body), (response) =>
        `Asked; ${task} waits for the owner. Approved, you are woken there and the tools are in your session from its next turn.\n` +
        `A grant you have now holds as it is until then.\n${response.task.waiting_note ?? ""}`.trimEnd(),
      );
      return EXIT.done;
    }
    case "revoke": {
      const [handle, connection, ...extra] = rest;
      if (handle === undefined || connection === undefined || extra.length > 0) {
        throw new UsageError("Say whose grant and for which connection: pier mcp revoke @scout sentry, with --task T-12 for the one that holds in that Task.");
      }
      const body: RevokeMcpGrantBody = { agent: handle.replace(/^@/, ""), connection: connection as "sentry", ...(task === undefined ? {} : { task }) };
      show(await client.post<RevokeMcpGrantResponse>("/api/mcp/grants/revoke", body), formatMcpRevoked);
      return EXIT.done;
    }
    case "list":
      if (rest.length > 0) throw new UsageError("pier mcp list takes no name.");
      show(await client.get<McpGrantsResponse>("/api/mcp/grants"), formatMcpGrants);
      return EXIT.done;
    case "calls": {
      if (rest.length > 0) throw new UsageError("pier mcp calls takes --agent @handle and --limit <n>.");
      const query = new URLSearchParams();
      if (values.agent !== undefined) query.set("agent", values.agent.replace(/^@/, ""));
      if (values.limit !== undefined) query.set("limit", values.limit);
      const text = query.toString();
      show(await client.get<McpCallsResponse>(`/api/mcp/calls${text === "" ? "" : `?${text}`}`), formatMcpCalls);
      return EXIT.done;
    }
    default:
      return unhandledVerb(verb);
  }
}
