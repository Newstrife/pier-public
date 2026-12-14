import { describe, expect, it } from "vitest";

import { runTimeline, type TimelineTrace } from "./runTimeline.ts";

let seq = 0;
const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 14, 8, minute));
const record = (minute: number, step: string, values: Partial<TimelineTrace> = {}): TimelineTrace => {
  seq += 1;
  return { id: `t${seq}`, seq, at: at(minute), step, reason: null, deliverySeq: null, turnSeq: null, detail: {}, ...values };
};
const none = () => [];

describe("a Run's timeline", () => {
  it("gives a delivery sent as a turn was ending to the turn after it, not to the one it came during", () => {
    const records = [
      record(0, "run_started", { deliverySeq: 1, detail: { from_human: true } }),
      record(0, "turn_start", { turnSeq: 1 }),
      // Came while turn 1 was at work, and its end reported only the first delivery.
      record(2, "delivered", { deliverySeq: 2, detail: { starts_turn: false } }),
      record(3, "turn_end", { turnSeq: 1, deliverySeq: 1, reason: "ok" }),
      record(3, "turn_start", { turnSeq: 2 }),
      record(5, "turn_end", { turnSeq: 2, deliverySeq: 2, reason: "ok" }),
    ];
    const timeline = runTimeline(records.toReversed(), (id) => (id === "t1" ? [{ id: "m", conv_seq: 4, author_handle: "alice", created_at: at(0).toISOString(), kind: "chat" }] : []));
    expect(timeline.turns).toEqual([
      { seq: 1, started_at: at(0).toISOString(), ended_at: at(3).toISOString(), outcome: "ok" },
      { seq: 2, started_at: at(3).toISOString(), ended_at: at(5).toISOString(), outcome: "ok" },
    ]);
    expect(timeline.deliveries.map((one) => [one.started_run, one.starts_turn, one.turn])).toEqual([
      [true, null, 0],
      [false, false, 1],
    ]);
    expect(timeline.deliveries[0]?.source).toEqual({
      messages: [{ id: "m", conv_seq: 4, author_handle: "alice", created_at: at(0).toISOString(), kind: "chat" }],
      from_human: true,
      retry: null,
    });
    expect(timeline.trimmed).toBe(false);
  });

  it("keeps what is still recorded when the start is not, and leaves a turn without its end open, not busy", () => {
    const records = [
      // The start and turn 1's start are older than what is kept.
      record(1, "turn_end", { turnSeq: 1, deliverySeq: 1, reason: "ok" }),
      record(4, "delivered", { deliverySeq: 2, detail: { starts_turn: true } }),
      record(4, "turn_start", { turnSeq: 2 }),
      // Repeated after a reconnection.
      record(5, "turn_start", { turnSeq: 2 }),
    ];
    const timeline = runTimeline(records, none);
    expect(timeline.turns).toEqual([
      { seq: 1, started_at: null, ended_at: at(1).toISOString(), outcome: "ok" },
      { seq: 2, started_at: at(4).toISOString(), ended_at: null, outcome: null },
    ]);
    expect(timeline.deliveries.map((one) => [one.started_run, one.starts_turn, one.turn])).toEqual([[false, true, null]]);
  });

  it("pairs the turns of a daemon that numbers none by order", () => {
    const timeline = runTimeline([record(0, "turn_start"), record(1, "turn_end", { reason: "error" }), record(2, "turn_start"), record(3, "turn_end", { reason: "ok" })], none);
    expect(timeline.turns.map((turn) => [turn.started_at, turn.ended_at, turn.outcome])).toEqual([
      [at(0).toISOString(), at(1).toISOString(), "error"],
      [at(2).toISOString(), at(3).toISOString(), "ok"],
    ]);
  });

  it("lists the newest, says so, and points a delivery at its turn among those listed", () => {
    const records = [1, 2, 3].flatMap((turn) => [
      record(turn * 10, "delivered", { deliverySeq: turn, detail: { starts_turn: true } }),
      record(turn * 10, "turn_start", { turnSeq: turn }),
      record(turn * 10 + 1, "turn_end", { turnSeq: turn, deliverySeq: turn, reason: "ok" }),
    ]);
    const timeline = runTimeline(records, none, 2);
    expect(timeline.trimmed).toBe(true);
    expect(timeline.turns.map((turn) => turn.seq)).toEqual([2, 3]);
    expect(timeline.deliveries.map((one) => one.turn)).toEqual([0, 1]);
  });
});
