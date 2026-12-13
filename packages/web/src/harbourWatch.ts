/**
 * The Inbox-Zero harbour watch log on the `Activity` screen: which agents are at work, on watch or asleep, from
 * `GET /api/actors` and `GET /api/runs` (T-176).
 */

import { isRunAtWork, type ActorDto, type RunDto } from "@pier/shared/protocol";

export const MAX_WATCH_LOG_CRITTERS = 20;

export type HarbourCritterWatchState = "at_work" | "on_watch" | "asleep";

export interface HarbourWatchCritter {
  readonly handle: string;
  readonly avatarSeed: string | null;
  readonly state: HarbourCritterWatchState;
  /** Accessible label and hover tooltip describing the agent's current harbour watch state. */
  readonly label: string;
}

export interface HarbourWatchCounts {
  readonly atWorkCount: number;
  readonly onWatchCount: number;
  readonly asleepCount: number;
}

export interface HarbourWatchLog extends HarbourWatchCounts {
  /** Understated Inbox-Zero harbour watch log sentence derived from live workspace agents and Runs. */
  readonly line: string;
  readonly totalAgents: number;
  /** Workspace agent critters ordered `at_work` first, then `on_watch`, then `asleep`, up to `maxCritters`. */
  readonly critters: readonly HarbourWatchCritter[];
  /** Additional workspace agents omitted past `maxCritters`. */
  readonly overflowCount: number;
}

export interface BuildHarbourWatchLogOptions {
  readonly actors: readonly Pick<ActorDto, "handle" | "kind" | "avatar_seed">[];
  readonly runs: readonly Pick<RunDto, "agent_handle" | "status" | "conversation">[];
  readonly maxCritters?: number | undefined;
}

/**
 * Formats the single-sentence Inbox-Zero harbour watch log line from live agent counts:
 * - When any agent is actively running a turn: `Your watch is clear — 3 critters at work.`
 * - Otherwise, when all agents are standing watch (`idle`) or asleep: `All quiet on the pier — 12 critters asleep, 2 on watch.`
 */
export function formatHarbourWatchLine({ atWorkCount, onWatchCount, asleepCount }: HarbourWatchCounts): string {
  const total = atWorkCount + onWatchCount + asleepCount;
  if (total <= 0) {
    return "All quiet on the pier — nothing waiting on you.";
  }

  if (atWorkCount > 0) {
    const parts = [`${atWorkCount} ${atWorkCount === 1 ? "critter" : "critters"} at work`];
    if (onWatchCount > 0) parts.push(`${onWatchCount} on watch`);
    if (asleepCount > 0) parts.push(`${asleepCount} asleep`);
    return `Your watch is clear — ${parts.join(", ")}.`;
  }

  if (asleepCount > 0) {
    const parts = [`${asleepCount} ${asleepCount === 1 ? "critter" : "critters"} asleep`];
    if (onWatchCount > 0) parts.push(`${onWatchCount} on watch`);
    return `All quiet on the pier — ${parts.join(", ")}.`;
  }

  return `All quiet on the pier — ${onWatchCount} ${onWatchCount === 1 ? "critter" : "critters"} on watch.`;
}

const WATCH_STATE_RANK: Readonly<Record<HarbourCritterWatchState, number>> = {
  at_work: 0,
  on_watch: 1,
  asleep: 2,
};

/**
 * Derives the Inbox-Zero harbour watch log sentence and ordered pixel critter roster from
 * `GET /api/actors` and `GET /api/runs`, distinguishing agents actively running turns (`at_work`),
 * agents with warm between-turn processes (`on_watch`), and sleeping agents without a live Run (`asleep`).
 */
export function buildHarbourWatchLog({
  actors,
  runs,
  maxCritters = MAX_WATCH_LOG_CRITTERS,
}: BuildHarbourWatchLogOptions): HarbourWatchLog {
  const humanHandles = new Set<string>();
  const agentByHandle = new Map<string, { readonly handle: string; readonly avatarSeed: string | null }>();

  for (const actor of actors) {
    if (actor.kind === "human") {
      humanHandles.add(actor.handle);
      continue;
    }
    agentByHandle.set(actor.handle, {
      handle: actor.handle,
      avatarSeed: actor.avatar_seed ?? null,
    });
  }

  const runSummaryByHandle = new Map<
    string,
    {
      hasAtWork: boolean;
      hasIdle: boolean;
      readonly workTargets: string[];
      readonly watchTargets: string[];
    }
  >();

  for (const run of runs) {
    if (humanHandles.has(run.agent_handle)) continue;
    if (!agentByHandle.has(run.agent_handle)) {
      agentByHandle.set(run.agent_handle, { handle: run.agent_handle, avatarSeed: null });
    }
    let summary = runSummaryByHandle.get(run.agent_handle);
    if (summary === undefined) {
      summary = { hasAtWork: false, hasIdle: false, workTargets: [], watchTargets: [] };
      runSummaryByHandle.set(run.agent_handle, summary);
    }
    const target = run.conversation?.target;
    if (isRunAtWork(run.status)) {
      summary.hasAtWork = true;
      if (target !== undefined && !summary.workTargets.includes(target)) {
        summary.workTargets.push(target);
      }
    } else if (run.status === "idle") {
      summary.hasIdle = true;
      if (target !== undefined && !summary.watchTargets.includes(target)) {
        summary.watchTargets.push(target);
      }
    }
  }

  let atWorkCount = 0;
  let onWatchCount = 0;
  let asleepCount = 0;
  const allCritters: HarbourWatchCritter[] = [];

  for (const agent of agentByHandle.values()) {
    const summary = runSummaryByHandle.get(agent.handle);
    let state: HarbourCritterWatchState;
    let label: string;
    if (summary?.hasAtWork === true) {
      state = "at_work";
      atWorkCount += 1;
      label =
        summary.workTargets.length > 0
          ? `@${agent.handle} — at work in ${summary.workTargets.join(", ")}`
          : `@${agent.handle} — at work`;
    } else if (summary?.hasIdle === true) {
      state = "on_watch";
      onWatchCount += 1;
      label =
        summary.watchTargets.length > 0
          ? `@${agent.handle} — on watch in ${summary.watchTargets.join(", ")}`
          : `@${agent.handle} — on watch`;
    } else {
      state = "asleep";
      asleepCount += 1;
      label = `@${agent.handle} — asleep`;
    }
    allCritters.push({
      handle: agent.handle,
      avatarSeed: agent.avatarSeed,
      state,
      label,
    });
  }

  allCritters.sort((a, b) => {
    const rankDiff = WATCH_STATE_RANK[a.state] - WATCH_STATE_RANK[b.state];
    return rankDiff !== 0 ? rankDiff : a.handle.localeCompare(b.handle);
  });

  const cap = Math.max(0, Math.floor(maxCritters));
  const critters = allCritters.slice(0, cap);
  return {
    line: formatHarbourWatchLine({ atWorkCount, onWatchCount, asleepCount }),
    atWorkCount,
    onWatchCount,
    asleepCount,
    totalAgents: allCritters.length,
    critters,
    overflowCount: Math.max(0, allCritters.length - critters.length),
  };
}
