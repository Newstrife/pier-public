import { describe, expect, it } from "vitest";

import { agentDetail } from "./wakeTracesForAgents.ts";

describe("what of a wake record's detail an agent is shown", () => {
  it("keeps flags, counts and codes picked by name, each of its own shape", () => {
    expect(
      agentDetail({
        starts_turn: true,
        wake_depth: 2,
        by: "runtime",
        runtime: "claude",
        error_class: "rate_limited",
        until: "2026-12-12T10:00:00.000Z",
      }),
    ).toEqual({ starts_turn: true, wake_depth: 2, by: "runtime", runtime: "claude", error_class: "rate_limited", until: "2026-12-12T10:00:00.000Z" });
  });

  it("keeps who paused the computer a Run waits for", () => {
    expect(agentDetail({ by: "upgrade" })).toEqual({ by: "upgrade" });
    expect(agentDetail({ by: "owner" })).toEqual({ by: "owner" });
  });

  it("leaves out words, ids of other conversations and Runs, and anything of another shape", () => {
    expect(
      agentDetail({
        why: "The runtime said: token sk-123 was refused",
        retry: "turn failed: quota",
        runner_id: "5e000000-0000-4000-8000-000000000001",
        run_id: "5e000000-0000-4000-8000-000000000002",
        for_conversation_id: "5e000000-0000-4000-8000-000000000003",
        run_conversation_id: "5e000000-0000-4000-8000-000000000004",
        task_ref: "T-9",
        starts_turn: "yes",
        hop: 1.5,
        limit: { failure: "quota" },
        by: "someone said so",
        until: "tomorrow",
      }),
    ).toEqual({});
  });

  it("writes an error class it does not know as other", () => {
    expect(agentDetail({ error_class: "Your key sk-123 expired" })).toEqual({ error_class: "other" });
  });
});
