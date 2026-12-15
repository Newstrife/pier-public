import { describe, expect, it } from "vitest";

import type { TaskFlowResponse } from "@pier/shared/protocol";

import { handsOf } from "./flowHands.ts";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 14, 10, minute)).toISOString();
const ms = (minute: number) => Date.parse(at(minute));

describe("handsOf", () => {
  it("colours each stretch by whose hands it was in and totals each one's time", () => {
    const flow: Pick<TaskFlowResponse, "created_at" | "status" | "current" | "stretches"> = {
      created_at: at(0),
      status: "in_progress",
      current: { holder: { kind: "actor", handle: "scout" }, since: at(30), waiting_on: null, waiting_note: null, needs: [] },
      stretches: [
        { from_seq: 1, from: at(0), to: at(10), holder: { kind: "actor", handle: "scout" } },
        { from_seq: 4, from: at(10), to: at(30), holder: { kind: "actor", handle: "alice" } },
        { from_seq: 6, from: at(30), to: null, holder: { kind: "actor", handle: "scout" } },
      ],
    };
    const hands = handsOf(flow, ms(45), (handle) => handle !== "alice");
    expect(hands.parts.map((part) => [part.tone, part.who, (part.end - part.start) / 60_000])).toEqual([
      ["agent", "scout", 10],
      ["person", "alice", 20],
      ["agent", "scout", 15],
    ]);
    expect(hands.totals).toEqual([
      { who: "scout", ms: 25 * 60_000, tone: "agent" },
      { who: "alice", ms: 20 * 60_000, tone: "person" },
    ]);
    expect(hands.end).toBe(ms(45));
  });

  it("ends a closed Task when it closed, with nothing after it", () => {
    const hands = handsOf(
      {
        created_at: at(0),
        status: "done",
        current: { holder: { kind: "done" }, since: at(20), waiting_on: null, waiting_note: null, needs: [] },
        stretches: [
          { from_seq: 1, from: at(0), to: at(5), holder: { kind: "backlog" } },
          { from_seq: 2, from: at(5), to: at(20), holder: { kind: "actor", handle: "scout" } },
          { from_seq: 9, from: at(20), to: null, holder: { kind: "done" } },
        ],
      },
      ms(90),
      () => true,
    );
    expect(hands.end).toBe(ms(20));
    expect(hands.parts.map((part) => part.tone)).toEqual(["idle", "agent"]);
  });
});
