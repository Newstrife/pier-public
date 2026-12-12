import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { formatWakeWait, type MeResponse, type RunDto } from "@pier/shared/protocol";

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
import { prLabel, returnLabel, waitAge, waitLabel } from "../tasks/liveLabels.ts";
import { mergedPrsChip } from "../tasks/mergedPrs.ts";
import type { TaskReplyChoice } from "../tasks/taskFormDrafts.ts";
import { answerButtonLabel, questionsAsked } from "../tasks/questionCard.ts";
import { offeredOptions } from "../tasks/waitingOptions.ts";
import { requestKeyForTask, shortenPullRequestLinks, splitWaitingPrompt, waitingHeading } from "../tasks/waitingPrompt.ts";
import {
  ChannelIcon,
  CHIP,
  formatTime,
  Icon,
  LINK,
  OUTLINE_BUTTON,
  PRIMARY_BUTTON,
  QUIET_BUTTON,
  REF,
  TONE,
  UnreadBadge,
  Working,
} from "./bits.tsx";
import { BusyWaitNote } from "./BusyWaitNote.tsx";
import { WaitingOptionButtons } from "./WaitingOptions.tsx";

const CHIP_TONE = {
  waiting: TONE.amber,
  asking: TONE.sea,
  heldUp: TONE.rose,
  canceled: TONE.neutral,
} as const;

