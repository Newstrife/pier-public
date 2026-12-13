/**
 * What the Runs started for a conversation spent (T-586), `/api/conversations/:target/usage` and below: the badge's
 * summary, the details, how it compares with conversations like it, and what the Runs' transcripts record by part. What each does lives in
 * `usage/conversationUsage.ts`.
 *
 * These routes come after the `/api/*` sign-in, so each has an actor.
 */

import type { Hono } from "hono";

import type { DbPool } from "../db/client.ts";
import type { RunLogs } from "../runs/runLogs.ts";
import { getConversationPeers } from "../usage/conversationPeers.ts";
import { getConversationContext, getConversationUsage, getConversationUsageSummary } from "../usage/conversationUsage.ts";
import type { Env } from "./requestHelpers.ts";

export function serveConversationUsage(app: Hono<Env>, { db, runLogs }: { readonly db: DbPool; readonly runLogs: RunLogs | undefined }): void {
  app.get("/api/conversations/:target/usage/summary", async (c) => c.json(await getConversationUsageSummary(db, c.var.actor, c.req.param("target"))));
  app.get("/api/conversations/:target/usage/context", async (c) => c.json(await getConversationContext(db, c.var.actor, c.req.param("target"), runLogs)));
  app.get("/api/conversations/:target/usage/peers", async (c) => c.json(await getConversationPeers(db, c.var.actor, c.req.param("target"))));
  app.get("/api/conversations/:target/usage", async (c) => c.json(await getConversationUsage(db, c.var.actor, c.req.param("target"))));
}
