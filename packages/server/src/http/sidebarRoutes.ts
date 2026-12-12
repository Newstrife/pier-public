/**
 * Putting one's sidebar in order (T-421): `PUT /api/sidebar/order`. The writing lives in
 * `conversations/sidebarOrder.ts`; only the caller's own lists are told they changed.
 *
 * This route comes after the `/api/*` sign-in, so it has an actor.
 */

import type { Hono } from "hono";

import { parseWith, sidebarOrderBodySchema } from "@pier/shared/core";

import { setSidebarOrder } from "../conversations/sidebarOrder.ts";
import type { DbPool } from "../db/client.ts";
import { jsonBody, valid, type Env } from "./requestHelpers.ts";

export interface SidebarRouteOptions {
  readonly db: DbPool;
  readonly onChannelsChanged?: ((actorId?: string) => void) | undefined;
  readonly onActorsChanged?: ((actorId?: string) => void) | undefined;
  readonly onDocChanged?: ((actorId?: string) => void) | undefined;
}

export function serveSidebar(app: Hono<Env>, { db, onChannelsChanged, onActorsChanged, onDocChanged }: SidebarRouteOptions): void {
  app.put("/api/sidebar/order", async (c) => {
    const body = valid(parseWith(sidebarOrderBodySchema, await jsonBody(c.req)));
    const { kinds, response } = await db.transaction((tx) => setSidebarOrder(tx, c.var.actor, body));
    if (kinds.has("channel") || kinds.has("private")) onChannelsChanged?.(c.var.actor.id);
    if (kinds.has("dm")) onActorsChanged?.(c.var.actor.id);
    if (kinds.has("doc")) onDocChanged?.(c.var.actor.id);
    return c.json(response);
  });
}
