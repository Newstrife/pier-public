/**
 * The collaboration map's arithmetic (T-251): the span a period names, totals and one actor's dealings, all from what `GET /api/collab` returned.
 */

import { COLLAB_KINDS, type CollabEdgeDto, type CollabKind } from "@pier/shared/protocol";

import { startOfDay } from "../time.ts";

export const COLLAB_PERIODS = ["today", "7d", "30d"] as const;
export type CollabPeriod = (typeof COLLAB_PERIODS)[number];
export const DEFAULT_COLLAB_PERIOD: CollabPeriod = "7d";

export const PERIOD_LABEL: Record<CollabPeriod, string> = { today: "Today", "7d": "7 days", "30d": "30 days" };

const DAY_MS = 24 * 60 * 60 * 1000;

/** Where a period starts, from `now`. */
export function sinceOf(period: CollabPeriod, now: Date, timeZone: string): Date {
  switch (period) {
    case "today":
      return startOfDay(now, timeZone);
    case "7d":
      return new Date(now.getTime() - 7 * DAY_MS);
    case "30d":
      return new Date(now.getTime() - 30 * DAY_MS);
  }
}

export const totalOf = (edge: Pick<CollabEdgeDto, CollabKind>): number => edge.mention + edge.dm + edge.task + edge.ask;

/** "12 @ · 3 DM · 2 Tasks · 4 asks", leaving out what is none. */
export function describeCounts(counts: Pick<CollabEdgeDto, CollabKind>): string {
  const said = [
    counts.mention > 0 ? `${counts.mention} @` : null,
    counts.dm > 0 ? `${counts.dm} DM` : null,
    counts.task > 0 ? `${counts.task} ${counts.task === 1 ? "Task" : "Tasks"}` : null,
    counts.ask > 0 ? `${counts.ask} ${counts.ask === 1 ? "ask" : "asks"}` : null,
  ].filter((part) => part !== null);
  return said.length === 0 ? "nothing" : said.join(" · ");
}

export interface Partner {
  readonly handle: string;
  readonly total: number;
}

export interface Dealings {
  readonly out: Pick<CollabEdgeDto, CollabKind>;
  readonly in: Pick<CollabEdgeDto, CollabKind>;
  /** Whom they reached, the most first. */
  readonly reached: Partner[];
  /** Who reached them, the most first. */
  readonly reachedBy: Partner[];
  /** How long their asks waited for others. */
  readonly waitedOnOthers: number;
  /** How long others' asks waited for them, and how many still wait. */
  readonly othersWaited: number;
  readonly stillWaiting: number;
}

const zero = (): { -readonly [K in CollabKind]: number } => ({ mention: 0, dm: 0, task: 0, ask: 0 });

/** One actor's dealings, from the edges at either end of which they are. */
export function dealingsOf(handle: string, edges: readonly CollabEdgeDto[]): Dealings {
  const out = zero();
  const into = zero();
  const reached: Partner[] = [];
  const reachedBy: Partner[] = [];
  let waitedOnOthers = 0;
  let othersWaited = 0;
  let stillWaiting = 0;
  for (const edge of edges) {
    if (edge.from === handle) {
      for (const kind of COLLAB_KINDS) out[kind] += edge[kind];
      reached.push({ handle: edge.to, total: totalOf(edge) });
      waitedOnOthers += edge.ask_waited_ms;
    }
    if (edge.to === handle) {
      for (const kind of COLLAB_KINDS) into[kind] += edge[kind];
      reachedBy.push({ handle: edge.from, total: totalOf(edge) });
      othersWaited += edge.ask_waited_ms;
      stillWaiting += edge.ask_open;
    }
  }
  const byTotal = (a: Partner, b: Partner): number => b.total - a.total || a.handle.localeCompare(b.handle);
  return {
    out,
    in: into,
    reached: reached.toSorted(byTotal),
    reachedBy: reachedBy.toSorted(byTotal),
    waitedOnOthers,
    othersWaited,
    stillWaiting,
  };
}

/** Each interaction has one recipient and one kind. A message can reach several recipients. */
export function interactionCounts(edges: readonly CollabEdgeDto[]): Pick<CollabEdgeDto, CollabKind> {
  const counts = zero();
  for (const edge of edges) {
    for (const kind of COLLAB_KINDS) counts[kind] += edge[kind];
  }
  return counts;
}
