/**
 * Saved messages' routes (T-410), `/api/saved` and below: save a message, remove a save, and list what one saved.
 * What each does lives in `saved/saved.ts`.
 *
 * These routes come after the `/api/*` sign-in, so each has an actor.
 */

import type { Hono } from "hono";

import type { DbPool } from "../db/client.ts";
import { listSaved, savedIds, saveMessage, unsaveMessage } from "../saved/saved.ts";
import { jsonBody, type Env } from "./requestHelpers.ts";

export function serveSaved(app: Hono<Env>, { db }: { readonly db: DbPool }): void {
  app.get("/api/saved", async (c) => c.json(await listSaved(db, c.var.actor, c.req.query())));
  app.get("/api/saved/ids", async (c) => c.json(await savedIds(db, c.var.actor)));
  app.post("/api/saved", async (c) => {
    const body = await jsonBody(c.req);
    return c.json(await db.transaction((tx) => saveMessage(tx, c.var.actor, body)));
  });
  app.delete("/api/saved/:id", async (c) => c.json(await db.transaction((tx) => unsaveMessage(tx, c.var.actor, c.req.param("id")))));
}
