import { describe, expect, it } from "vitest";

import type { ConversationRunDto, ConversationRunTimelineDto, ConversationWakeMessageDto } from "@pier/shared/protocol";

import { BREAK_WIDTH, chainRows, coverageNotes, layoutTimeline, SERVER_LANE, sourceKind, spanLabel, timeScale, workedOf } from "./runTimeline.ts";

const T0 = Date.UTC(2026, 11, 14, 8, 0);
const iso = (minute: number): string => new Date(T0 + minute * 60_000).toISOString();
const actors = [
  { handle: "alice", kind: "human" as const },
  { handle: "pick", kind: "agent" as const },
  { handle: "tibo", kind: "agent" as const },
  { handle: "server", kind: "agent" as const },
];
const message = (seq: number, author: string, minute: number, extra: Partial<ConversationWakeMessageDto> = {}): ConversationWakeMessageDto => ({
  id: `m${seq}`,
  conv_seq: seq,
  author_handle: author,
  created_at: iso(minute),
  kind: "chat",
  ...extra,
});
const NO_TIMELINE: ConversationRunTimelineDto = { deliveries: [], turns: [], trimmed: false };
const run = (id: string, agent: string, from: number, to: number | null, timeline: ConversationRunTimelineDto = NO_TIMELINE, status: ConversationRunDto["status"] = "stopped"): ConversationRunDto => ({
  id,
  agent_handle: agent,
  status,
  started_at: iso(from),
  ended_at: to === null ? null : iso(to),
  runtime: "claude",
  model: null,
  runner_name: "mini",
  session_start: "fresh",
  turns: null,
  last_context_tokens: null,
  tokens: { input: { value: 0, status: "complete" }, output: { value: 0, status: "complete" }, cache_read: { value: 0, status: "complete" }, cache_write: { value: 0, status: "complete" } } as unknown as ConversationRunDto["tokens"],
  cost: { usd: 0, status: "complete" } as unknown as ConversationRunDto["cost"],
  started_by: null,
  later_deliveries: null,
  timeline,
});

describe("the time scale", () => {
  it("draws what happened at the zoom, and a long quiet stretch as a short break", () => {
    const scale = timeScale([T0, T0 + 10 * 60_000, T0 + 600 * 60_000], 2);
    expect(scale.breaks).toHaveLength(1);
    // 4 minutes of padding each side of 0..10, at 2 px a minute.
    expect(scale.x(T0)).toBe(8);
    expect(scale.x(T0 + 10 * 60_000)).toBe(28);
    // In the break: its middle.
    expect(scale.x(T0 + 300 * 60_000)).toBe(36 + BREAK_WIDTH / 2);
    expect(scale.breaks[0]?.ms).toBe((600 - 4 - 14) * 60_000);
    expect(scale.x(T0 + 600 * 60_000)).toBe(36 + BREAK_WIDTH + 8);
  });
});