/** One Task on the Board: its title, its request if it waits (two lines until expanded), what is happening on it now, and which Task it is, who has it, where. */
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
  /** Drawn shorter from `lg`, in a narrow column that is scanned rather than worked in. */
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
  const { task, inbox, working, queued, scheduledWakes, unattended, heldUpBy, waitsOnMe } = card;
  const merged = mergedPrsChip(task.merged_prs, task.status);
  const closed = task.status === "done" || task.status === "canceled";
  const liveActivity = working ? describeTaskActivity(task, runs, now) : null;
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

  const borderTone = selected
    ? "border-signal-500 bg-signal-50/40 ring-2 ring-signal-500/25 dark:border-signal-400 dark:bg-signal-950/25 dark:ring-signal-400/25"
    : waitsOnMe
      ? "border-ink-200 bg-white hover:border-signal-400 hover:shadow-sm dark:border-ink-700 dark:bg-ink-900 dark:hover:border-signal-400"
      : "border-ink-200 bg-white hover:border-ink-300 hover:shadow-sm dark:border-ink-800 dark:bg-ink-900 dark:hover:border-ink-700";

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
        className={`relative rounded-xl border px-3 py-3 shadow-2xs transition-colors ${compact ? "lg:px-2.5 lg:py-2" : ""} has-[[data-task-card]:focus-visible]:border-signal-500 has-[[data-task-card]:focus-visible]:ring-2 has-[[data-task-card]:focus-visible]:ring-signal-500/35 ${borderTone}`}
      >
        <p
          className={`flex items-start gap-2 text-sm leading-snug font-semibold break-words ${compact ? "lg:text-[13px]" : ""} ${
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
            className={`min-w-0 flex-1 outline-none after:absolute after:inset-0 after:rounded-xl ${compact && !whole ? "lg:line-clamp-2" : ""}`}
          >
            {task.title}
          </a>
          <UnreadBadge
            unread={inbox === undefined ? undefined : { count: inbox.unread, capped: inbox.unread_capped, mentioned: inbox.mentioned }}
            className="mt-px shrink-0"
          />
        </p>
        {showWaitingBox && (
          <div
            className={`mt-2 rounded-lg px-2.5 py-2 ${
              asking
                ? "bg-ink-50 dark:bg-ink-800/60"
                : "bg-signal-50/75 dark:bg-signal-950/45"
            }`}
          >
            <p className={`text-xs font-semibold ${asking ? "text-ink-700 dark:text-ink-200" : "text-signal-800 dark:text-signal-300"}`}>
              {heading}{age && <span className="font-normal opacity-75"> · {age}</span>}
            </p>
            {shownPrompt !== null && (
              <div
                ref={promptRef}
                className={`mt-1 min-w-0 break-words text-[13px] leading-5 [&_a]:relative [&_a]:z-10 ${clamp ? "line-clamp-2" : ""} ${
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
                {mayDecide && options.length === 0 && (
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
          <p
            data-task-live-state="working"
            className="mt-1.5 flex min-w-0 items-center gap-1.5 text-[11px] text-ink-600 dark:text-ink-300"
          >
            <span
              className={`min-w-0 truncate ${
                liveActivity.summary !== null ? "font-mono" : "font-medium text-ink-500 dark:text-ink-400"
              }`}
            >
              {activityText}
            </span>
            {liveActivity.age !== null && (
              <span className={`shrink-0 ${liveActivity.stale ? "font-medium text-amber-700 dark:text-amber-400" : "text-ink-400 dark:text-ink-500"}`}>
                · {liveActivity.age}
              </span>
            )}
          </p>
        )}
        {queued?.reason === "busy" && (
          <p data-task-live-state="queued" className={`mt-1.5 rounded-md px-2 py-1 text-xs leading-snug break-words ${TONE.amber}`}>
            @{queued.agent_handle}: <BusyWaitNote target={queued.busyTarget} linkClassName={`relative z-10 ${LINK}`} />
          </p>
        )}
        {queued !== undefined && queued.reason !== "busy" && (
          <p data-task-live-state="queued" className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className={`${CHIP} max-w-full break-words ${CHIP_TONE.waiting}`} title={nonBusyTitle}>
              {WAKE_WAIT_LABEL[queued.reason]}
            </span>
          </p>
        )}
        {scheduledWake !== null && (
          <div data-task-live-state="scheduled" title={scheduledWake.title} className="mt-1.5 min-w-0 space-y-0.5">
            <p className="flex min-w-0 items-center gap-1.5">
              <span className={`${CHIP} max-w-full gap-1 ${TONE.sea}`}>
                <Icon name="clock" className="size-3" />
                <span className="truncate">{returnLabel(scheduledWakes[0]!, now, displayTimeZone)}</span>
                {scheduledWake.extraCount > 0 && (
                  <span className="shrink-0 opacity-75 tabular-nums">+{scheduledWake.extraCount}</span>
                )}
              </span>
            </p>
            {(scheduledWake.reason !== null || scheduledWake.byOtherAgent) && (
              <p className="truncate text-[11px] text-ink-500 dark:text-ink-400">
                {scheduledWake.byOtherAgent
                  ? `@${scheduledWake.agentHandle}${scheduledWake.reason === null ? "" : `: ${scheduledWake.reason}`}`
                  : scheduledWake.reason}
              </p>
            )}
          </div>
        )}
        {unattended && (
          <p
            data-task-live-state="unattended"
            className="mt-1.5 flex items-center gap-1 text-[11px] font-medium text-amber-800 dark:text-amber-300"
            title={unattendedTitle}
          >
            <Icon name="alert" className="size-3 shrink-0" />
            <span>No follow-up scheduled</span>
          </p>
        )}
        {/* Card metadata and status chips: reference, assignee, Home, blockers, and the pull requests a done Task merged. */}
        <p className={`mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ink-500 ${compact ? "lg:mt-1" : ""}`}>
          <span className={REF}>{task.ref}</span>
          {working && (
            <Working
              label={
                liveActivity !== null
                  ? `@${liveActivity.agentHandle} is working on ${task.ref}`
                  : `An agent is working on ${task.ref}`
              }
            />
          )}
          {task.assignee === null ? (
            <span className="text-ink-400">Nobody's</span>
          ) : (
            <span className="min-w-0 truncate" title={agents.has(task.assignee) ? `@${task.assignee} (agent)` : undefined}>
              @{task.assignee}
            </span>
          )}
          {task.home !== null && (
            <span className="inline-flex min-w-0 items-center gap-0.5 text-ink-400 dark:text-ink-500">
              <ChannelIcon kind={task.home.kind === "private" ? "private" : "channel"} className="size-3" />
              <span className="truncate">{channelBareName(task.home)}</span>
              {task.home.archived_at != null && <span className="shrink-0">(archived)</span>}
              {task.home.kind === "private" && <span className="sr-only"> (private channel)</span>}
            </span>
          )}
          {prs !== undefined && (
            <span className={`${CHIP} max-w-full break-all ${TONE.sea}`} title={prs.title}>{prs.label}</span>
          )}
          {isWaiting && !showWaitingBox && (
            <span className={`${CHIP} max-w-full truncate ${asking ? CHIP_TONE.asking : CHIP_TONE.waiting}`}>{waitLabel(task, waitsOnMe)}{age && ` · ${age}`}</span>
          )}
          {heldUpBy.length > 0 && <span className={`${CHIP} max-w-full break-words ${CHIP_TONE.heldUp}`}>Needs {heldUpBy.join(", ")} first</span>}
          {task.status === "canceled" && <span className={`${CHIP} ${CHIP_TONE.canceled}`}>{statusLabel(task)}</span>}
          {merged !== null && (
            <span className={`${CHIP} max-w-full truncate ${TONE[merged.tone]} font-mono`} title={merged.title} aria-label={merged.title}>
              {merged.text}
            </span>
          )}
        </p>
      </div>
    </li>
  );
}

