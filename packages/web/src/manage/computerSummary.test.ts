import { describe, expect, it } from "vitest";
import type { CachedRuntimeUsageDto, RunnerDto, RunDto, RuntimeUsageWindowDto } from "@pier/shared/protocol";
import { buildComputerRuntimeSlots } from "../runs/slots.ts";
import { activeAgents, agentChanges, comparisonRows, weeklyQuota } from "./computerSummary.ts";

const now = Date.parse("2026-12-12T18:00:00Z");
const weekly = { label: "Weekly", used_ratio: 0.96, resets_at: "2026-12-12T20:00:00Z" };
const snapshot = (...windows: RuntimeUsageWindowDto[]): CachedRuntimeUsageDto => ({
  runner_id: "mini", runtime: "claude", read_at: "2026-12-12T17:56:00Z", windows,
});
const ready = { status: "ok" as const, models: [] };
const runner: RunnerDto = {
  id: "mini", name: "mini", online: true, created_at: "", connected_at: "", agents: ["ada"],
  version: null, build_sha: null, speaks: true, pause: null, accepts_work: true, task_slots: 2,
  runtimes: { codex: ready, claude: ready, pi: ready }, machine: { memory: null, disk: null },
};
const run = (runtime: string, forTask: boolean, status: RunDto["status"] = "running"): RunDto => ({
  id: runtime, runner_id: runner.id, runner_name: runner.name, runtime, for_task: forTask, status,
  agent_handle: "ada", conversation: null, started_at: new Date(now).toISOString(),
  side_question: { available: false, allowed: false, reason: "Unavailable" },
});

describe("the computer comparison", () => {
  it("distinguishes missing readings, weekly windows, model limits and passed resets", () => {
    const opus = { ...weekly, scope: { kind: "model" as const, name: "opus" }, used_ratio: 1, duration_ms: 604800000 };
    expect(weeklyQuota(snapshot(opus, weekly), now)).toMatchObject({ remaining: "4%", level: "high", reset: "2h" });
    expect(weeklyQuota(snapshot(opus, { ...weekly, label: "Current week (Opus)" }), now)).toBeUndefined();
    expect(weeklyQuota(snapshot({ ...weekly, duration_ms: 18_000_000 }), now)).toBeUndefined();
    expect(weeklyQuota(snapshot(weekly), Date.parse(weekly.resets_at))).toBeUndefined();
    expect(weeklyQuota(snapshot({ label: "Codex · 1 week", used_ratio: 0 }), now)).toMatchObject({ remaining: "100%", reset: "—" });
    expect(weeklyQuota(snapshot({ label: "Weekly", used_ratio: 1 }), now + 604800000)).toBeUndefined();
    expect(weeklyQuota(snapshot({ ...opus, scope: { kind: "account" } }), now)).toMatchObject({ remaining: "0%", level: "full" });
    expect(weeklyQuota(snapshot({ ...weekly, used_ratio: 0.999 }), now)?.remaining).toBe("<1%");
    expect(weeklyQuota(snapshot({ ...weekly, used_ratio: 0.99 }), now)?.remaining).toBe("1%");
    expect(weeklyQuota(snapshot({ ...weekly, used_ratio: 0.001 }), now)?.remaining).toBe(">99%");
    expect(weeklyQuota(undefined, now)).toBeUndefined();
  });

  it("counts turns and Task slots separately and never treats an unloaded list as idle", () => {
    const groups = buildComputerRuntimeSlots({
      runner, runs: [run("claude", true), run("claude", true, "starting"), run("claude", false), run("codex", true, "idle")],
    });
    expect(activeAgents(groups)).toEqual([["ada", 3]]);
    const rows = comparisonRows(runner, groups, [snapshot(weekly)], now);
    expect(rows.map((row) => row.runtime)).toEqual(["claude", "codex"]);
    expect(rows[0]).toMatchObject({ slots: { used: 2, cap: 2, full: true }, quota: { remaining: "4%" }, age: "4m ago" });
    expect(rows[1]?.slots).toMatchObject({ used: 0, full: false });
    expect(comparisonRows(runner, undefined, [], now)[0]?.slots).toBeUndefined();
    expect(comparisonRows({ ...runner, accepts_work: false }, [], [], now)[0]?.slots).toBeUndefined();
    expect(comparisonRows({ ...runner, task_slots: 0 }, [], [], now)[0]?.slots).toMatchObject({ cap: 0, ratio: 0, full: false });
    const missing = { ...runner, runtimes: null };
    expect(comparisonRows(missing, groups, [], now)[1]?.slots).toBeUndefined();
    const pi = buildComputerRuntimeSlots({ runner, runs: [run("pi", true)] });
    expect(comparisonRows(runner, pi, [], now).map((row) => row.runtime)).toContain("pi");
  });

  it("needs a continuous changelog from this deployment to call the daemon older", () => {
    const log = { commit: "new", continuous: true, entries: [{ pr: 1, text: "Agents can ask questions." }] };
    expect(agentChanges("old", "new", log)).toEqual(log.entries);
    expect(agentChanges("new", "new", log)).toEqual([]);
    expect(agentChanges("old", "other", log)).toEqual([]);
    expect(agentChanges(null, "new", log)).toEqual([]);
    expect(agentChanges("old", "new", { ...log, continuous: false })).toEqual([]);
  });
});
