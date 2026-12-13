/**
 * Routes for the remote MCP servers the server calls for agents (T-602), `/api/mcp` and below: which grants hold, the
 * owner's revoking of one, the calls that were made, and the MCP entry a Run's session calls. What each does lives in
 * `mcp/grants.ts`, `mcp/calls.ts` and `mcp/entry.ts`; a grant is asked for on a Task (`waiting_action` of kind
 * `grant_mcp`) and given by approving that request.
 *
 * These routes come after the `/api/*` sign-in, so each has an actor.
 */

import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { parseWith, revokeMcpGrantBodySchema } from "@pier/shared/core";
import { MCP_CONNECTIONS, type McpConnectionName } from "@pier/shared/protocol";

import type { DbPool } from "../db/client.ts";
import type { McpConnections } from "../mcp/connections.ts";
import { listMcpCalls } from "../mcp/calls.ts";
import { answerMcp } from "../mcp/entry.ts";
import { listMcpGrants, revokeMcpGrant } from "../mcp/grants.ts";
import type { McpUpstream } from "../mcp/upstream.ts";
import { ForbiddenError, InvalidRequestError } from "../errors.ts";
import { jsonBody, valid, type Env } from "./requestHelpers.ts";

/** What a Run sends its entry: the daemon's proxy passes on no more (runProxy.ts). */
const MAX_ENTRY_BODY_BYTES = 1024 * 1024;

export function serveMcp(
  app: Hono<Env>,
  { db, mcp, upstream, now }: { readonly db: DbPool; readonly mcp: McpConnections; readonly upstream: McpUpstream; readonly now: () => Date },
): void {
  app.get("/api/mcp/grants", async (c) => c.json(await listMcpGrants(db, c.var.actor, mcp, now())));
  app.post("/api/mcp/grants/revoke", async (c) => {
    const body = valid(parseWith(revokeMcpGrantBodySchema, await jsonBody(c.req)));
    return c.json(await db.transaction((tx) => revokeMcpGrant(tx, c.var.actor, body, mcp, now())));
  });
  app.get("/api/mcp/calls", async (c) => c.json(await listMcpCalls(db, c.var.actor, { agent: c.req.query("agent"), limit: c.req.query("limit") })));

  // The entry keeps no session and opens no stream, so there is nothing to GET or DELETE (MCP's HTTP transport: 405).
  app.on(["GET", "DELETE"], "/api/mcp/:connection", (c) => c.body(null, 405, { allow: "POST" }));
  app.post(
    "/api/mcp/:connection",
    bodyLimit({ maxSize: MAX_ENTRY_BODY_BYTES, onError: () => { throw new InvalidRequestError("The request body is too large."); } }),
    async (c) => {
      const actor = c.var.actor;
      const { run } = actor;
      if (actor.kind !== "agent" || run === undefined) throw new ForbiddenError("Only an agent's session calls this, through its machine's daemon.");
      const name = c.req.param("connection");
      if (!(MCP_CONNECTIONS as readonly string[]).includes(name)) throw new InvalidRequestError(`No connection is named ${name}. There is: ${MCP_CONNECTIONS.join(", ")}.`);
      const answer = await answerMcp({ db, mcp, upstream, now }, { ...actor, run }, name as McpConnectionName, await jsonBody(c.req));
      return answer.status === 202 ? c.body(null, 202) : c.json(answer.body);
    },
  );
}
