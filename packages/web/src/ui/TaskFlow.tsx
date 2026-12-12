import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";

import { parseRef, type TaskFlowResponse } from "@pier/shared/protocol";

import { ApiError } from "../api/client.ts";
import { hashForRef, hashForTarget, withMessage } from "../routeHash.ts";
import { activeRunForTask, queuedWakeForTask, WAKE_WAIT_LABEL } from "../runs/activity.ts";
import { describeNode, describeNow, flowDuration, timeByHolder } from "../tasks/flow.ts";
import { flowTime, LANE_LABELS, type Lane, type Period } from "../tasks/flowTime.ts";
import { readTurns, TURN_HISTORY_MS } from "../tasks/flowTurns.ts";
import { formatMessageTime, formatTraceTime } from "../time.ts";
import { Icon, LINK, PAGE_NOTICE } from "./bits.tsx";
import { messageOf, useActors, useCompactViewport, useDisplayTimeZone, useNow, useRuns, useSession, useTask, useTaskFlow } from "./session.ts";
import { TaskLink } from "./TaskLink.tsx";

const MUTED = "text-ink-500 dark:text-ink-400";
const ACCENT = "text-signal-700 dark:text-signal-300";
const COLOR: Record<Lane, string> = {
  you: "bg-signal-500 dark:bg-signal-400",
  agent: "bg-[#198a8b] dark:bg-[#56c6c2]",
  running: "bg-[#834db4] dark:bg-[#be95ef]",
  gap: "bg-[repeating-linear-gradient(125deg,#dcd3dc_0_3px,#938292_3px_4px)] dark:bg-[repeating-linear-gradient(125deg,#5f515f_0_3px,#a996a8_3px_4px)]",
  outside: "bg-amber-600 dark:bg-amber-400",
  other: "bg-teal-700 dark:bg-teal-300",
  person: "bg-ink-500",
  todo: "bg-ink-400",
  nobody: "bg-ink-400",
  backlog: "bg-ink-400",
  closed: "bg-ink-400",
  unknown: "border border-dashed border-ink-400",
};

type Timeline = ReturnType<typeof flowTime>;
type Clock = (at: number, relativeTo?: number, seconds?: boolean) => string;

function timeRange(period: Period, at: Clock): string {
  const seconds = period.ms < 60_000;
  return `${at(period.start, undefined, seconds)} – ${at(period.end, period.start, seconds)}`;
}

function TimeLanes({ timeline, at }: { timeline: Timeline; at: Clock }) {
  const { start, end, total, closed, lanes, incomplete } = timeline;
  const percent = (ms: number) => `${total ? ms / total * 100 : 0}%`;
  return (
    <dl aria-label="Time spent" className="mt-3 grid grid-cols-[7rem_minmax(0,1fr)_max-content] items-center gap-x-1.5 text-xs @2xl:grid-cols-[9rem_minmax(0,1fr)_max-content] @2xl:gap-x-2 @2xl:text-sm">
      {lanes.map(({ lane, parts, ms }) => {
        const partial = incomplete && (lane === "running" || lane === "gap");
        return (
          <div className="contents" key={lane}>
            <dt className="text-ink-700 dark:text-ink-200">{LANE_LABELS[lane]}</dt>
            <dd className="col-span-2 grid min-h-8 grid-cols-subgrid items-center">
              <span aria-hidden="true" className="relative h-3 overflow-hidden rounded-[3px] bg-ink-100 @2xl:h-3.5 dark:bg-ink-800">
                {parts.map((part) => (
                  <span
                    key={part.start}
                    title={`${timeRange(part, at)} · ${flowDuration(part.ms)}`}
                    className={`absolute inset-y-0 min-w-0.5 rounded-[2px] ${COLOR[lane]}`}
                    style={{ left: `min(${percent(part.start - start)}, 100% - 2px)`, width: percent(part.ms) }}
                  />
                ))}
              </span>
              <span className="min-w-[3.85rem] text-right text-[13px] font-semibold @2xl:min-w-20 @2xl:text-sm">
                {partial && ms === 0 ? "—" : `${partial ? "≥ " : ""}${flowDuration(ms)}`}
              </span>
            </dd>
          </div>
        );
      })}
      <div aria-hidden="true" className={`col-start-2 flex justify-between gap-1 text-[11px] @2xl:text-xs ${MUTED}`}>
        <span>{at(start)}</span>
        <span className="text-right">{end === null ? "—" : closed ? at(end, start) : "Now"}</span>
      </div>
    </dl>
  );
}

