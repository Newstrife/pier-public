import { describe, expect, it } from "vitest";

import type { WakeTraceDto } from "@pier/shared/protocol";

import { readTurns, turnsByAgent } from "./flowTurns.ts";

const trace = (step: WakeTraceDto["step"], at: number, turn_seq: number | null = 1): WakeTraceDto => ({
  at: new Date(at).toISOString(), id: String(at), conversation_id: "room", run_id: "run", agent_handle: "scout", step, turn_seq,
  conversation_target: "T-1", reason: null, detail: { text: "extra" }, delivery_seq: null, source_message_ids: ["message"],
});
const signal = new AbortController().signal;

describe("turn history in one workroom", () => {
  it("joins pages in chronological order and keeps only this room's boundaries", async () => {
    const history = await readTurns({
      async debugTraces(query) {
        expect(query).toMatchObject({ conversationId: "room", limit: 500 });
        return query?.before === "older"
          ? { traces: [trace("turn_start", 10), trace("delivered", 5)], next_before: null }
          : { traces: [{ ...trace("turn_end", 50), conversation_id: "other" }, trace("turn_end", 20)], next_before: "older" };
      },
    }, "room", signal);
    expect(history.boundaries.map((item) => item.step)).toEqual(["turn_start", "turn_end"]);
    expect(history.boundaries[0]).not.toHaveProperty("detail");
    expect(history.boundaries[0]).not.toHaveProperty("source_message_ids");
    expect(turnsByAgent(history, undefined, 100).agents.get("scout")).toEqual([{ start: 10, end: 20, kind: "running" }]);
  });

  it("bounds a large room and reports the cutoff even if its oldest visible event is a delivery", async () => {
    let pages = 0;
    const history = await readTurns({
      async debugTraces() {
        pages++;
        return { traces: [trace("delivered", 100 - pages)], next_before: String(pages) };
      },
    }, "room", signal);
    expect(pages).toBe(4);
    expect(history.truncatedAt).toBe(96);
  });

  it("requires a live Run to extend a turn and marks missing or interrupted turns unknown", () => {
    const boundaries = [
      trace("run_started", 5, null), trace("turn_end", 10), trace("turn_start", 20, 2), trace("turn_end", 25, 2),
      trace("turn_start", 45, 4), trace("run_stopped", 50, null), { ...trace("turn_start", 60), run_id: "next" },
    ];
    const turns = (live?: string) => turnsByAgent({ boundaries, truncatedAt: null }, live, 100).agents.get("scout");
    expect(turns("next")).toEqual([
      { start: 5, end: 10, kind: "unknown" },
      { start: 20, end: 25, kind: "running" },
      { start: 25, end: 45, kind: "unknown" },
      { start: 45, end: 50, kind: "unknown" },
      { start: 60, end: 100, kind: "running" },
    ]);
    expect(turns()?.at(-1)?.kind).toBe("unknown");
  });
});
