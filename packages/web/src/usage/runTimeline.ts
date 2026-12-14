/**
 * The timeline of a conversation's Runs (T-676): one lane per person or agent, each Run a bar on its agent's lane
 * with its turns on it, and each message that led to a delivery a mark on its author's lane, joined to where it
 * reached the Run. A message is placed by who wrote it and when, never by a guess at which Run of its author sent
 * it: an agent may write from another conversation. What the server wrote on its own, such as a pull request's
 * result under the assignee's name, goes on a lane of its own, and an agent's own wake coming back on the agent's.
 *
 * Long stretches where nothing happened are drawn as a short break that says how long it was, so a Run kept for a
 * day with minutes of work in it still shows its turns. Nothing is drawn as busy without a record of it: a turn
 * whose end was not recorded is a stub, unless it is the last turn of a Run still at work.
 */

import type { ActorDto, ConversationRunDto, ConversationRunTurnDto, ConversationWakeMessageDto } from "@pier/shared/protocol";

const MINUTE = 60_000;

/** What a message that led to a delivery was. */
export type SourceKind = "person" | "agent" | "event" | "server" | "wake";

export const SOURCE_LABEL: Readonly<Record<SourceKind, string>> = {
  person: "A person's message",
  agent: "An agent's message",
  event: "A change, such as to a Task",
  server: "From Pier itself, such as a pull request's result",
  wake: "An agent's own wake coming back",
};

/** Outside what a handle may be (`HANDLE_PATTERN`), so no person or agent shares this lane. */
export const SERVER_LANE = ":pier";

export interface TimelineLane {
  readonly key: string;
  readonly label: string;
  readonly kind: "person" | "agent" | "server";
}

export interface PlacedRun {
  readonly run: ConversationRunDto;
  readonly lane: string;
  readonly x0: number;
  readonly x1: number;
  /** Still alive: its bar runs to now. */
  readonly live: boolean;
}

export interface PlacedTurn {
  readonly runId: string;
  readonly lane: string;
  readonly index: number;
  readonly turn: ConversationRunTurnDto;
  readonly x0: number;
  readonly x1: number;
  /** Drawn as a stub: its start or end was not recorded. */
  readonly stub: boolean;
  readonly failed: boolean;
}

export interface PlacedSource {
  readonly message: ConversationWakeMessageDto;
  readonly kind: SourceKind;
  readonly lane: string;
  readonly x: number;
}

export interface PlacedDelivery {
  readonly runId: string;
  readonly lane: string;
  readonly index: number;
  readonly x: number;
  readonly startedRun: boolean;
  /** The messages that led to it, placed where they were written. */
  readonly sources: readonly PlacedSource[];
}

export interface AxisBreak {
  readonly x: number;
  readonly width: number;
  readonly ms: number;
}

export interface AxisTick {
  readonly x: number;
  readonly at: number;
}

export interface TimelineLayout {
  readonly lanes: readonly TimelineLane[];
  readonly runs: readonly PlacedRun[];
  readonly turns: readonly PlacedTurn[];
  readonly deliveries: readonly PlacedDelivery[];
  readonly breaks: readonly AxisBreak[];
  readonly ticks: readonly AxisTick[];
  readonly width: number;
  /** The span of time drawn, without the breaks. */
  readonly shownMs: number;
}

/** Where a time is drawn, and how much drawn time there is. */
export interface TimeScale {
  x(at: number): number;
  readonly width: number;
  readonly breaks: readonly AxisBreak[];
  readonly segments: readonly { readonly from: number; readonly to: number; readonly x: number }[];
}

export const BREAK_WIDTH = 28;
/** Around each thing that happened, this much time is drawn. */
const PAD_MS = 4 * MINUTE;
/** A quiet stretch longer than this becomes a break. */
const GAP_MS = 30 * MINUTE;
/** A stub's width, for a turn of which only one end is known. */
const STUB_PX = 6;

const ms = (iso: string): number => Date.parse(iso);

