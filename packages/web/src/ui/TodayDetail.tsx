import type { TaskDayEntryDto, TaskTrendsResponse, WorkspaceUsageDayDto } from "@pier/shared/protocol";

import type { TodayPanel } from "../paneRoute.ts";
import { hashForAgentReview, hashForCollab, hashForManageSection, hashForManageUsage, hashForTarget, hashForToday } from "../routes.ts";
import { type DayView } from "../tasks/today.ts";
import { averageWait, type Hour, type ReportDay, usageFigures, waitText } from "../tasks/todayReport.ts";
import { formatDateKeyDay, formatDateKeyShort, formatHourMinute } from "../time.ts";
import { LINK, REF } from "./bits.tsx";
import { createLazyComponent, LazySlot } from "./LazySlot.tsx";
import { usePane } from "./PaneContext.ts";
import { SidePane } from "./SidePane.tsx";
import { ReportLink } from "./TodayCharts.tsx";
import { CostText, UsageSummary } from "./UsageSummary.tsx";
import { useAgentReview, messageOf } from "./session.ts";

const Agent = createLazyComponent(async () => (await import("./AgentReview.tsx")).AgentLine);

function Review({ zone }: { zone: string }) {
  const read = useAgentReview("7d");
  return (
    <div className="@container">
      <a href={hashForAgentReview("7d")} className={LINK}>Open the full seven-day review</a>
      <p className="my-2 text-xs">The review covers the last seven days through now, including merges reported by PR tracking.</p>
      {read.error && <p role="alert">{messageOf(read.error)} <button onClick={() => void read.refetch()}>Retry</button></p>}
      {read.isPending && "Loading…"}
      {read.data?.agents.length === 0 && <p>No agents to review.</p>}
      <LazySlot label="agent reviews" resetKey="review">
        {read.data?.agents.map((row) => <Agent key={row.handle} row={row} zone={zone} />)}
      </LazySlot>
    </div>
  );
}

function Week({ days, todayKey }: { days: readonly ReportDay[]; todayKey: string }) {
  return (
    <>
      {days.map((row) => {
        const { tokenText, amount, partial } = usageFigures(row.usage);
        return (
          <a key={row.date} href={hashForToday(row.date === todayKey ? undefined : row.date)}
            className="block border-b border-ink-200 py-3 hover:underline dark:border-ink-800">
            <b>{formatDateKeyDay(row.date)}</b> · {row.done ?? "—"} done · {row.merged ?? "—"} merged PRs{row.truncated && " (limited)"}
            <p>{tokenText} tokens · {amount}{partial && " partial"}</p>
            <p>{row.asks ?? "—"} requests · {waitText(row.wait)} average wait</p>
          </a>
        );
      })}
      <p className="mt-3 text-xs">Choose a date for the full day. Prices are API estimates. A partial price is a lower bound.</p>
    </>
  );
}

function DayUsage({ usage }: { usage: WorkspaceUsageDayDto }) {
  return (
    <>
      <UsageSummary summary={usage.total} />
      <h3 className="mt-4 font-semibold">By runtime</h3>
      {usage.by_runtime.map(({ key, summary }) => (
        <div className="flex flex-wrap justify-between gap-2 py-2" key={key}>
          <b>{key === "no_runtime" ? "Unknown" : key.slice(8)}</b>
          <span>{usageFigures(summary).tokenText} tokens · <CostText cost={summary.cost} /></span>
        </div>
      ))}
      <p className="my-3 text-xs">Usage includes every Run started on the selected day. Prices are API estimates, with partial costs shown as lower bounds.</p>
      <a className={LINK} href={hashForManageUsage({ by: "agent", period: "7d" })}>Open Token usage for the last seven days</a>
    </>
  );
}

