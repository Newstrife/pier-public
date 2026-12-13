import type {
  TaskDayEntryDto, TaskTrendDay, TaskTrendsResponse, UsageSummaryDto, WorkspaceUsageDayDto, WorkspaceUsageResponse,
} from "@pier/shared/protocol";
import { costParts } from "../agents/agentUsage.ts";
import { formatHourMinute, shiftDateKey } from "../time.ts";
import { EMPTY_SUMMARY, formatCompactTokens, metricValue } from "../usage/workspaceUsage.ts";
import { uniquePrs, type DayView } from "./today.ts";

export interface Hour {
  readonly label: string;
  readonly start: number;
  readonly entries: TaskDayEntryDto[];
}

/** Count real hours from local midnight so the clock change neither loses nor doubles any closing. */
export function completionHours(
  entries: readonly TaskDayEntryDto[], span: { since: string; until: string }, zone: string,
): Hour[] {
  const hours: Hour[] = [];
  const start = Date.parse(span.since);
  const end = Date.parse(span.until);
  const hourMs = 3_600_000;
  const seen = new Set<string>();
  for (let at = start; at < end; at += hourMs) {
    const time = formatHourMinute(new Date(at).toISOString(), zone);
    const label = seen.has(time) ? time + " (second)" : time;
    seen.add(time);
    hours.push({ label, start: at, entries: [] });
  }
  for (const entry of entries) {
    const at = Date.parse(entry.at);
    if (entry.kind === "done" && at >= start && at < end) hours[Math.floor((at - start) / hourMs)]!.entries.push(entry);
  }
  return hours;
}

export interface ReportDay {
  readonly date: string;
  readonly done: number | null;
  readonly merged: number | null;
  readonly truncated: boolean;
  readonly asks: number | null;
  readonly wait: number | null;
  readonly usage: UsageSummaryDto | undefined;
}

/** The selected day's plots always agree with the list even if a Task closed between the two reads. */
export function reportWeek(
  date: string, view: DayView | undefined, truncated: boolean, trends?: TaskTrendsResponse, usage?: WorkspaceUsageResponse,
): ReportDay[] {
  return Array.from({ length: 7 }, (_, index) => {
    const key = shiftDateKey(date, index - 6);
    const trend = trends?.days.find((row) => row.date === key);
    return {
      date: key,
      done: key === date ? view?.doneCount ?? null : trend?.done ?? null,
      merged: key === date ? view?.mergedPrs.length ?? null : trend?.merged ?? null,
      truncated: key === date ? truncated : trend?.truncated ?? false,
      asks: trend?.asks ?? null,
      wait: averageWait(trend),
      usage: usage?.days.find((row) => row.date === key)?.total,
    };
  });
}

export function averageWait(row?: Pick<TaskTrendDay, "asks" | "waited_ms">): number | null {
  return row?.asks ? Math.round(row.waited_ms / row.asks) : null;
}

export function usageFigures(usage: UsageSummaryDto | undefined) {
  const tokens = usage && metricValue(usage.tokens, "all");
  const cost = usage && costParts(usage.cost);
  return {
    tokens: tokens?.value ?? null,
    usd: usage?.cost.usd ?? null,
    tokenText: tokens?.value == null ? "—" : formatCompactTokens(tokens.value) + (tokens.status === "partial" ? "+" : ""),
    amount: cost?.main ?? "—",
    partial: usage?.cost.status === "partial",
  };
}

export interface TodayAgent {
  readonly handle: string;
  readonly done: number | null;
  readonly merged: number | null;
  readonly requests: number | null;
  readonly usage: UsageSummaryDto | undefined;
  readonly elapsed: number | undefined;
}

/** An agent can finish work without starting a Run today, or have consumption without visible work. */
export function agentRows(
  view: DayView | undefined, agents: ReadonlySet<string> | undefined, usage?: WorkspaceUsageDayDto, trends?: TaskTrendsResponse,
): TodayAgent[] {
  const done = new Map<string, TaskDayEntryDto[]>();
  for (const group of view?.done ?? []) {
    for (const entry of group.entries) {
      const handle = entry.task.assignee;
      if (!handle || !agents?.has(handle)) continue;
      const rows = done.get(handle) ?? [];
      rows.push(entry);
      done.set(handle, rows);
    }
  }
  const consumption = new Map(usage?.by_agent.map((row) => [row.key.slice("agent:".length), row]));
  const requests = new Map(trends?.by_agent.map((row) => [row.handle, row.asks]));
  const handles = new Set([...consumption.keys(), ...done.keys(), ...requests.keys()]);
  return [...handles].map((handle) => {
    const work = done.get(handle) ?? [];
    const slice = consumption.get(handle);
    return {
      handle,
      done: view && agents ? work.length : null,
      merged: view && agents ? uniquePrs(work).length : null,
      requests: trends ? requests.get(handle) ?? 0 : null,
      usage: slice?.summary ?? (usage && EMPTY_SUMMARY),
      elapsed: slice ? slice.elapsed_ms : usage && 0,
    };
  }).toSorted((a, b) => (b.usage?.cost.usd ?? -1) - (a.usage?.cost.usd ?? -1) ||
    (b.done ?? 0) - (a.done ?? 0) || a.handle.localeCompare(b.handle));
}

export function waitText(ms: number | null): string {
  if (ms === null) return "—";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return seconds === 0 && ms > 0 ? "<1s" : `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${seconds % 60}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
