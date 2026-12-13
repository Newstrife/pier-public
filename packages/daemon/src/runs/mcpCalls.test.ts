import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { RUN_MCP_LIMITS, type RunLogEntry } from "@pier/shared/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createMcpReader, mcpCallOf, mcpReading } from "./mcpCalls.ts";
import { TRANSCRIPT_FULL, transcriptFile } from "./transcripts.ts";

const tool = (name: string, at: string, more: Partial<Extract<RunLogEntry, { kind: "tool" }>> = {}): RunLogEntry => ({
  at,
  kind: "tool",
  tool: name,
  server: null,
  ...more,
});

const lines = (entries: readonly RunLogEntry[]): string => entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");

describe("mcpCallOf", () => {
  it("takes the server the runtime named, else Claude's and pi's mcp__<server>__<tool>, and nothing else", () => {
    expect(mcpCallOf(tool("github.fetch_pr", "t", { server: "codex_apps" }))).toEqual({ server: "codex_apps", tool: "github.fetch_pr" });
    expect(mcpCallOf(tool("mcp__github__create_issue", "t"))).toEqual({ server: "github", tool: "create_issue" });
    expect(mcpCallOf(tool("mcp__plugin_x__srv__do_it", "t"))).toEqual({ server: "plugin_x", tool: "srv__do_it" });
    expect(mcpCallOf(tool("Bash", "t"))).toBeUndefined();
    expect(mcpCallOf(tool("mcp__", "t"))).toBeUndefined();
    expect(mcpCallOf({ at: "t", kind: "text", text: "mcp__github__create_issue" })).toBeUndefined();
  });
});

describe("mcpReading", () => {
  it("counts each tool's calls, sub-agents' included, with the last time, newest first; old entries are unmarked", () => {
    const reading = mcpReading(
      [
        tool("mcp__github__create_issue", "2026-12-13T10:00:00.000Z"),
        tool("Bash", "2026-12-13T10:01:00.000Z"),
        { ...tool("mcp__github__create_issue", "2026-12-13T10:05:00.000Z"), sub_agent: "a1" },
        tool("mcp__linear__list_issues", "2026-12-13T10:03:00.000Z"),
        // Written by a daemon older than T-603: no `server` at all.
        { at: "2026-12-13T09:00:00.000Z", kind: "tool", tool: "github.fetch_pr" },
      ],
      false,
    );
    expect(reading).toEqual({
      calls: [
        { server: "github", tool: "create_issue", calls: 2, last_at: "2026-12-13T10:05:00.000Z" },
        { server: "linear", tool: "list_issues", calls: 1, last_at: "2026-12-13T10:03:00.000Z" },
      ],
      unmarked: 1,
      partial: false,
    });
  });

  it("is partial when the transcript was cut, filled up, or called more tools than are listed", () => {
    expect(mcpReading([], true).partial).toBe(true);
    expect(mcpReading([{ at: "t", kind: "text", text: TRANSCRIPT_FULL }], false).partial).toBe(true);
    const many = Array.from({ length: RUN_MCP_LIMITS.calls + 1 }, (_, i) => tool(`mcp__s__t${i}`, `2026-12-13T10:${String(i).padStart(2, "0")}:00.000Z`));
    const reading = mcpReading(many, false);
    expect(reading.partial).toBe(true);
    expect(reading.calls).toHaveLength(RUN_MCP_LIMITS.calls);
    expect(reading.calls[0]?.tool).toBe(`t${RUN_MCP_LIMITS.calls}`);
  });

  it("cuts a long name to the limit", () => {
    const [call] = mcpReading([tool(`mcp__${"s".repeat(300)}__t`, "t")], false).calls;
    expect(call?.server).toHaveLength(RUN_MCP_LIMITS.nameLength);
    expect(call?.server.endsWith("…")).toBe(true);
  });
});

describe("createMcpReader", () => {
  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "pier-mcp-"));
    await mkdir(join(home, "transcripts"));
  });
  afterEach(async () => await rm(home, { recursive: true, force: true }));

  const ONE = "00000000-0000-4000-8000-000000000001";
  const TWO = "00000000-0000-4000-8000-000000000002";
  const NONE = "00000000-0000-4000-8000-000000000003";

  it("reads only the transcripts it has, skips a torn line, and reads a file again once it grew", async () => {
    await writeFile(
      transcriptFile(home, ONE),
      `${lines([
        { at: "t0", kind: "input", text: "mcp__fake__input_mention" },
        tool("mcp__github__create_issue", "2026-12-13T10:00:00.000Z", { output: "x".repeat(5_000) }),
      ])}{"at":"t","kind":"tool","tool":"mcp__torn`,
    );
    await writeFile(transcriptFile(home, TWO), "");
    const reader = createMcpReader(home);

    expect(await reader.read([ONE, TWO, NONE, "not-a-uuid"])).toEqual([
      { run_id: ONE, calls: [{ server: "github", tool: "create_issue", calls: 1, last_at: "2026-12-13T10:00:00.000Z" }], unmarked: 0, partial: false },
      { run_id: TWO, calls: [], unmarked: 0, partial: false },
    ]);

    await appendFile(transcriptFile(home, ONE), `\n${lines([tool("mcp__github__create_issue", "2026-12-13T11:00:00.000Z")])}`);
    const [again] = await reader.read([ONE]);
    expect(again?.calls).toEqual([{ server: "github", tool: "create_issue", calls: 2, last_at: "2026-12-13T11:00:00.000Z" }]);
  });

  it("asks of no more Runs than the limit", async () => {
    const ids = Array.from({ length: RUN_MCP_LIMITS.runs + 1 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    for (const id of ids) await writeFile(transcriptFile(home, id), lines([tool("Bash", "t")]));
    expect(await createMcpReader(home).read(ids)).toHaveLength(RUN_MCP_LIMITS.runs);
  });
});
