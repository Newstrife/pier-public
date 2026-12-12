import type { ActivityRowView } from "../activityFeed.ts";
import { isPlainLeftClick, navigateHash } from "../routes.ts";
import { ChannelIcon, formatTime, Icon, OUTLINE_BUTTON, QUIET_BUTTON, UnreadBadge, Working } from "./bits.tsx";
import { widePaneLayout } from "./PaneContext.ts";
import { useSession } from "./session.ts";
import { WaitingOptionButtons } from "./WaitingOptions.tsx";

interface RequestRowProps {
  readonly row: ActivityRowView;
  readonly compact: boolean;
  readonly backHref: string;
  onRegisterRow(target: string, element: HTMLAnchorElement | null): void;
  onOpenTask(taskRef: string, opener: HTMLElement | null): void;
}

/** The row opens the full request. A PR link and one-tap answers are separate controls outside the link. */
export function ActivityRequestRow({ row, compact, backHref, onRegisterRow, onOpenTask }: RequestRowProps) {
  const { taskDrafts } = useSession();
  const { request, target } = row;
  const doc = row.kind === "doc";
  const quick = compact ? undefined : request?.quick;
  const pr = request?.pr;
  const action = doc ? "Comments" : quick ? "Open" : request?.action ?? "Open";
  const prompt = doc ? row.title : (request ? request.prompt : row.previewBody) ?? row.title;
  const detail = doc ? "Comment for you" : row.title === prompt ? row.locator : row.title;
  const status = row.chips.filter((chip) => chip.tone === "sea").map((chip) => chip.label).join(" · ");
  const info = [row.fullTitle, row.locator, status].filter(Boolean).join(" · ");

  return (
    <li
      data-request-target={target}
      className={`group relative transition-colors ${row.selected ? "bg-ink-100 dark:bg-ink-800" : "hover:bg-ink-50 dark:hover:bg-ink-800/60"}`}
    >
      <div className="flex items-center gap-2 pr-2.5 @[34rem]:gap-3 @[34rem]:pr-4">
        <a
          href={row.href}
          ref={(element) => onRegisterRow(target, element)}
          title={info}
          data-pane-link
          data-activity-target={target}
          data-activity-kind={row.kind}
          aria-current={row.selected ? "true" : undefined}
          onClick={(event) => {
            if (!isPlainLeftClick(event)) return;
            if (doc && widePaneLayout()) return;
            event.preventDefault();
            if (doc) navigateHash(row.href, "push", { activityComments: target, fromActivity: backHref });
            else onOpenTask(target, event.currentTarget);
          }}
          className={`flex min-w-0 flex-1 gap-2 pl-2.5 outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-signal-500 focus-visible:after:ring-inset @[34rem]:gap-3 @[34rem]:pl-4 ${
            compact ? "min-h-[45px] items-center py-1" : "min-h-16 items-baseline pt-3"
          } ${!compact && !quick ? "pb-3" : ""}`}
        >
          <span
            title={request?.since ? formatTime(request.since) : undefined}
            className="flex w-11 shrink-0 items-center justify-end text-[11px] font-semibold whitespace-nowrap text-ink-500 tabular-nums @[34rem]:w-14 @[34rem]:text-xs dark:text-ink-400"
          >
            {request?.age ? (
              <span className="group-first:text-signal-700 dark:group-first:text-signal-300">
                <span className="sr-only">Waiting for </span>{request.age}
              </span>
            ) : <Icon name={doc ? "docs" : "task"} />}
          </span>
          <span className="min-w-0 flex-1">
            <span className={`font-semibold text-ink-950 dark:text-white ${
              compact ? "block truncate text-sm leading-[19px]" : `text-[15px] leading-[21px] break-words ${quick ? "block" : "line-clamp-2"}`
            }`}>
              {prompt}
            </span>
            <span className={`flex items-center gap-1.5 text-xs leading-4 text-ink-500 dark:text-ink-400 ${compact ? "" : "mt-1"}`}>
              {row.isPrivate && <><ChannelIcon kind="private" className="size-3 shrink-0" /><span className="sr-only">Private channel</span></>}
              <span className="shrink-0 font-mono text-[11px]">{target}</span>
              {pr && action !== "Answer" && (
                <span className={action === "Review" ? "shrink-0 font-semibold text-signal-700 dark:text-signal-300" : "shrink-0"}>{action}</span>
              )}
              {row.workingLabel && <Working label={row.workingLabel} />}
              <span className="truncate">
                {request?.asker && `· @${request.asker} `}
                {request?.questions ? `· ${request.questions} ${request.questions === 1 ? "question" : "questions"} ` : null}
                {detail && `· ${detail} `}
                {status && `· ${status}`}
              </span>
              <UnreadBadge unread={row.unread} />
            </span>
          </span>
          {!pr && (
            <span className={`inline-flex shrink-0 items-center text-xs font-semibold ${
              action === "Review" ? "text-signal-700 dark:text-signal-300" : "text-ink-600 dark:text-ink-300"
            }`}>
              {action}<Icon name="next" className="size-3.5" />
            </span>
          )}
        </a>
        {pr && (
          <a
            className="relative flex min-h-11 shrink-0 items-center"
            href={pr.href}
            title={pr.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${pr.label} on GitHub for ${target}`}
          >
            <span className={`${OUTLINE_BUTTON} gap-1 px-1.5 text-[11px] @[34rem]:px-2 @[34rem]:text-xs`}>
              {pr.label} <span aria-hidden>↗</span>
            </span>
          </a>
        )}
      </div>
      {quick && (
        <div className="relative ml-[62px] flex w-fit max-w-[calc(100%-72px)] flex-wrap gap-1.5 pt-1 pb-3 @[34rem]:ml-[84px] @[34rem]:max-w-[calc(100%-100px)]">
          <WaitingOptionButtons key={quick.task.waiting_event_id} task={quick.task} options={quick.options} compact />
          <button
            type="button"
            className={QUIET_BUTTON}
            onClick={(event) => {
              taskDrafts.chooseDecision(target, "answer", quick.task.waiting_event_id);
              onOpenTask(target, event.currentTarget);
            }}
          >
            Other…
          </button>
        </div>
      )}
    </li>
  );
}
