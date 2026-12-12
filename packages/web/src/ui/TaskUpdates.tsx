import { useId, useLayoutEffect, useRef, useState } from "react";

import { groupedTaskUpdates, releaseLabel, type ActivityEntry, type ProjectionEntry } from "../messages/activity.ts";
import { Markdown } from "../messages/Markdown.tsx";
import { projectionLabel, showsLiveStatus } from "../messages/taskCard.ts";
import { statusLabel } from "../tasks/board.ts";
import { Icon } from "./bits.tsx";
import { keepReadingPlace, type PendingFold } from "./FoldToggle.tsx";
import { MessageTime } from "./MessageBody.tsx";
import { TaskLink } from "./TaskLink.tsx";

/** A reader opening a report at the bottom wants to read from its start, even if it is taller than the screen. */
export function useActivityFold(onResize: () => void) {
  const [expanded, setExpanded] = useState(false);
  const anchor = useRef<HTMLLIElement>(null);
  const pending = useRef<PendingFold | undefined>(undefined);
  useLayoutEffect(() => {
    if (pending.current === undefined) return;
    keepReadingPlace(anchor.current, pending.current);
    pending.current = undefined;
    onResize();
  }, [expanded, onResize]);
  const toggle = () => {
    pending.current = expanded ? { kind: "collapse" } : { kind: "expand", topBefore: anchor.current?.getBoundingClientRect().top };
    setExpanded(!expanded);
  };
  return { expanded, toggle, anchor };
}

const REF_TEXT = "font-mono text-xs font-medium text-ink-700 tabular-nums dark:text-ink-200";
const DONE_TEXT = "text-emerald-800 dark:text-emerald-300";
const QUIET_TEXT = "text-ink-600 dark:text-ink-300";

function Outcome({ label, done, release }: {
  readonly label: string;
  readonly done: boolean;
  readonly release?: string | undefined;
}) {
  return (
    <span className={`min-w-0 text-xs font-semibold break-words ${done ? DONE_TEXT : QUIET_TEXT}`}>
      {label}
      {release !== undefined && <span className={release === "Live" ? "" : QUIET_TEXT}> · {release}</span>}
    </span>
  );
}

/** The event is historical. A different current status belongs beside it, never in place of it. */
export function TaskUpdate({
  entry,
  expanded,
  toggle,
}: {
  readonly entry: ProjectionEntry;
  readonly expanded: boolean;
  readonly toggle: () => void;
}) {
  const { message, parsed, liveTask, superseded } = entry;
  const previewId = useId();
  const { ref, projectedStatus, detail } = parsed;
  const now = showsLiveStatus(projectedStatus, liveTask?.status, superseded);
  const done = projectedStatus === "done" && !superseded && !now;
  const closed = projectedStatus === "done" || projectedStatus === "canceled";
  const preview = !superseded && projectedStatus !== "waiting" ? parsed.preview : undefined;
  const label = projectionLabel(parsed);
  return (
    <>
      <span aria-hidden="true" className="flex w-9 shrink-0 justify-center">
        {done ? (
          <span className={`grid size-5 place-items-center rounded-full bg-emerald-100 dark:bg-emerald-900/60 ${DONE_TEXT}`}>
            <Icon name="check" className="size-3.5 stroke-[2.5]" />
          </span>
        ) : (
          <Icon name={projectedStatus === "canceled" ? "close" : "task"} className="mt-0.5 size-4 text-ink-400" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs leading-5 break-words">
          {ref !== undefined && (
            <TaskLink taskRef={ref} data-pier-ref={ref} className={`${REF_TEXT} hover:underline`}>{ref}</TaskLink>
          )}
          {label !== undefined && <Outcome label={label} done={done} release={done ? releaseLabel(liveTask) : undefined} />}
          {now && liveTask !== undefined && <span className={QUIET_TEXT}>Now: {statusLabel(liveTask)}</span>}
          {(detail === undefined || expanded) && <span className={QUIET_TEXT}>@{message.sender_handle}</span>}
          <span className="ml-auto whitespace-nowrap"><MessageTime at={message.created_at} /></span>
        </div>
        <p className={`text-balance break-words ${closed && !superseded ? "text-sm font-semibold text-ink-900 dark:text-ink-100" : `text-[13px] ${QUIET_TEXT}`}`}>
          {parsed.title ?? parsed.headline}
        </p>
        {detail !== undefined && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={`${expanded ? "Hide" : "Show"} details for ${ref ?? "this update"}`}
            aria-describedby={!expanded && preview ? previewId : undefined}
            onClick={toggle}
            className={`flex w-full cursor-pointer items-center gap-2 rounded py-0.5 text-left text-[13px] hover:text-ink-900 dark:hover:text-white ${QUIET_TEXT}`}
          >
            {/* WebKit does not reliably truncate text directly on a button. */}
            <span id={previewId} className="min-w-0 truncate">{expanded ? "Show less" : (preview ?? "Details")}</span>
            <Icon name="chevronDown" className={`size-3.5 ${expanded ? "rotate-180" : ""}`} />
          </button>
        )}
        {expanded && detail !== undefined && (
          <div className="mt-1 min-w-0 break-words text-sm text-ink-900 dark:text-ink-100">
            <Markdown text={detail} />
            {parsed.where !== undefined && <p className={`mt-1 text-xs ${QUIET_TEXT}`}>{parsed.where}</p>}
          </div>
        )}
      </div>
    </>
  );
}

export function ActivitySummary({
  entries,
  summary,
  latestAt,
  expanded,
  hasDebug,
  toggle,
}: {
  readonly entries: readonly ActivityEntry[];
  readonly summary: string;
  readonly latestAt: string;
  readonly expanded: boolean;
  readonly hasDebug: boolean;
  readonly toggle: () => void;
}) {
  const updates = expanded ? [] : groupedTaskUpdates(entries);
  const shown = updates.slice(0, 3);
  const remaining = updates.length - shown.length;
  return (
    <button
      type="button"
      aria-expanded={expanded}
      disabled={hasDebug}
      onClick={toggle}
      className={`flex w-full cursor-pointer items-start gap-2.5 rounded-md py-1 text-left text-xs hover:bg-ink-100 disabled:cursor-default sm:gap-3 dark:hover:bg-ink-800 ${QUIET_TEXT}`}
    >
      <span className="flex w-9 shrink-0 justify-center">
        <Icon name={expanded ? "chevronDown" : "next"} className="size-5 rounded-full bg-ink-100 p-0.5 dark:bg-ink-800" />
      </span>
      <span className="min-w-0 flex-1">
        {shown.length === 0 ? (
          <span className="leading-5 font-medium break-words">{summary}{expanded && !hasDebug && " · Hide"}</span>
        ) : (
          <>
            {shown.map(({ ref, label, status, release }) => (
              <span key={ref} className="flex flex-wrap items-baseline gap-x-2 py-0.5">
                <span className={REF_TEXT}>{ref}</span>
                <Outcome label={label} done={status === "done"} release={release} />
              </span>
            ))}
            <span className={shown.length === entries.length ? "sr-only" : "text-[11px]"}>
              {remaining > 0 && `+${remaining} more · `}{entries.length} updates
            </span>
          </>
        )}
      </span>
      {!expanded && <span className="shrink-0 leading-5"><MessageTime at={latestAt} /></span>}
    </button>
  );
}