export function sourceKind(message: ConversationWakeMessageDto, people: ReadonlySet<string>): SourceKind {
  if (message.by_server === true) return "server";
  if (message.wake_return !== undefined) return "wake";
  if (message.kind !== "chat") return "event";
  return message.author_handle !== null && people.has(message.author_handle) ? "person" : "agent";
}

const laneOfSource = (message: ConversationWakeMessageDto): string => (message.by_server === true ? SERVER_LANE : (message.author_handle ?? "?"));

const isLive = (run: ConversationRunDto): boolean => run.ended_at === null && (run.status === "starting" || run.status === "running" || run.status === "idle");

/** Where a Run's bar ends: its end, or now while it is alive, never before its start. */
const runEnd = (run: ConversationRunDto, now: number): number =>
  run.ended_at !== null ? ms(run.ended_at) : isLive(run) ? Math.max(now, ms(run.started_at)) : ms(run.started_at);

/**
 * The scale: the times where something happened, each padded, merged into stretches drawn at `pxPerMinute`; the
 * quiet time between stretches longer than `GAP_MS` is a break of `BREAK_WIDTH`.
 */
export function timeScale(instants: readonly number[], pxPerMinute: number): TimeScale {
  const sorted = instants.filter(Number.isFinite).toSorted((a, b) => a - b);
  const stretches: { from: number; to: number }[] = [];
  for (const at of sorted) {
    const last = stretches.at(-1);
    if (last !== undefined && at - PAD_MS - last.to <= GAP_MS) last.to = Math.max(last.to, at + PAD_MS);
    else stretches.push({ from: at - PAD_MS, to: at + PAD_MS });
  }
  const perMs = pxPerMinute / MINUTE;
  const segments: { from: number; to: number; x: number }[] = [];
  const breaks: AxisBreak[] = [];
  let x = 0;
  stretches.forEach((stretch, index) => {
    if (index > 0) {
      const before = stretches[index - 1];
      breaks.push({ x, width: BREAK_WIDTH, ms: stretch.from - (before?.to ?? stretch.from) });
      x += BREAK_WIDTH;
    }
    segments.push({ ...stretch, x });
    x += (stretch.to - stretch.from) * perMs;
  });
  const width = Math.max(x, 1);
  return {
    width,
    breaks,
    segments,
    x(at: number): number {
      if (segments.length === 0) return 0;
      for (let index = 0; index < segments.length; index += 1) {
        const segment = segments[index];
        if (segment === undefined) continue;
        if (at < segment.from) {
          // In the break before this stretch: its middle.
          return index === 0 ? segment.x : segment.x - BREAK_WIDTH / 2;
        }
        if (at <= segment.to) return segment.x + (at - segment.from) * perMs;
      }
      return width;
    },
  };
}

/** Steps a tick may fall on, in minutes. */
const TICK_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1_440];
const MIN_TICK_GAP_PX = 72;

/** Ticks at round times, at least `MIN_TICK_GAP_PX` apart and clear of the breaks. */
export function axisTicks(scale: TimeScale, pxPerMinute: number): AxisTick[] {
  const step = (TICK_STEPS.find((minutes) => minutes * pxPerMinute >= MIN_TICK_GAP_PX) ?? 1_440) * MINUTE;
  const ticks: AxisTick[] = [];
  for (const segment of scale.segments) {
    for (let at = Math.ceil(segment.from / step) * step; at <= segment.to; at += step) {
      const x = scale.x(at);
      const last = ticks.at(-1);
      if (last !== undefined && x - last.x < MIN_TICK_GAP_PX) continue;
      // A label needs room before the next break.
      if (scale.breaks.some((gap) => gap.x > x && gap.x - x < 34)) continue;
      ticks.push({ x, at });
    }
  }
  return ticks;
}

