import {
  percentUsed, readAgo, span, usageLevel, usageRuntimes,
  type CachedRuntimeUsageDto, type ChangelogResponse, type RunnerDto, type RuntimeUsageWindowDto,
} from "@pier/shared/protocol";
import { runtimeName } from "../agents/agentDetails.ts";
import type { ComputerRuntimeSlotGroup } from "../runs/slots.ts";

/** The same evidence as the CLI needs. Two different hashes alone say nothing about order. */
export function agentChanges(build: string | null, server: string | undefined, log: ChangelogResponse | undefined) {
  return build && server && build !== server && log?.commit === server && log.continuous ? log.entries : [];
}

const WEEK = 7 * 86_400_000;
const weekLabel = /^(?:weekly|(?:codex · )?1 week|current week(?: \(all models\))?|7 days)$/i;

/** Older daemons did not always send scope or duration. Never use a model's window as the account's. */
function accountWeek(windows: readonly RuntimeUsageWindowDto[]) {
  const weeks = windows.filter((window) =>
    (window.scope === undefined || window.scope.kind === "account") &&
    (window.duration_ms === undefined ? weekLabel.test(window.label) : window.duration_ms === WEEK),
  );
  return weeks.find((window) => window.scope?.kind === "account") ??
    weeks.find((window) => window.id === "seven_day" || weekLabel.test(window.label));
}

export function weeklyQuota(record: CachedRuntimeUsageDto | undefined, nowMs: number) {
  if (!record) return undefined;
  const week = accountWeek(record.windows);
  if (!week) return undefined;
  const reset = week.resets_at ? Date.parse(week.resets_at) : undefined;
  // A passed reset is no evidence of what the next period has used.
  if ((reset !== undefined && !(reset > nowMs)) || nowMs - Date.parse(record.read_at) >= WEEK) return undefined;
  return {
    remaining: percentUsed(1 - week.used_ratio),
    level: usageLevel(week.used_ratio),
    reset: reset === undefined ? "—" : reset - nowMs < 60_000 ? "<1m" : compact(span(reset - nowMs)),
    resetAt: week.resets_at,
  };
}

const compact = (text: string) => text.replace(/ min\b/g, "m").replace(/ ([dh])\b/g, "$1");

/** Count active turns per agent, including conversations. Only Task turns enter the Task fraction. */
export function activeAgents(groups: readonly ComputerRuntimeSlotGroup[]) {
  const active = new Map<string, number>();
  for (const group of groups) {
    for (const { run } of group.atWork) active.set(run.agent_handle, (active.get(run.agent_handle) ?? 0) + 1);
  }
  return [...active].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** All busy, queued or limited runtimes stay in view, even without an account-wide weekly window. */
export function comparisonRows(
  runner: RunnerDto,
  groups: readonly ComputerRuntimeSlotGroup[] | undefined,
  usage: readonly CachedRuntimeUsageDto[],
  nowMs: number,
) {
  const installed = usageRuntimes(runner);
  const keys = new Set([...installed, ...(groups ?? []).flatMap(({ runtime }) => runtime ? [runtime] : [])]);
  const rows = Array.from(keys, (runtime) => {
    const group = groups?.find((entry) => entry.runtime === runtime);
    const available = installed.includes(runtime);
    const record = available ? usage.find((item) => item.runner_id === runner.id && item.runtime === runtime) : undefined;
    const quota = weeklyQuota(record, nowMs);
    const counts = group?.counts;
    const showSlots = groups !== undefined && ((runner.accepts_work && available) || Boolean(counts?.atWorkTotal));
    const used = counts?.atWorkTasks ?? 0;
    const cap = runner.task_slots;
    const primary = runtime === "claude" || runtime === "codex";
    return {
      runtime,
      label: runtime === "claude" ? "Claude" : runtimeName(runtime),
      primary,
      important: primary || Boolean(quota || group?.atWork.length || group?.queued.length || group?.limit),
      quota,
      failed: record?.refresh_failed,
      age: record && compact(readAgo(record.read_at, new Date(nowMs))),
      slots: showSlots ? {
        used, cap,
        ratio: cap ? Math.min(used / cap, 1) : 0,
        full: Boolean(counts?.totalFull || (cap > 0 && counts?.taskFull) || counts?.overTaskLimit),
      } : undefined,
    };
  });
  const visible = rows.some((row) => row.important) ? rows.filter((row) => row.important) : rows;
  return visible.toSorted((a, b) => Number(b.primary) - Number(a.primary) || a.label.localeCompare(b.label));
}