describe("a conversation's timeline", () => {
  const pickRun = run("r1", "pick", 0, 30, {
    deliveries: [
      { at: iso(1), started_run: true, starts_turn: null, turn: 0, source: { messages: [message(1, "alice", 0)], from_human: true, retry: null } },
      { at: iso(20), started_run: false, starts_turn: true, turn: 1, source: { messages: [message(5, "tibo", 19)], from_human: false, retry: null } },
      { at: iso(25), started_run: false, starts_turn: true, turn: null, source: { messages: [message(6, "pick", 25, { kind: "event", wake_return: 3 })], from_human: false, retry: null } },
    ],
    turns: [
      { seq: 1, started_at: iso(1), ended_at: iso(10), outcome: "ok" },
      { seq: 2, started_at: iso(20), ended_at: null, outcome: null },
    ],
    trimmed: false,
  });
  const tiboRun = run("r2", "tibo", 12, 19, {
    deliveries: [{ at: iso(12), started_run: true, starts_turn: null, turn: null, source: { messages: [message(3, "pick", 11), message(4, "pick", 11, { kind: "event", by_server: true })], from_human: false, retry: null }}],
    turns: [],
    trimmed: false,
  });

  it("puts people first, then agents as they appear, then Pier, and each message on its author's lane", () => {
    const layout = layoutTimeline([pickRun, tiboRun], actors, 2, T0 + 60 * 60_000);
    expect(layout.lanes.map((lane) => [lane.key, lane.kind])).toEqual([
      ["alice", "person"],
      ["pick", "agent"],
      ["tibo", "agent"],
      [SERVER_LANE, "server"],
    ]);
    const intoTibo = layout.deliveries.find((one) => one.runId === "r2");
    expect(intoTibo?.sources.map((source) => [source.lane, source.kind])).toEqual([
      ["pick", "agent"],
      [SERVER_LANE, "server"],
    ]);
    expect(layout.deliveries.find((one) => one.runId === "r1" && one.index === 2)?.sources[0]?.kind).toBe("wake");
  });

  it("keeps an actor named server apart from what Pier wrote", () => {
    const serverRun = run("r3", "server", 40, 45, {
      deliveries: [{ at: iso(40), started_run: true, starts_turn: null, turn: null, source: { messages: [message(9, "server", 39, { kind: "event", by_server: true })], from_human: false, retry: null } }],
      turns: [],
      trimmed: false,
    });
    const lanes = layoutTimeline([serverRun], actors, 2, T0 + 60 * 60_000).lanes;
    expect(lanes.map((lane) => [lane.key, lane.label, lane.kind])).toEqual([
      ["server", "server", "agent"],
      [SERVER_LANE, "Pier", "server"],
    ]);
  });

  it("draws a turn whose end was not recorded as a stub, and as at work only while its Run is", () => {
    const ended = layoutTimeline([pickRun], actors, 2, T0 + 60 * 60_000).turns[1];
    expect(ended?.stub).toBe(true);
    expect((ended?.x1 ?? 0) - (ended?.x0 ?? 0)).toBe(6);
    const working = layoutTimeline([{ ...pickRun, ended_at: null, status: "running" }], actors, 2, T0 + 40 * 60_000).turns[1];
    expect(working?.stub).toBe(false);
    // A clock read before the Run began still draws it from its start on.
    const early = layoutTimeline([{ ...pickRun, ended_at: null, status: "running" }], actors, 2, T0 - 60_000);
    expect(early.runs[0]?.x1).toBeGreaterThanOrEqual(early.runs[0]?.x0 ?? 0);
    expect((early.turns[1]?.x1 ?? 0) - (early.turns[1]?.x0 ?? 0)).toBeGreaterThan(0);
  });

  it("lists the chain in the order things came, with the turn each was given", () => {
    const rows = chainRows([pickRun, tiboRun], actors);
    expect(rows.map((row) => [row.run.agent_handle, row.sources.map((source) => source.kind).join("+"), row.turn?.seq ?? null])).toEqual([
      ["pick", "person", 1],
      ["tibo", "agent+server", null],
      ["pick", "agent", 2],
      ["pick", "wake", null],
    ]);
  });

  it("adds up how long a Run's whole turns worked", () => {
    expect(workedOf(pickRun)).toEqual({ ms: 9 * 60_000, turns: 1 });
    expect(workedOf(tiboRun)).toBeNull();
  });

  it("says what it leaves out", () => {
    expect(coverageNotes({ runs: [pickRun, run("old", "pick", 0, 1), { ...tiboRun, timeline: { ...tiboRun.timeline, trimmed: true } }], more_runs: true, total: { runs: 60 } })).toEqual([
      "Only the newest 3 of 60 runs are drawn.",
      "1 run has no record of what woke it or of its turns (records are kept a week): only its span is drawn.",
      "1 run shows only the newest 200 deliveries and turns.",
    ]);
  });
});

describe("words", () => {
  it("tells kinds of messages apart", () => {
    const people = new Set(["alice"]);
    expect(sourceKind(message(1, "alice", 0), people)).toBe("person");
    expect(sourceKind(message(1, "alice", 0, { kind: "event" }), people)).toBe("event");
    expect(sourceKind(message(1, "pick", 0, { kind: "event", by_server: true }), people)).toBe("server");
  });

  it("says how long", () => {
    expect([spanLabel(40_000), spanLabel(12 * 60_000), spanLabel(185 * 60_000), spanLabel(52 * 3_600_000)]).toEqual(["40 s", "12 min", "3 h 5 min", "2 d 4 h"]);
  });
});