/** The lanes: people first, then agents in the order they first appear, then Pier itself. */
function lanesOf(runs: readonly ConversationRunDto[], people: ReadonlySet<string>): TimelineLane[] {
  const firstSeen = new Map<string, number>();
  const see = (key: string, at: number): void => {
    firstSeen.set(key, Math.min(firstSeen.get(key) ?? Number.POSITIVE_INFINITY, at));
  };
  for (const run of runs) {
    see(run.agent_handle, ms(run.started_at));
    for (const delivery of run.timeline.deliveries) for (const message of delivery.source.messages) see(laneOfSource(message), ms(message.created_at));
  }
  const rank = (key: string): number => (key === SERVER_LANE ? 2 : people.has(key) ? 0 : 1);
  return [...firstSeen]
    .toSorted(([a, atA], [b, atB]) => rank(a) - rank(b) || atA - atB || a.localeCompare(b))
    .map(([key]) => ({ key, label: key === SERVER_LANE ? "Pier" : key, kind: key === SERVER_LANE ? "server" : people.has(key) ? "person" : "agent" }));
}

/** Where each turn is drawn on its Run, oldest first. */
function placeTurns(run: ConversationRunDto, x: (at: number) => number, now: number): PlacedTurn[] {
  const turns = run.timeline.turns;
  const live = isLive(run);
  return turns.map((turn, index): PlacedTurn => {
    const start = turn.started_at === null ? null : ms(turn.started_at);
    const end =
      turn.ended_at === null ? (live && index === turns.length - 1 && run.status === "running" ? Math.max(now, start ?? now) : null) : ms(turn.ended_at);
    const base = { runId: run.id, lane: run.agent_handle, index, turn, failed: turn.outcome !== null && turn.outcome !== "ok" };
    if (start !== null && end !== null) return { ...base, x0: x(start), x1: Math.max(x(end), x(start) + 2), stub: false };
    const at = x(start ?? end ?? ms(run.started_at));
    return start !== null ? { ...base, x0: at, x1: at + STUB_PX, stub: true } : { ...base, x0: at - STUB_PX, x1: at, stub: true };
  });
}

/** The timeline of the Runs listed, drawn at `pxPerMinute` outside the breaks. */
export function layoutTimeline(
  runs: readonly ConversationRunDto[],
  actors: readonly Pick<ActorDto, "handle" | "kind">[],
  pxPerMinute: number,
  now: number,
): TimelineLayout {
  const people = new Set(actors.filter((actor) => actor.kind === "human").map((actor) => actor.handle));
  const instants: number[] = [];
  for (const run of runs) {
    instants.push(ms(run.started_at), runEnd(run, now));
    for (const turn of run.timeline.turns) for (const at of [turn.started_at, turn.ended_at]) if (at !== null) instants.push(ms(at));
    for (const delivery of run.timeline.deliveries) {
      instants.push(ms(delivery.at));
      for (const message of delivery.source.messages) instants.push(ms(message.created_at));
    }
  }
  const scale = timeScale(instants, pxPerMinute);
  const x = (at: number): number => scale.x(at);
  const placedRuns = runs.map((run): PlacedRun => ({ run, lane: run.agent_handle, x0: x(ms(run.started_at)), x1: x(runEnd(run, now)), live: isLive(run) }));
  const deliveries = runs.flatMap((run) =>
    run.timeline.deliveries.map(
      (delivery, index): PlacedDelivery => ({
        runId: run.id,
        lane: run.agent_handle,
        index,
        x: x(ms(delivery.at)),
        startedRun: delivery.started_run,
        sources: delivery.source.messages.map((message) => ({
          message,
          kind: sourceKind(message, people),
          lane: laneOfSource(message),
          x: x(ms(message.created_at)),
        })),
      }),
    ),
  );
  return {
    lanes: lanesOf(runs, people),
    runs: placedRuns,
    turns: runs.flatMap((run) => placeTurns(run, x, now)),
    deliveries,
    breaks: scale.breaks,
    ticks: axisTicks(scale, pxPerMinute),
    width: scale.width,
    shownMs: scale.segments.reduce((sum, segment) => sum + segment.to - segment.from, 0),
  };
}

