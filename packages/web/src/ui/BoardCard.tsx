import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { formatWakeWait, outcomeOf, type MeResponse, type RunDto } from "@pier/shared/protocol";

import { Markdown } from "../messages/Markdown.tsx";
import { hashForTarget, isPlainLeftClick } from "../routes.ts";
import { describeTaskActivity, WAKE_WAIT_LABEL } from "../runs/activity.ts";
import { channelBareName } from "../sidebar.ts";
import {
  asksAnAgent,
  describeScheduledTaskWake,
  mayAnswer,
  mayDecideApproval,
  statusLabel,
  type TaskCard,
} from "../tasks/board.ts";
import { prLabel, returnLabel, waitAge, waitLabel, wakePreview } from "../tasks/liveLabels.ts";
import { mergedPrsChip } from "../tasks/mergedPrs.ts";
import type { TaskReplyChoice } from "../tasks/taskFormDrafts.ts";
import { answerButtonLabel, questionsAsked } from "../tasks/questionCard.ts";
import { offeredOptions } from "../tasks/waitingOptions.ts";
import { requestKeyForTask, shortenPullRequestLinks, splitWaitingPrompt, waitingHeading } from "../tasks/waitingPrompt.ts";
import {
  ChannelIcon,
  formatTime,
  Icon,
  LINK,
  OUTLINE_BUTTON,
  PRIMARY_BUTTON,
  QUIET_BUTTON,
  UnreadBadge,
  Working,
} from "./bits.tsx";
import { BoardIcon } from "./BoardIcon.tsx";
import { BusyWaitNote } from "./BusyWaitNote.tsx";
import { WaitingOptionButtons } from "./WaitingOptions.tsx";
import { reviewedOnTaskPage } from "../tasks/publishReview.ts";

const SECONDARY = "mt-[5px] text-xs leading-[17px] text-ink-500 dark:text-ink-300";
const FOLLOW_UP = "mt-[5px] flex min-w-0 gap-[5px] text-xs leading-[17px] font-semibold text-sky-800 dark:text-sky-300";

