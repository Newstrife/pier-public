import type { MouseEvent } from "react";

import type { ActivityKind, ActivityRowView } from "../activityFeed.ts";
import { formatCompactSidebarTime } from "../time.ts";
import { isPlainLeftClick } from "../routes.ts";
import { ChannelIcon, CHIP, formatTime, Icon, REF, TONE, UnreadBadge, Working } from "./bits.tsx";

const KIND_ICON: Readonly<Record<ActivityKind, "thread" | "task" | "docs">> = {
  thread: "thread",
  chat: "thread",
  task: "task",
  doc: "docs",
};

function rowSurfaceClass(row: ActivityRowView): string {
  if (row.selected) {
    return "bg-ink-100 dark:bg-ink-800";
  }
  if (row.waitsOnMe || row.needsMyAction) {
    return "bg-signal-50/70 hover:bg-signal-50 dark:bg-signal-950/30 dark:hover:bg-signal-950/45";
  }
  if (row.highlighted) {
    return "bg-white hover:bg-ink-50/90 dark:bg-ink-900/60 dark:hover:bg-ink-800/75";
  }
  return "bg-ink-50/30 hover:bg-ink-100/70 dark:bg-transparent dark:hover:bg-ink-800/45";
}

function kindBadgeClass(row: ActivityRowView): string {
  if (row.selected) {
    return "bg-signal-700 text-white shadow-2xs dark:bg-signal-300 dark:text-ink-950";
  }
  if (row.waitsOnMe || row.needsMyAction) {
    return "bg-signal-100/90 text-signal-800 ring-1 ring-signal-500/30 ring-inset dark:bg-signal-500/20 dark:text-signal-300 dark:ring-signal-400/30";
  }
  if (row.highlighted) {
    return "bg-ink-100 text-ink-700 dark:bg-ink-800 dark:text-ink-200";
  }
  return "bg-ink-100/90 text-ink-500 ring-1 ring-ink-200/80 ring-inset dark:bg-ink-800/80 dark:text-ink-400 dark:ring-ink-700/70";
}

