import { describe, expect, it } from "vitest";

import type { AgentMcpGapDto, AgentMcpResponse } from "@pier/shared/protocol";

import { agentMcpView, gapNote, serverCounts } from "./agentMcp.ts";

const response = (more: Partial<AgentMcpResponse> = {}): AgentMcpResponse => ({ days: 30, runs_total: 3, runs_read: 3, servers: [], gaps: [], ...more });
const gap = (more: Partial<AgentMcpGapDto>): AgentMcpGapDto => ({ reason: "partial", runs: 1, runtime: null, runner: null, ...more });
const github = { server: "github", calls: 3, last_at: "2026-12-13T10:00:00.000Z", last_conversation: null, tools: [{ tool: "get_pr", calls: 3, last_at: "2026-12-13T10:00:00.000Z" }] };

describe("agentMcpView", () => {
  it("says none only when every Run was read whole on a runtime that names its MCP calls", () => {
    expect(agentMcpView(response())).toEqual({ kind: "none" });
    expect(agentMcpView(response({ runs_total: 0, runs_read: 0 }))).toEqual({ kind: "none" });
    expect(agentMcpView(response({ gaps: [gap({ reason: "unreported_runtime", runtime: "antigravity" })] }))).toEqual({
      kind: "found",
      notes: ["1 Run ran on Antigravity, which does not say which calls are MCP tools."],
    });
  });

  it("says only that nothing could be read when no Run was", () => {
    expect(agentMcpView(response({ runs_read: 0, gaps: [gap({ reason: "runner_offline", runs: 3, runner: "mini" })] }))).toEqual({
      kind: "unread",
      notes: ["3 Runs on mini were not read: that computer's daemon is not connected."],
    });
  });

  it("lists what was found with what may be missing", () => {
    expect(agentMcpView(response({ servers: [github] }))).toEqual({ kind: "found", notes: [] });
    expect(agentMcpView(response({ servers: [github], gaps: [gap({ reason: "older_runs", runs: 12 })] }))).toEqual({
      kind: "found",
      notes: ["12 Runs older than the newest 1,000 were not read."],
    });
  });
});

describe("gapNote", () => {
  it("says each reason in a sentence", () => {
    expect(gapNote(gap({ reason: "unreported_runtime" }))).toBe("1 Run ran on a runtime Pier did not record, so its MCP calls cannot be told apart.");
    expect(gapNote(gap({ reason: "partial" }))).toBe("1 Run had a transcript too long to read whole, or called more tools than are listed for one Run.");
    expect(gapNote(gap({ reason: "unmarked", runs: 4, runtime: "codex" }))).toBe("4 Runs on Codex ran before Pier kept each call's MCP server, so their MCP calls are not listed.");
    expect(gapNote(gap({ reason: "not_supported", runs: 2, runner: "pro16" }))).toBe("2 Runs on pro16 were not read: that computer's daemon is too old to read MCP calls.");
    expect(gapNote(gap({ reason: "timeout", runner: "mini" }))).toBe("1 Run on mini was not read: that computer's daemon did not answer in time.");
    expect(gapNote(gap({ reason: "no_transcript", runs: 2, runner: "mini" }))).toBe("No transcript was kept of 2 Runs on mini.");
  });
});

describe("serverCounts", () => {
  it("counts tools and calls", () => {
    expect(serverCounts(github)).toBe("1 tool · 3 calls");
    expect(serverCounts({ calls: 1_200, tools: [1, 2] })).toBe("2 tools · 1,200 calls");
  });
});