function Highlight({ period, at, open }: { period: Period; at: Clock; open: boolean }) {
  const { lane, who, waitingOn } = period;
  const kind = waitingOn === "answer" ? "Answer" : waitingOn === "approval" ? "Approval" : waitingOn === "external" ? "External" : "No turn recorded";
  return (
    <>
      <span aria-hidden="true" className={`mt-1 size-2.5 shrink-0 self-start rounded-[3px] ${COLOR[lane]}`} />
      <span className="min-w-0">
        <span className="block font-semibold group-hover:underline">
          {lane === "gap" ? "Longest gap" : "Longest wait"}{who !== undefined && ` · ${who}`}
        </span>
        <span className={`mt-0.5 block text-xs ${MUTED}`}>
          {open ? `Since ${at(period.start)}` : timeRange(period, at)} · {kind}
        </span>
      </span>
      <span className="ml-auto shrink-0 font-semibold @2xl:text-base">{flowDuration(period.ms)}</span>
      <Icon name="send" className={`size-3.5 rotate-45 ${MUTED}`} />
    </>
  );
}

const HIGHLIGHT = "group flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-3 py-2.5 text-left hover:bg-ink-100 @2xl:px-4 @2xl:py-3 dark:hover:bg-ink-800";
const eventHash = (ref: string, seq: number) => withMessage(hashForTarget(ref), seq);