/** A Board row keeps actions and links above its stretched Task link. */
export function Card({
  card,
  compact = false,
  me,
  agents,
  runs,
  now,
  displayTimeZone,
  selected,
  onRegisterCard,
  onSelectCard,
  onOpenReply,
}: {
  readonly card: TaskCard;
  /** Backlog and Closed use shorter rows on wide screens. */
  readonly compact?: boolean;
  readonly me: MeResponse["actor"];
  readonly agents: ReadonlySet<string>;
  readonly runs: readonly RunDto[] | undefined;
  readonly now: number;
  readonly displayTimeZone: string;
  readonly selected: boolean;
  onRegisterCard(ref: string, element: HTMLAnchorElement | null): void;
  onSelectCard(ref: string): void;
  /** Opens the Task, with the reply box for `choice` open; none opens it as it is. */
  onOpenReply(ref: string, choice: TaskReplyChoice | undefined, request: string | null): void;
}) {
  const { task, inbox, queued, scheduledWakes, unattended, heldUpBy, waitsOnMe } = card;
  const merged = mergedPrsChip(task.merged_prs, task.status);
  const closed = task.status === "done" || task.status === "canceled";
  const liveActivity = card.working ? describeTaskActivity(task, runs, now) : null;
  const scheduledWake = useMemo(
    () =>
      scheduledWakes.length === 0
        ? null
        : describeScheduledTaskWake(
            scheduledWakes,
            task.assignee,
            now,
            (iso) => formatTime(iso, new Date(now), displayTimeZone),
          ),
    [scheduledWakes, task.assignee, now, displayTimeZone],
  );
  const isWaiting = task.status === "waiting";
  const asking = asksAnAgent(task);
  const answerable = mayAnswer(task, me.handle);
  const mayDecide = mayDecideApproval(task);
  const options = isWaiting ? offeredOptions(task, { answerable, mayDecide }) : [];
  // Several questions asked at once are answered on the Task's own card (T-473).
  const asked = isWaiting ? questionsAsked(task) : 0;
  const request = requestKeyForTask(task);
  const [expandedFor, setExpandedFor] = useState<string | null>(null);
  const expanded = expandedFor !== null && expandedFor === request;
  // Ready answers and decisions take effect on the first tap, so keep their context visible.
  const whole = task.waiting_action != null || options.length > 0;
  const prompt = useMemo(
    () => (isWaiting ? splitWaitingPrompt(task.waiting_note, { whole }) : { headline: null, full: null, hasMore: false }),
    [isWaiting, task.waiting_note, whole],
  );
  const heading = isWaiting ? (asking ? waitLabel(task, false) : waitingHeading(task)) : "";
  const age = waitAge(task, now);
  const prs = prLabel(task.watched_prs, now);
  const shownPrompt = expanded ? prompt.full : prompt.headline;
  // A request the server carries out on approval is always shown whole where it can be approved (DESIGN.md §4.5).
  const clamp = !expanded && !whole;
  const promptRef = useRef<HTMLDivElement>(null);
  const [clipped, setClipped] = useState(false);
  // The request shows two lines until expanded; offer "Full request" whenever that cut anything off.
  useLayoutEffect(() => {
    const element = promptRef.current;
    if (element === null || !clamp) return;
    const check = (): void => setClipped(element.scrollHeight > element.clientHeight + 1);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(element);
    return () => observer.disconnect();
  }, [shownPrompt, clamp]);
  const canExpand = prompt.hasMore || (task.waiting_action == null && clipped);
  const showWaitingBox = isWaiting && (shownPrompt !== null || answerable || mayDecide);

  const reason = wakePreview(task.ref, scheduledWake?.reason ?? null);
  const rowTone = selected
    ? "bg-signal-50 ring-1 ring-signal-500 ring-inset dark:bg-signal-950/70 dark:ring-signal-300"
    : waitsOnMe
      ? "hover:bg-signal-50 dark:hover:bg-signal-950/60"
      : "hover:bg-ink-50 dark:hover:bg-ink-800/60";

  const nonBusyTitle =
    queued !== undefined && queued.reason !== "busy"
      ? `@${queued.agent_handle}: ${formatWakeWait(queued, queued.heldBy, (iso) => formatTime(iso, new Date(now), displayTimeZone))}`
      : undefined;
  const unattendedTitle = unattended
    ? "No Run, queue, scheduled return or open PR is recorded."
    : undefined;
  const cardTitle = nonBusyTitle ?? scheduledWake?.title ?? unattendedTitle;
  const activityText =
    liveActivity === null
      ? null
      : liveActivity.byOtherAgent
        ? `@${liveActivity.agentHandle}: ${liveActivity.summary ?? (liveActivity.status === "starting" ? "Starting…" : "Working")}`
        : (liveActivity.summary ?? (liveActivity.status === "starting" ? "Starting…" : "Working"));

  return (
    <li>
      <div
        title={cardTitle}
        data-task-unattended={unattended ? "true" : undefined}
        className={`relative px-3.5 py-3 transition-colors ${compact ? "lg:py-2.5" : ""} has-[[data-task-card]:focus-visible]:ring-2 has-[[data-task-card]:focus-visible]:ring-signal-500 has-[[data-task-card]:focus-visible]:ring-inset ${rowTone}`}
      >
        {isWaiting && (
          <p className={`mb-1.5 flex items-baseline justify-between gap-2 text-xs leading-[17px] font-semibold ${waitsOnMe ? "text-signal-700 dark:text-signal-300" : "text-ink-600 dark:text-ink-300"}`}>
            <span className="min-w-0 break-words">{showWaitingBox ? heading : waitLabel(task, waitsOnMe)}</span>
            {age && <span className="shrink-0 tabular-nums"><span className="sr-only">Waiting for </span>{age}</span>}
          </p>
        )}
        <p
          className={`flex items-start gap-2 font-semibold leading-[1.42] text-[15px] break-words tracking-[-0.006em] ${waitsOnMe ? "" : "sm:text-[14px]"} ${compact ? "lg:font-[650]" : ""} ${
            task.status === "canceled" ? "text-ink-500 line-through decoration-ink-300 dark:decoration-ink-600" : closed ? "text-ink-600 dark:text-ink-300" : ""
          }`}
        >
          <a
            ref={(element) => onRegisterCard(task.ref, element)}
            href={hashForTarget(task.ref)}
            data-task-card={task.ref}
            aria-current={selected ? "true" : undefined}
            onClick={(event) => {
              if (!isPlainLeftClick(event)) return;
              event.preventDefault();
              onSelectCard(task.ref);
            }}
            className={`min-w-0 flex-1 outline-none after:absolute after:inset-0 ${compact && !whole ? "lg:line-clamp-2" : ""}`}
          >
            {task.title}
          </a>
          <UnreadBadge
            unread={inbox === undefined ? undefined : { count: inbox.unread, capped: inbox.unread_capped, mentioned: inbox.mentioned }}
            className="mt-px shrink-0"
          />
        </p>
        {showWaitingBox && (
          <div className="mt-1.5 mb-2.5">
            {shownPrompt !== null && (
              <div
                ref={promptRef}
                className={`min-w-0 break-words text-[13px] leading-5 [&_a]:relative [&_a]:z-10 ${clamp ? "line-clamp-2" : ""} ${
                  asking ? "text-ink-700 dark:text-ink-200" : "text-ink-800 dark:text-ink-100"
                }`}
              >
                <Markdown text={shortenPullRequestLinks(shownPrompt)} deferMedia />
              </div>
            )}
            {(answerable || mayDecide || canExpand) && (
              <div className="relative z-10 mt-2 flex flex-wrap items-center gap-1.5">
                {options.length > 0 && (
                  <>
                    <WaitingOptionButtons task={task} options={options} compact />
                    <button
                      type="button"
                      className={`${QUIET_BUTTON} px-2.5 py-1 text-xs`}
                      onClick={() => onOpenReply(task.ref, answerable ? "answer" : "approve", request)}
                    >
                      Other…
                    </button>
                  </>
                )}
                {answerable && options.length === 0 && (
                  <button
                    type="button"
                    className={`${PRIMARY_BUTTON} px-2.5 py-1 text-xs`}
                    onClick={() => onOpenReply(task.ref, asked === 0 ? "answer" : undefined, request)}
                  >
                    {answerButtonLabel(asked)}
                  </button>
                )}
                {mayDecide && reviewedOnTaskPage(task) && (
                  <button type="button" className={`${PRIMARY_BUTTON} px-2.5 py-1 text-xs`} onClick={() => onOpenReply(task.ref, undefined, request)}>
                    Review Docs…
                  </button>
                )}
                {mayDecide && options.length === 0 && !reviewedOnTaskPage(task) && (
                  <>
                    <button
                      type="button"
                      className={`${PRIMARY_BUTTON} px-2.5 py-1 text-xs`}
                      onClick={() => onOpenReply(task.ref, "approve", request)}
                    >
                      Approve…
                    </button>
                    <button
                      type="button"
                      className={`${OUTLINE_BUTTON} px-2.5 py-1 text-xs`}
                      onClick={() => onOpenReply(task.ref, "decline", request)}
                    >
                      Decline…
                    </button>
                  </>
                )}
                {canExpand && (
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setExpandedFor(expanded ? null : request)}
                    className={`${QUIET_BUTTON} px-2 py-1 text-xs font-medium`}
                  >
                    {expanded ? "Show less" : "Full request"}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        {liveActivity !== null && activityText !== null && (
          <p data-task-live-state="working" className={`${SECONDARY} flex min-w-0 items-center gap-1`}>
            <span className="inline-flex [&_[role=status]>span]:size-1 dark:[&_[role=status]>span]:bg-purple-300">
              <Working label={`@${liveActivity.agentHandle} is working on ${task.ref}`} />
            </span>
            <span className="min-w-0 truncate font-semibold text-working dark:text-purple-300">{activityText}</span>
            {liveActivity.age !== null && (
              <span className={`shrink-0 ${liveActivity.stale ? "font-medium text-amber-700 dark:text-amber-400" : ""}`}>
                · {liveActivity.age}
              </span>
            )}
          </p>
        )}
        {queued !== undefined && (
          <p data-task-live-state="queued" className="mt-1.5 text-xs font-medium break-words text-amber-800 dark:text-amber-300" title={nonBusyTitle}>
            {queued.reason === "busy" ? (
              <>@{queued.agent_handle}: <BusyWaitNote target={queued.busyTarget} linkClassName={`relative z-10 ${LINK}`} /></>
            ) : WAKE_WAIT_LABEL[queued.reason]}
          </p>
        )}
        {scheduledWake !== null && (
          <p data-task-live-state="scheduled" title={scheduledWake.title} className={`${FOLLOW_UP} items-center`}>
            <Icon name="clock" className="size-3.5" />
            <span className="shrink-0">{returnLabel(scheduledWakes[0]!, now, displayTimeZone)}</span>
            {scheduledWake.extraCount > 0 && <span className="shrink-0 tabular-nums">+{scheduledWake.extraCount}</span>}
            {(reason !== null || scheduledWake.byOtherAgent) && (
              <span className="truncate font-normal text-ink-500 dark:text-ink-300">
                · {scheduledWake.byOtherAgent ? `@${scheduledWake.agentHandle}${reason ? `: ${reason}` : ""}` : reason}
              </span>
            )}
          </p>
        )}
        {unattended && <span data-task-live-state="unattended" className="sr-only">No follow-up scheduled</span>}
        {prs && (
          <p className={`${FOLLOW_UP} items-baseline`} title={prs.title}>
            <BoardIcon name="pr" className="size-3.5 self-center" />
            <span className="min-w-0 break-words">
              {prs.name}
              <span className="font-normal text-ink-500 dark:text-ink-300">{prs.detail}</span>
            </span>
          </p>
        )}
        {heldUpBy.length > 0 && <p className={`${SECONDARY} font-medium break-words`}>Needs {heldUpBy.join(", ")} first</p>}
        {merged !== null && (
          <p className={`${SECONDARY} break-words ${merged.tone === "sea" ? "text-sky-800 dark:text-sky-300" : ""}`} title={merged.title} aria-label={merged.title}>
            {merged.text}
          </p>
        )}
        <p className={`${SECONDARY} flex min-w-0 items-center gap-1.5`}>
          {task.home !== null && (
            <span className="inline-flex min-w-0 items-center gap-px font-[685]" title={channelBareName(task.home)}>
              <ChannelIcon kind={task.home.kind === "private" ? "private" : "channel"} className="size-3" />
              <span className="truncate">{channelBareName(task.home)}</span>
              {task.home.archived_at != null && <span className="shrink-0">(archived)</span>}
              {task.home.kind === "private" && <span className="sr-only"> (private channel)</span>}
            </span>
          )}
          {outcomeOf(task.labels) !== undefined && (
            <span className="shrink-0 font-mono text-[11px]" title={`Part of the work of ${outcomeOf(task.labels)}`}>
              {outcomeOf(task.labels)}
            </span>
          )}
          {task.assignee === null ? (
            <span className="truncate">Nobody's</span>
          ) : (
            <span className="min-w-0 truncate" title={`@${task.assignee}${agents.has(task.assignee) ? " (agent)" : ""}`}>
              @{task.assignee}
            </span>
          )}
          {task.status === "canceled" && <span className="shrink-0">{statusLabel(task)}</span>}
          <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums">{task.ref}</span>
        </p>
      </div>
    </li>
  );
}