function TaskLinks({ entries, zone }: { entries: readonly TaskDayEntryDto[]; zone: string }) {
  if (!entries.length) return <p>No matching Tasks.</p>;
  return (
    <ul className="divide-y divide-ink-100 dark:divide-ink-800">
      {entries.map((item) => (
        <li key={item.task.id}>
          <a data-pane-link="today" href={hashForTarget(item.task.ref)} className="block py-3 hover:underline">
            <span className={REF}>{item.task.ref}</span> {item.task.title}
            <p className="mt-1 text-xs text-ink-500 dark:text-ink-400">
              {formatHourMinute(item.at, zone)} · {item.task.assignee ?? "Unassigned"}
              {item.merged_prs.map((pr) => ` · ${pr.repo}#${pr.number}`)}
            </p>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function TodayDetail({ panel, hours, view, week, todayKey, zone, usage, trends, full, machines }: {
  panel: TodayPanel; hours: readonly Hour[]; view: DayView | undefined; week: readonly ReportDay[];
  todayKey: string; zone: string; usage: WorkspaceUsageDayDto | undefined; trends: TaskTrendsResponse | undefined;
  full: boolean; machines: React.ReactNode;
}) {
  const { base, maximized, setMaximized, close } = usePane();
  const hour = panel.startsWith("hour-") ? hours[Number(panel.slice(5))] : undefined;
  const date = week.at(-1)!.date;
  const titles: Record<string, string> = {
    done: "Completed Tasks", merged: "Tasks with merged PRs", moving: "Moving Tasks", week: "Seven-day trends",
    review: "Agent review", usage: "Token usage", requests: "Requests for you", computers: "Computers",
  };
  const title = titles[panel] ?? `Completed at ${hour?.label ?? "—"}`;
  const list = panel === "done" || panel === "merged" || panel === "moving" || panel.startsWith("hour-");
  const body = () => {
    if (list && view) {
      const entries = panel.startsWith("hour-") ? hour?.entries ?? [] :
        (panel === "moving" ? view.moving : view.done).flatMap((group) => group.entries)
          .filter((entry) => panel !== "merged" || entry.merged_prs.length);
      return <TaskLinks entries={entries} zone={zone} />;
    }
    if (full) {
      if (panel === "week") return <Week days={week} todayKey={todayKey} />;
      if (panel === "usage" && usage) return <DayUsage usage={usage} />;
      if (panel === "review") return <Review zone={zone} />;
      if (panel === "requests" && trends) return (
        <>
          <p>Formal requests made on {formatDateKeyDay(date)} count until the request ends, the day ends or now, whichever comes first.</p>
          {trends.by_agent.length === 0 && <p className="mt-3">No requests.</p>}
          {trends.by_agent.toSorted((a, b) => b.asks - a.asks).map((row) => (
            <div key={row.handle} className="flex flex-wrap justify-between gap-2 py-3">
              <b>@{row.handle}</b><span>{row.asks} requests · {waitText(averageWait(row))} avg. wait</span>
            </div>
          ))}
          <a className={LINK} href={hashForCollab("today")}>Open today’s collaboration map</a>
        </>
      );
      if (panel === "computers" && machines) return (
        <>
          <a className={LINK} href={hashForManageSection("computers")}>Open Computers in Manage</a>
          <div className="td-page mt-3" style={{ padding: 0 }}>{machines}</div>
        </>
      );
    }
    return <p>This report is unavailable.</p>;
  };
  return (
    <SidePane title={title} ariaLabel={title} backHref={base} backLabel="Back to Today"
      subtitle={panel !== "review" && panel !== "week" ? formatDateKeyShort(date) : undefined}
      closeLabel="Close report" restoreLabel="Restore report width" maximizeLabel="Maximize report"
      maximized={maximized} onToggleMaximize={() => setMaximized(!maximized)} onClose={close}>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm wrap-anywhere">
        {body()}
        {list && full && <ReportLink panel="week" className={LINK}>View seven-day trends</ReportLink>}
      </div>
    </SidePane>
  );
}
