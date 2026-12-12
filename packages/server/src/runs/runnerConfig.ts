import { and, eq, inArray, sql } from "drizzle-orm";
import { AT_WORK_RUN_STATUSES, DEFAULT_TASK_SLOTS, MAX_IDLE_STOP_MINUTES } from "@pier/shared/protocol";

import type { DbPool } from "../db/client.ts";
import { actors, runners, runs } from "../db/schema.ts";

export function idleStopOfConfig(config: Readonly<Record<string, unknown>> | undefined): number | null {
  const value = config?.idle_stop_minutes;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_IDLE_STOP_MINUTES ? value : null;
}

/** Reads `task_slots` from `runners.config`, falling back when unset or invalid. */
export function taskSlotsOfConfig(
  runnerConfig: Readonly<Record<string, unknown>> | null | undefined,
  fallback = DEFAULT_TASK_SLOTS,
): number {
  const configured = runnerConfig?.task_slots;
  return typeof configured === "number" && Number.isInteger(configured) && configured >= 0 ? configured : fallback;
}

const slotKey = (runnerId: string, runtime: string): string => `${runnerId} ${runtime}`;

/**
 * How many Runs may be at work at once, per runtime on a machine: they share
 * one login and its rate limits. A Run waiting between turns uses none of it.
 */
export function slotCounter(db: DbPool, defaultTaskSlots: number) {
  /** What is left per runtime on a machine: for any Run, and of that for Runs of Tasks. */
  type Capacity = { any: number; forTasks: number; idleStopMinutes: number | null };
  const left = new Map<string, Capacity>();
  const freeOn = async (runnerId: string, runtime: string): Promise<Capacity> => {
    const known = left.get(slotKey(runnerId, runtime));
    if (known !== undefined) return known;

    const [runner] = await db.select({ config: runners.config }).from(runners).where(eq(runners.id, runnerId));
    const taskSlots = taskSlotsOfConfig(runner?.config, defaultTaskSlots);
    const [atWork] = await db
      .select({
        all: sql<number>`count(*)::int`,
        forTasks: sql<number>`count(${runs.taskId})::int`,
      })
      .from(runs)
      .innerJoin(actors, eq(actors.id, runs.agentId))
      .where(and(eq(runs.runnerId, runnerId), eq(actors.runtime, runtime), inArray(runs.status, AT_WORK_RUN_STATUSES)));
    const free = {
      any: 1 + taskSlots - (atWork?.all ?? 0),
      forTasks: taskSlots - (atWork?.forTasks ?? 0),
      idleStopMinutes: idleStopOfConfig(runner?.config),
    };
    left.set(slotKey(runnerId, runtime), free);
    return free;
  };
  return {
    /** Which share is used up, if one is: all the machine has for the runtime, or what it has for Tasks. */
    async full(runnerId: string, runtime: string, forTask: boolean): Promise<"no_slot" | "no_task_slot" | undefined> {
      const free = await freeOn(runnerId, runtime);
      if (free.any <= 0) return "no_slot";
      if (forTask && free.forTasks <= 0) return "no_task_slot";
      return undefined;
    },
    /** Reserve one slot and return the idle policy read with its capacity for this pass. */
    take(runnerId: string, runtime: string, forTask: boolean): number | null {
      const free = left.get(slotKey(runnerId, runtime));
      if (free === undefined) return null;
      free.any -= 1;
      if (forTask) free.forTasks -= 1;
      return free.idleStopMinutes;
    },
  };
}
