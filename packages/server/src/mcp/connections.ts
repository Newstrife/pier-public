/**
 * The remote MCP servers this server calls for agents, and the credential for each (docs/DESIGN.md §4.5 item 6).
 *
 * One for now: Sentry's hosted server, bound to one organization and project. It is read from plain environment
 * variables, as everything the server is told is (docs/SUBSTRATE_AND_STACK.md): no row holds the credential, and no
 * request can name another host. A connection is who it calls as, not only its name: a grant holds for the
 * organization, project and credential it was approved for.
 */

import { createHash } from "node:crypto";

import type { McpConnectionName } from "@pier/shared/protocol";

export interface McpConnection {
  readonly name: McpConnectionName;
  /** What the owner reads on a request: the service by its own name. */
  readonly title: string;
  readonly organization: string;
  readonly project: string;
  /** Where calls are sent. Built here from the fixed host and the two slugs. */
  readonly url: string;
  /** The `Authorization` header upstream takes. Never leaves the server. */
  readonly authorization: string;
  /** SHA-256 of the credential, in hex: what a grant remembers of it. */
  readonly fingerprint: string;
  /**
   * The tools an agent may ask for: those someone has checked to be what they say, with the credential in use.
   * Upstream may offer more; they are neither listed nor called.
   */
  readonly tools: readonly string[];
}

/**
 * Sentry's tools that were checked to only read, with a credential that only reads one project. None yet: the list
 * is filled in once that check was made against the real service (T-602), and until then nothing can be asked for.
 */
export const SENTRY_CHECKED_TOOLS: readonly string[] = [];

const SENTRY_HOST = "https://mcp.sentry.dev";
const SLUG = /^[a-z0-9][a-z0-9_-]{0,99}$/;

export const fingerprintOf = (credential: string): string => createHash("sha256").update(credential).digest("hex");

/**
 * The connections the environment sets up. Sentry needs all three of `PIER_MCP_SENTRY_ORG`, `PIER_MCP_SENTRY_PROJECT`
 * and `PIER_MCP_SENTRY_TOKEN`; with none of them there is no connection, and with only some the server does not start.
 */
export function mcpConnectionsFromEnv(env: Readonly<Record<string, string | undefined>>): readonly McpConnection[] {
  const organization = env.PIER_MCP_SENTRY_ORG?.trim() ?? "";
  const project = env.PIER_MCP_SENTRY_PROJECT?.trim() ?? "";
  const token = env.PIER_MCP_SENTRY_TOKEN?.trim() ?? "";
  if (organization === "" && project === "" && token === "") return [];
  if (organization === "" || project === "" || token === "") {
    throw new Error("Set PIER_MCP_SENTRY_ORG, PIER_MCP_SENTRY_PROJECT and PIER_MCP_SENTRY_TOKEN together, or none of them.");
  }
  for (const [name, value] of [["PIER_MCP_SENTRY_ORG", organization], ["PIER_MCP_SENTRY_PROJECT", project]] as const) {
    if (!SLUG.test(value)) throw new Error(`${name} must be a Sentry slug: lowercase letters, digits, - and _.`);
  }
  return [sentryConnection({ organization, project, token })];
}

export function sentryConnection(values: { readonly organization: string; readonly project: string; readonly token: string; readonly tools?: readonly string[] }): McpConnection {
  return {
    name: "sentry",
    title: "Sentry",
    organization: values.organization,
    project: values.project,
    // `skills=inspect` leaves out the tools that change things; the credential's own scopes are what holds.
    url: `${SENTRY_HOST}/mcp/${values.organization}/${values.project}?skills=inspect`,
    // `Sentry-Bearer` is Sentry's scheme for an API token; `Bearer` is taken by its OAuth.
    authorization: `Sentry-Bearer ${values.token}`,
    fingerprint: fingerprintOf(values.token),
    tools: values.tools ?? SENTRY_CHECKED_TOOLS,
  };
}

/** The connections a server was started with. Looked up by name wherever a grant is asked for, given or used. */
export interface McpConnections {
  named(name: McpConnectionName): McpConnection | undefined;
  all(): readonly McpConnection[];
}

export function createMcpConnections(connections: readonly McpConnection[]): McpConnections {
  return { named: (name) => connections.find((each) => each.name === name), all: () => connections };
}

export const NO_MCP_CONNECTIONS: McpConnections = createMcpConnections([]);