/** The zoom that draws the shown time across `width` pixels, within what a reader can still use. */
export function fitZoom(layoutAtOne: Pick<TimelineLayout, "shownMs" | "breaks">, width: number): number {
  const room = width - layoutAtOne.breaks.length * BREAK_WIDTH;
  const minutes = layoutAtOne.shownMs / MINUTE;
  if (minutes <= 0 || room <= 0) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, room / minutes));
}

export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 64;

/** How long, in a few characters: `40 s`, `12 min`, `3 h 5 min`, `2 d 4 h`. */
export function spanLabel(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1_000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
  return hours % 24 === 0 ? `${Math.floor(hours / 24)} d` : `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

/** How long a Run's recorded turns worked together, and over how many; null when it recorded no whole turn. */
export function workedOf(run: ConversationRunDto): { readonly ms: number; readonly turns: number } | null {
  const whole = run.timeline.turns.filter((turn) => turn.started_at !== null && turn.ended_at !== null);
  if (whole.length === 0) return null;
  return { ms: whole.reduce((sum, turn) => sum + ms(turn.ended_at ?? "") - ms(turn.started_at ?? ""), 0), turns: whole.length };
}

/** One line of the chain: a delivery, by whom and to whom, oldest first. */
export interface ChainRow {
  readonly key: string;
  readonly at: string;
  readonly run: ConversationRunDto;
  readonly startedRun: boolean;
  readonly startsTurn: boolean | null;
  readonly sources: readonly { readonly message: ConversationWakeMessageDto; readonly kind: SourceKind }[];
  readonly turn: ConversationRunTurnDto | null;
  readonly retry: boolean;
}

/** Every delivery listed, as the chain of who led to whose turn, in the order they came. */
export function chainRows(runs: readonly ConversationRunDto[], actors: readonly Pick<ActorDto, "handle" | "kind">[]): ChainRow[] {
  const people = new Set(actors.filter((actor) => actor.kind === "human").map((actor) => actor.handle));
  return runs
    .flatMap((run) =>
      run.timeline.deliveries.map(
        (delivery, index): ChainRow => ({
          key: `${run.id}:${index}`,
          at: delivery.at,
          run,
          startedRun: delivery.started_run,
          startsTurn: delivery.starts_turn,
          sources: delivery.source.messages.map((message) => ({ message, kind: sourceKind(message, people) })),
          turn: delivery.turn === null ? null : (run.timeline.turns[delivery.turn] ?? null),
          retry: delivery.source.retry !== null,
        }),
      ),
    )
    .toSorted((a, b) => ms(a.at) - ms(b.at) || a.key.localeCompare(b.key));
}

/** What the timeline leaves out, one line each; empty when it shows everything recorded. */
export function coverageNotes(data: { readonly runs: readonly ConversationRunDto[]; readonly more_runs: boolean; readonly total: { readonly runs: number } }): string[] {
  const notes: string[] = [];
  if (data.more_runs) notes.push(`Only the newest ${data.runs.length} of ${data.total.runs} runs are drawn.`);
  const unrecorded = data.runs.filter((run) => run.timeline.deliveries.length === 0 && run.timeline.turns.length === 0).length;
  if (unrecorded > 0) {
    notes.push(
      `${unrecorded === 1 ? "1 run has" : `${unrecorded} runs have`} no record of what woke ${unrecorded === 1 ? "it" : "them"} or of ${unrecorded === 1 ? "its" : "their"} turns (records are kept a week): only ${unrecorded === 1 ? "its span is" : "their spans are"} drawn.`,
    );
  }
  const trimmed = data.runs.filter((run) => run.timeline.trimmed).length;
  if (trimmed > 0) notes.push(`${trimmed === 1 ? "1 run shows" : `${trimmed} runs show`} only the newest 200 deliveries and turns.`);
  return notes;
}
