/**
 * What a day did to the Tasks (T-422): `GET /api/tasks/day?since=&until=`. The reading lives in `tasks/taskDay.ts`.
 * What it did to Docs and what the owners decided (T-558): `GET /api/day?since=&until=`, read in `day/dayRecords.ts`.
 *
 * Registered before `GET /api/tasks/:ref`, which would take `day` for a reference, and after the `/api/*` sign-in.
 */

import type { Hono } from "hono";
import { z } from "zod";

import { parseWith } from "@pier/shared/core";

import type { DbPool } from "../db/client.ts";
import { getDayRecords } from "../day/dayRecords.ts";
import { getTaskTrends } from "../tasks/taskTrends.ts";
import { getTaskDay } from "../tasks/taskDay.ts";
import type { TaskLiveState } from "../tasks/taskView.ts";
import { valid, type Env } from "./requestHelpers.ts";

/** The span of one day, as the page that asks counts its days. */
const taskDayQuerySchema = z.strictObject({
  since: z.iso.datetime({ offset: true }),
  until: z.iso.datetime({ offset: true }),
});

export function serveTaskDay(app: Hono<Env>, { db, live, now }: { readonly db: DbPool; readonly live: TaskLiveState; readonly now: () => Date }): void {
  app.get("/api/tasks/day/trends", async (c) =>
    c.json(await getTaskTrends(db, c.var.actor, c.req.query("day") ?? "", c.req.query("tz"), now())),
  );
  app.get("/api/day", async (c) => c.json(await getDayRecords(db, c.var.actor, valid(parseWith(taskDayQuerySchema, c.req.query())))));
  app.get("/api/tasks/day", async (c) => c.json(await getTaskDay(db, c.var.actor, valid(parseWith(taskDayQuerySchema, c.req.query())), live)));
}