function FlowDetails({ data, timeline, at, viewer }: { data: TaskFlowResponse; timeline: Timeline; at: Clock; viewer: string }) {
  const { wait, gap, groups, closed, end, incomplete } = timeline;
  const gapRow = useRef<HTMLLIElement>(null);
  const totals = end === null ? [] : timeByHolder(data, end);
  const origin = data.origin === null ? undefined : parseRef(data.origin);
  const originHash = origin === undefined ? undefined : hashForRef(origin, viewer);
  const longGap = gap !== undefined && gap.ms >= 60_000;
  return (
    <>
      <div className="mt-3 flex flex-col divide-y divide-ink-200 rounded-xl border border-ink-200 bg-ink-50 @2xl:flex-row @2xl:divide-x @2xl:divide-y-0 dark:divide-ink-700 dark:border-ink-700 dark:bg-ink-800/40">
        {wait === undefined ? (
          <p className="flex flex-1 items-center px-3 py-2.5">No waits recorded.</p>
        ) : (
          <a href={eventHash(data.ref, wait.seq)} className={HIGHLIGHT} title={`Open ${data.ref}:${wait.seq}`}>
            <Highlight period={wait} at={at} open={!closed && wait.seq === groups.at(-1)?.seq} />
          </a>
        )}
        {longGap && (
          <button
            type="button"
            className={HIGHLIGHT}
            onClick={() => {
              gapRow.current?.focus({ preventScroll: true });
              gapRow.current?.scrollIntoView({ block: "center" });
            }}
          >
            <Highlight period={gap} at={at} open={!closed && gap.end === end} />
          </button>
        )}
      </div>
      <p className={`mt-2 text-xs leading-[17px] ${MUTED}`}>
        Running time counts the assignee’s recorded turns outside waits.
        {incomplete && " Turn records last seven days. Missing time is unknown."}
      </p>

      <div className="mt-5 flex flex-col gap-1 border-b border-ink-200 pb-2.5 @2xl:mt-6 @2xl:flex-row @2xl:items-center @2xl:justify-between dark:border-ink-700">
        <h3 className="text-base font-bold">Handoffs</h3>
        {totals.length > 0 && (
          <p className={`text-xs ${MUTED}`} aria-label="Time each had it">
            {totals.map((total) => `${total.who} ${flowDuration(total.ms)}`).join("  ·  ")}
          </p>
        )}
      </div>
      {data.origin !== null && (
        <p className={`mt-2 text-xs ${MUTED}`}>
          From {originHash === undefined ? data.origin : <a href={originHash} className={LINK}>{data.origin}</a>}
        </p>
      )}
      <ol aria-label="Stretches" className="divide-y divide-ink-200 dark:divide-ink-700">
        {groups.map(({ seq, label, lane, nodes, ms, open, running, missing }) => {
          const hasGap = longGap && gap.seq === seq;
          return (
            <li
              key={seq}
              tabIndex={hasGap ? -1 : undefined}
              ref={hasGap ? gapRow : undefined}
              aria-current={open && !closed ? "step" : undefined}
              className="py-3 focus:rounded-lg focus:bg-ink-50 focus:outline-2 focus:outline-ink-300 dark:focus:bg-ink-800 dark:focus:outline-ink-600"
            >
              <div className="flex items-baseline gap-2 font-semibold @2xl:text-[15px]">
                <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${label === "Done" ? "bg-emerald-600" : COLOR[lane]}`} />
                <span className={lane === "you" ? ACCENT : undefined}>{label}</span>
                {lane === "running" && !missing && ms - running >= 60_000 && (
                  <span className={`text-xs font-normal ${MUTED}`}>{flowDuration(running)} running</span>
                )}
                {!(open && closed) && <span className="ml-auto shrink-0">{flowDuration(ms)}</span>}
              </div>
              {hasGap && (
                <p className={`mt-1 ml-[18px] text-xs ${MUTED}`}>Longest gap · {timeRange(gap, at)} · {flowDuration(gap.ms)}</p>
              )}
              {nodes.map((node) => (
                <div key={node.seq} className="mt-1 ml-[18px] grid grid-cols-[4rem_minmax(0,1fr)] text-[13px] leading-[1.45] text-ink-700 @2xl:grid-cols-[4.5rem_minmax(0,1fr)] dark:text-ink-200">
                  <a href={eventHash(data.ref, node.seq)} className={`mr-1 text-xs leading-[19px] hover:underline ${MUTED}`} title={`${data.ref}:${node.seq}`}>
                    {at(Date.parse(node.at))}
                  </a>
                  <div>
                    <span className="font-medium text-ink-900 dark:text-ink-100">{node.by === null ? "Pier" : `@${node.by}`} </span>
                    {describeNode(node).map((line, index) => (
                      <span key={index}>
                        {index > 0 && " · "}{line.text}
                        {line.quote && !(open && data.status === "waiting" && node.seq === seq) && (
                          <span className={`mt-0.5 block truncate ${MUTED}`}>{line.quote}</span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </li>
          );
        })}
      </ol>
    </>
  );
}

/** Both the standalone Task and its sidebar use the same Flow, regardless of how much chat has loaded. */
export function TaskFlow({ taskRef, inSidebar = false }: { readonly taskRef: string; readonly inSidebar?: boolean }) {
  const compact = useCompactViewport();
  const { me, api } = useSession();
  const flow = useTaskFlow(taskRef);
  const task = useTask(taskRef).data?.task;
  const actors = useActors().data?.actors;
  const runs = useRuns().data;
  const { effective: timeZone } = useDisplayTimeZone();
  const data = flow.data;
  const room = task?.workroom_conversation_id;
  const closed = data?.status === "done" || data?.status === "canceled";
  const clock = useNow(!closed, 5_000);
  const active = task && runs ? activeRunForTask(task, runs.runs) : task?.active_run;
  const liveRun = active?.status === "running" && active.agent_handle === task?.assignee ? active.id : undefined;
  const recent = !closed || (data.current.since !== null && Date.parse(data.now) - Date.parse(data.current.since) < TURN_HISTORY_MS);
  const turns = useQuery({
    queryKey: ["flow-turns", room, task?.status, liveRun],
    enabled: !!room && !!data && recent && (me.role === "owner" || me.kind === "agent"),
    queryFn: ({ signal }) => readTurns(api, room!, signal),
    retry: false,
    staleTime: 0,
    refetchInterval: closed ? false : 60_000,
  });

  if (data === undefined) {
    return flow.error === null ? (
      <p className={PAGE_NOTICE}>Loading…</p>
    ) : (
      <p role="alert" className="m-auto p-4 text-center text-sm text-red-700 dark:text-red-400">
        {flow.error instanceof ApiError && flow.error.code === "TASK_NOT_FOUND"
          ? `There is no Task ${taskRef}, or you cannot see it.`
          : messageOf(flow.error)}
      </p>
    );
  }

  const now = Date.parse(data.now) + Math.max(0, clock - flow.dataUpdatedAt);
  const at: Clock = (ms, relativeTo = now, seconds = false) =>
    (seconds ? formatTraceTime : formatMessageTime)(new Date(ms).toISOString(), new Date(relativeTo), timeZone);
  const summary = describeNow(data, now, me.handle);
  const timeline = flowTime(data, { now, viewer: me.handle, actors: actors ?? [], history: turns.isError ? undefined : turns.data, liveRun });
  const queued = task && queuedWakeForTask(task, runs?.runs, runs?.queued);
  const since = data.current.since;
  const request = data.status === "waiting" && data.current.holder.kind === "actor" && data.current.holder.handle === me.handle;
  // On a phone or in the side pane the pinned request only shows questions for people and external waits.
  const note = data.status === "waiting" && (!task || ((compact || inSidebar) && task.waiting_for_kind === "agent")) ? data.current.waiting_note : null;
  function caption() {
    const when = since === null ? null : at(Date.parse(since));
    if (closed) return when && `Closed at ${when}`;
    if (data?.status === "waiting") return when && `${task?.waiting_by ? `@${task.waiting_by} asked at` : "Since"} ${when}`;
    if (liveRun) return "Running now";
    if (queued) return WAKE_WAIT_LABEL[queued.reason];
    if (timeline.lastTurn !== undefined) return `Last turn ended at ${at(timeline.lastTurn)}`;
    return when && `Since ${when}`;
  }
  const heading = "text-lg leading-tight font-bold tracking-tight @2xl:text-[22px]";
  return (
    <section aria-label={`Flow of ${data.ref}`} className="@container min-h-0 min-w-0 flex-1 overflow-y-auto px-[max(1rem,50%_-_31rem)] pt-4 pb-8 text-sm break-words text-ink-900 tabular-nums dark:text-ink-50">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className={`flex flex-wrap items-center gap-x-1.5 @2xl:gap-x-2 ${heading} ${request ? ACCENT : ""}`}>
            <span className="sr-only">Now: </span>
            {data.status === "done" && <Icon name="check" className="size-4 rounded-full border-[1.5px] border-current text-emerald-700 @2xl:size-[18px] dark:text-emerald-400" />}
            <span className="min-w-0">{summary.headline}</span>
            {summary.detail && <span className="text-base font-medium @2xl:text-[19px]">{summary.detail}</span>}
          </h2>
          <p className={`mt-0.5 text-xs @2xl:text-[13px] ${MUTED}`}>
            {caption()}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className={heading}>{timeline.total === null ? "—" : flowDuration(timeline.total)}</p>
          <p className={`mt-0.5 text-xs @2xl:text-[13px] ${MUTED}`}>Total time</p>
        </div>
      </div>
      {note && <p className={`mt-1 line-clamp-2 text-[13px] ${MUTED}`}>{note}</p>}
      {data.current.needs.length > 0 && (
        <p className={`mt-1 text-xs ${MUTED}`}>
          Needs first:{" "}
          {data.current.needs.map((needed, index) => (
            <span key={needed.ref}>
              {index > 0 && ", "}
              <TaskLink taskRef={needed.ref} className={LINK}>{needed.ref}</TaskLink>
              {needed.title === null ? "" : ` ${needed.title}`}
            </span>
          ))}
        </p>
      )}
      {timeline.total === null
        ? <p className={`mt-3 ${MUTED}`}>The record does not show when this task closed.</p>
        : <TimeLanes timeline={timeline} at={at} />}
      <FlowDetails data={data} timeline={timeline} at={at} viewer={me.handle} />
    </section>
  );
}