function ActivityKindBadge({ row, alignTop }: { readonly row: ActivityRowView; readonly alignTop: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex size-7 shrink-0 items-center justify-center rounded-md transition-colors ${alignTop ? "mt-0.5" : ""} ${kindBadgeClass(row)}`}
    >
      <Icon name={KIND_ICON[row.kind]} className="size-4" />
    </span>
  );
}

function ActivityMetadataCluster({ row }: { readonly row: ActivityRowView }) {
  return (
    <>
      {row.ref !== undefined && <span className={REF}>{row.ref}</span>}
      {row.versionLabel !== undefined && (
        <span className="shrink-0 font-mono text-[11px] leading-4 text-ink-500 tabular-nums dark:text-ink-400">
          {row.versionLabel}
        </span>
      )}
      {row.workingLabel && (
        <span className="max-w-full truncate text-xs font-medium text-working">{row.workingLabel}</span>
      )}
      {row.chips.map((chip) => (
        <span key={chip.label} title={chip.title} className={`${CHIP} max-w-full break-words ${TONE[chip.tone]}`}>
          {chip.label}
        </span>
      ))}
      {row.locator !== undefined && (
        <span className="inline-flex max-w-[10.5rem] min-w-0 shrink-0 items-center gap-1 font-mono text-[11px] leading-4 text-ink-500 tabular-nums @[34rem]:max-w-[14rem] dark:text-ink-400">
          {row.isPrivate && <ChannelIcon kind="private" className="size-3" />}
          <span className="truncate">{row.locator}</span>
        </span>
      )}
    </>
  );
}

function ActivityPreviewText({ row }: { readonly row: ActivityRowView }) {
  if (row.previewBody === undefined) return null;
  return (
    <span
      className={`min-w-0 ${row.needsMyAction ? "line-clamp-2 text-sm break-words" : "truncate"} ${
        row.highlighted ? "text-ink-700 dark:text-ink-200" : "text-ink-500 dark:text-ink-400"
      }`}
    >
      {row.previewSender !== undefined && (
        <span className={row.highlighted ? "font-medium text-ink-800 dark:text-ink-100" : "font-medium text-ink-600 dark:text-ink-300"}>
          {row.previewSender}{" "}
        </span>
      )}
      {row.previewBody}
    </span>
  );
}

export function ActivityRow({
  row,
  onRegisterRow,
  onOpenTask,
}: {
  readonly row: ActivityRowView;
  onRegisterRow(target: string, element: HTMLAnchorElement | null): void;
  onOpenTask(taskRef: string, opener: HTMLElement | null): void;
}) {
  const handleClick =
    row.kind === "task"
      ? (event: MouseEvent<HTMLAnchorElement>): void => {
          if (!isPlainLeftClick(event)) return;
          event.preventDefault();
          onOpenTask(row.target, event.currentTarget);
        }
      : undefined;

  const hasMetadata =
    row.workingLabel !== undefined ||
    row.ref !== undefined ||
    row.versionLabel !== undefined ||
    row.chips.length > 0 ||
    row.locator !== undefined;
  const hasPreview = row.previewBody !== undefined;
  const hasSecondLine = hasMetadata || hasPreview;
  const stackMetaOnNarrow = hasMetadata && hasPreview;

  return (
    <li>
      <a
        ref={(element) => onRegisterRow(row.target, element)}
        href={row.href}
        title={row.fullTitle}
        data-activity-target={row.target}
        data-activity-kind={row.kind}
        aria-current={row.selected ? "true" : undefined}
        onClick={handleClick}
        className={`flex min-h-11 gap-2.5 px-3 py-2.5 transition-colors focus-visible:ring-2 focus-visible:ring-signal-500/70 focus-visible:ring-inset focus-visible:outline-none ${
          hasSecondLine ? "items-start" : "items-center"
        } ${rowSurfaceClass(row)}`}
      >
        <ActivityKindBadge row={row} alignTop={hasSecondLine} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 items-center gap-2">
            {row.isPrivate && row.locator === undefined && (
              <ChannelIcon kind="private" className="size-3.5 shrink-0 text-ink-400 dark:text-ink-500" />
            )}
            <span
              className={`min-w-0 flex-1 text-[15px] leading-snug ${row.needsMyAction ? "line-clamp-3 break-words" : "truncate"} ${
                row.highlighted || row.selected
                  ? "font-semibold text-ink-950 dark:text-white"
                  : "font-normal text-ink-700 dark:text-ink-300"
              }`}
            >
              {row.title}
            </span>
            {row.isPrivate && <span className="sr-only"> (private channel)</span>}
            {row.workingLabel !== undefined && <Working label={row.workingLabel} />}
            {row.timestamp !== null && (
              <time
                dateTime={row.timestamp}
                title={formatTime(row.timestamp)}
                className="shrink-0 font-mono text-[11px] leading-5 text-ink-500 tabular-nums dark:text-ink-400"
              >
                {row.group ? formatCompactSidebarTime(row.timestamp) : row.timeLabel ?? formatTime(row.timestamp)}
              </time>
            )}
            <UnreadBadge unread={row.unread} />
          </div>

          {hasSecondLine && (
            <div
              className={
                row.group || row.needsMyAction
                  ? "flex min-w-0 flex-col gap-1 text-xs"
                  : stackMetaOnNarrow
                    ? "flex min-w-0 flex-col gap-1 text-[13px] @[34rem]:flex-row @[34rem]:items-center @[34rem]:gap-1.5"
                    : "flex min-w-0 items-center gap-1.5 text-xs"
              }
            >
              {hasMetadata && (
                <div
                  className={
                    stackMetaOnNarrow && !row.group
                      ? "flex min-w-0 flex-wrap items-center gap-1.5 @[34rem]:shrink-0 @[34rem]:flex-nowrap"
                      : "flex min-w-0 shrink-0 flex-wrap items-center gap-1.5"
                  }
                >
                  <ActivityMetadataCluster row={row} />
                </div>
              )}
              {hasMetadata && hasPreview && !row.group && !row.needsMyAction && (
                <span
                  aria-hidden="true"
                  className={
                    stackMetaOnNarrow
                      ? "hidden shrink-0 text-ink-300 @[34rem]:inline dark:text-ink-600"
                      : "shrink-0 text-ink-300 dark:text-ink-600"
                  }
                >
                  ·
                </span>
              )}
              {hasPreview && (
                <div className="flex min-w-0 flex-auto">
                  <ActivityPreviewText row={row} />
                </div>
              )}
            </div>
          )}
        </div>
      </a>
    </li>
  );
}
