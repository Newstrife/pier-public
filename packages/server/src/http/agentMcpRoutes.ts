/**
 * Which MCP tools an agent's Runs called (T-603), `/api/agents/:handle/mcp`. What it does lives in `usage/agentMcp.ts`.
 *
 * This route comes after the `/api/*` sign-in, so it has an actor.
 */

import type { Hono } from "hono";

import type { DbPool } from "../db/client.ts";
import type { RunLogs } from "../runs/runLogs.ts";
import { getAgentMcp } from "../usage/agentMcp.ts";
import type { Env } from "./requestHelpers.ts";

export function serveAgentMcp(app: Hono<Env>, { db, runLogs }: { readonly db: DbPool; readonly runLogs: RunLogs | undefined }): void {
  app.get("/api/agents/:handle/mcp", async (c) => c.json(await getAgentMcp(db, c.var.actor, c.req.param("handle"), runLogs)));
}
