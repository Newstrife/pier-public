/**
 * What the `Remote MCP grants` section of Agent Details says (T-602): the grants an agent holds to call a remote MCP
 * server through the Pier server, and what revoking one would end.
 */

import type { McpGrantDto, McpGrantsResponse } from "@pier/shared/protocol";

export type McpGrantsView =
  /** No remote MCP server is set up and the agent holds nothing: the section is not shown. */
  | { readonly kind: "hidden" }
  | { readonly kind: "none" }
  | { readonly kind: "held"; readonly grants: readonly McpGrantDto[] };

/** The agent's grants that let a call through now, the one for everywhere first. */
export function mcpGrantsView(response: McpGrantsResponse, handle: string): McpGrantsView {
  const grants = response.grants.filter((grant) => grant.agent === handle && grant.holds).toSorted((a, b) => Number(b.scope === "agent") - Number(a.scope === "agent"));
  if (grants.length > 0) return { kind: "held", grants };
  return (response.connections?.length ?? 0) === 0 ? { kind: "hidden" } : { kind: "none" };
}

/** `Sentry's acme/web`, by the connection's own title when the server names it. */
export function accountOf(grant: McpGrantDto, response: McpGrantsResponse): string {
  const title = response.connections?.find((each) => each.name === grant.connection)?.title ?? grant.connection;
  return `${title} (${grant.organization}/${grant.project})`;
}

/** Where a grant holds, in a few words. */
export const whereOf = (grant: McpGrantDto): string => (grant.scope === "agent" ? "Everywhere it works" : grant.task === null ? "In one Task" : `In ${grant.task}`);

/** What the owner is told before revoking: what ends, and that nothing brings it back. */
export function revokeWarning(grant: McpGrantDto, handle: string): string {
  const where = grant.scope === "agent" ? "everywhere it works" : grant.task === null ? "in that Task" : `in ${grant.task}`;
  return `@${handle} can no longer call ${grant.tools.join(", ")} ${where}, from its next call on. Nothing brings the grant back: it has to ask again. A grant it holds elsewhere stays.`;
}
