import type { ActorDto, TaskFlowResponse, TaskWaitingOn } from "@pier/shared/protocol";

import { countsFor, groupFlow, stretchLabel } from "./flow.ts";
import { turnsByAgent, type TurnHistory } from "./flowTurns.ts";

export const LANE_LABELS = {
  you: "Waiting for you",
  agent: "Waiting for agents",
  running: "Agent running",
  gap: "No turn recorded",
  outside: "External wait",
  other: "Other waits",
  person: "With a person",
  todo: "Not started",
  nobody: "Unassigned",
  backlog: "Backlog",
  closed: "Closed",
  unknown: "Unknown",
};
export type Lane = keyof typeof LANE_LABELS;

export interface Period {
  readonly start: number;
  readonly end: number;
  readonly ms: number;
  readonly lane: Lane;
  /** The beginning of the handoff, also the request's message for a wait. */
  readonly seq: number;
  readonly who: string | undefined;
  readonly waitingOn: TaskWaitingOn | null;
}

interface FlowTiming {
  readonly now: number;
  readonly viewer: string;
  readonly actors: readonly Pick<ActorDto, "kind" | "handle">[];
  readonly history: TurnHistory | undefined;
  readonly liveRun: string | undefined;
}

const longer = (a: Period | undefined, b: Period) => a === undefined || b.ms > a.ms ? b : a;

/**
 * Partition elapsed time. Explicit waits own their whole interval even when an agent continues working.
 * In the remaining time count only the holder's turns in this workroom. Never infer activity from chat.
 */
export function flowTime(flow: TaskFlowResponse, { now, viewer, actors, history, liveRun }: FlowTiming) {
  const start = Date.parse(flow.created_at);
  const closed = flow.status === "done" || flow.status === "canceled";
  const end = closed ? (flow.current.since === null ? null : Math.max(start, Date.parse(flow.current.since))) : Math.max(start, now);
  const total = end === null ? null : end - start;
  const kinds = new Map(actors.map((actor) => [actor.handle, actor.kind]));
  const { agents, since } = turnsByAgent(history, liveRun, now);
  const periods: Period[] = [];
  let wait: Period | undefined;
  let gap: Period | undefined;
  let lastTurn: number | undefined;
  let cursor = start;
  let status = flow.nodes.flatMap((node) => node.changes).find((c) => c.kind === "status")?.from ?? flow.status;

  const groups = groupFlow(flow).map(({ stretch, nodes }) => {
    const { holder, from_seq: seq } = stretch;
    const who = countsFor(holder);
    const handle = holder.kind === "actor" ? holder.handle : undefined;
    const open = stretch.to === null;
    const first = nodes.find((node) => node.seq === seq);
    const asked = first?.changes.find((change) => change.kind === "asked");
    const waitingOn = asked?.waiting_on ?? (open ? flow.current.waiting_on : null);
    const claimed = nodes.find((node) => node.changes.some((c) => c.kind === "status" && c.from === "todo"));
    const started = claimed && Date.parse(claimed.at);
    for (const node of nodes) {
      for (const change of node.changes) {
        if (change.kind !== "status") continue;
        status = change.to;
      }
    }

    // Boundaries can share a timestamp or be slightly out of order. Do not count a minute twice.
    const until = end ?? Date.parse(stretch.to ?? stretch.from);
    const from = Math.max(cursor, Math.min(until, Date.parse(stretch.from)));
    const to = Math.max(from, Math.min(until, stretch.to === null ? until : Date.parse(stretch.to)));
    if (from > cursor) {
      periods.push({ start: cursor, end: from, ms: from - cursor, seq, who: undefined, waitingOn: null, lane: "unknown" });
    }
    cursor = from;
    let running = 0;
    let missing = false;
    function record(lane: Lane, stop: number) {
      const ms = stop - cursor;
      if (ms <= 0) return;
      const period = { start: cursor, end: stop, ms, seq, who, lane, waitingOn };
      periods.push(period);
      cursor = stop;
      if (lane === "running") {
        running += ms;
        if (open) lastTurn = stop;
      }
      if (lane === "unknown") missing = true;
      if (lane === "gap") gap = longer(gap, period);
      if (waitingOn !== null && lane !== "unknown") wait = longer(wait, period);
    }

    function category(): Lane {
      if (holder.kind === "unclear") return "unknown";
      if (holder.kind === "done" || holder.kind === "canceled") return "closed";
      if (holder.kind === "outside") return "outside";
      if (holder.kind === "backlog" || holder.kind === "nobody") return holder.kind;
      if (waitingOn !== null || holder.kind === "person") {
        if (handle === viewer) return "you";
        return handle !== undefined && kinds.get(handle) === "agent" ? "agent" : "other";
      }
      if (status === "todo") return "todo";
      if (handle === undefined) return "unknown";
      if (kinds.get(handle) === "human") return "person";
      return "running";
    }

    const lane = category();
    const turns = handle === undefined ? undefined : agents.get(handle);
    // An agent's first turn often includes claiming the Task. Preserve that turn if it started before the claim.
    if (
      started !== undefined &&
      (lane === "running" || lane === "person") &&
      !turns?.some((turn) => turn.kind === "running" && turn.start < started && turn.end > from)
    ) {
      record("todo", Math.min(started, to));
    }
    if (lane === "running" && turns !== undefined) {
      record("unknown", Math.min(since, to));
      // An unmatched end can reach back across earlier Runs. Defer its unknown tail until the next
      // start, so a confirmed turn always wins where the two overlap.
      let unknownUntil = cursor;
      function betweenTurns(stop: number) {
        record("unknown", Math.min(unknownUntil, stop));
        record("gap", stop);
      }
      for (const turn of turns) {
        if (turn.start >= to) break;
        if (turn.end <= cursor) continue;
        betweenTurns(turn.start);
        if (turn.kind === "unknown") unknownUntil = Math.max(unknownUntil, turn.end);
        else record("running", Math.min(to, turn.end));
      }
      betweenTurns(to);
    } else {
      // No turn boundaries for the assignee is not evidence that the entire stretch was idle.
      record(lane === "running" ? "unknown" : lane, to);
    }
    const recipient = lane === "you" ? "you" : who ?? "something outside Pier";
    const label = waitingOn === null || holder.kind === "unclear"
      ? stretchLabel(holder)
      : `${open ? "Waiting" : "Waited"} for ${recipient}`;
    const marker: Lane = missing && running === 0 ? "unknown" : lane;
    return { seq, lane: marker, label, nodes, open, ms: to - from, running, missing };
  });
  if (end !== null && cursor < end) {
    periods.push({ start: cursor, end, ms: end - cursor, seq: 0, lane: "unknown", who: undefined, waitingOn: null });
  }

  const lanes = (Object.keys(LANE_LABELS) as Lane[]).flatMap((lane) => {
    const parts = periods.filter((period) => period.lane === lane);
    if (parts.length === 0 && !["you", "agent", "running", "gap"].includes(lane)) return [];
    const ms = parts.reduce((sum, part) => sum + part.ms, 0);
    return [{ lane, parts, ms }];
  });
  return { start, end, total, closed, groups, lanes, wait, gap, lastTurn, incomplete: end === null || lanes.some(({ lane }) => lane === "unknown") };
}
