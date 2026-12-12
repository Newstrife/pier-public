/**
 * The collaboration map's routes (T-251), `/api/collab` and below: who reached whom, read on request from what the
 * reader may read. The reading lives in `collab/collab.ts`.
 *
 * The agent review also checks for an owner web session and uses ordinary conversation membership.
 * These routes come after the `/api/*` sign-in, so each has an actor.
 */

import type { Hono } from "hono";

import { collabItemsQuerySchema, collabQuerySchema, parseWith } from "@pier/shared/core";

import { getAgentReview } from "../collab/agentReview.ts";
import { getCollab, getCollabItems } from "../collab/collab.ts";
import type { DbPool } from "../db/client.ts";
import type { RuntimeRelease } from "../release.ts";
import { valid, type Env } from "./requestHelpers.ts";

export function serveCollab(app: Hono<Env>, { db, now, release }: {
  readonly db: DbPool;
  readonly now: () => Date;
  readonly release: RuntimeRelease | undefined;
}): void {
  app.get("/api/agent-review", async (c) => c.json(await getAgentReview(db, c.var.actor, c.req.query("period"), now(), release)));
  app.get("/api/collab", async (c) => c.json(await getCollab(db, c.var.actor, valid(parseWith(collabQuerySchema, c.req.query())), now())));
  app.get("/api/collab/items", async (c) =>
    c.json(await getCollabItems(db, c.var.actor, valid(parseWith(collabItemsQuerySchema, c.req.query())), now())),
  );
}
