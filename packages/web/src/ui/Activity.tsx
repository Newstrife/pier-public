import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { MessageDto } from "@pier/shared/protocol";

import {
  activeRunsByConversationId,
  activityStepForKey,
  activityWithRequests,
  buildHarbourWatchLog,
  DEFAULT_ACTIVITY_FILTER,
  describeActivityHeaderSummary,
  describeActivityRow,
  describeEmptyActivityFilter,
  filterActivityRows,
  flattenActivityPages,
  groupActivityRows,
  isActivityCaughtUp,
  isDefaultActivityFilter,
  stepActivityTarget,
  summarizeActivityRows,
  type ActivityFilter,
  type ActivityKindFilter,
  type HarbourWatchCritter,
  type HarbourWatchLog,
} from "../activityFeed.ts";
import { isEditableTarget, isImeComposing } from "../keyboard.ts";
import { ACTIVITY_HASH, hashForActivity, INBOX_HASH, navigateHash } from "../routes.ts";
import {
  Avatar,
  type AvatarSize,
  BackLink,
  HEADER,
  OUTLINE_BUTTON,
  PRIMARY_BUTTON,
} from "./bits.tsx";
import { ActivityRow } from "./ActivityRow.tsx";
import { LazyMessageTracePaneSlot, LazyTaskPaneSlot } from "./LazyPanels.tsx";
import type { MessageTraceTarget } from "./MessageTracePane.tsx";
import { messageOf, useActors, useActivity, useDisplayTimeZone, useDocInbox, useInbox, useNow, useRuns, useSession, useTasksWaitingOnMe } from "./session.ts";
import { sidePaneMainClass } from "./SidePane.tsx";

export interface ActivityProps {
  readonly taskRef?: string | undefined;
}

const OPEN_BLOCKING_LAYER_SELECTOR =
  '[role="dialog"][aria-modal="true"]:not([data-closed]), [role="menu"]:not([data-closed]), [role="listbox"][data-open]';

const KIND_FILTER_OPTIONS: readonly { readonly value: ActivityKindFilter; readonly label: string }[] = [
  { value: "all", label: "All" },
  { value: "thread", label: "Threads" },
  { value: "task", label: "Tasks" },
  { value: "doc", label: "Docs" },
];

function HarbourWatchCritterRow({
  watchLog,
  size,
  centered = false,
}: {
  readonly watchLog: HarbourWatchLog;
  readonly size: Extract<AvatarSize, "tiny" | "small">;
  readonly centered?: boolean | undefined;
}) {
  const frameRadius = size === "tiny" ? "rounded-md" : "rounded-lg";
  const overflowSize = size === "tiny" ? "h-6 min-w-6 rounded-md" : "h-7 min-w-7 rounded-lg";
  return (
    <ul
      aria-label="Workspace critters"
      className={`flex flex-wrap items-center gap-2 ${centered ? "justify-center" : ""}`}
    >
      {watchLog.critters.map((critter: HarbourWatchCritter) => {
        const ringClass =
          critter.state === "at_work"
            ? `${frameRadius} ring-1 ring-signal-500/80 shadow-2xs dark:ring-signal-400/80`
            : critter.state === "on_watch"
              ? `${frameRadius} ring-1 ring-emerald-500/70 dark:ring-emerald-400/70`
              : "";
        return (
          <li
            key={critter.handle}
            title={critter.label}
            data-watch-critter={critter.handle}
            data-watch-state={critter.state}
            className={`group relative inline-flex shrink-0 ${ringClass}`}
          >
            <span
              className={
                critter.state === "asleep"
                  ? "inline-flex opacity-50 saturate-[0.6] transition-[opacity,filter] group-hover:opacity-95 group-hover:saturate-100"
                  : "inline-flex"
              }
            >
              <Avatar handle={critter.handle} agent size={size} seed={critter.avatarSeed} />
            </span>
            {critter.state === "at_work" && (
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-signal-500 ring-2 ring-white dark:ring-ink-950"
              />
            )}
            {critter.state === "on_watch" && (
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-ink-950"
              />
            )}
            <span className="sr-only">{critter.label}</span>
          </li>
        );
      })}
      {watchLog.overflowCount > 0 && (
        <li
          title={`${watchLog.overflowCount} more critters`}
          className={`inline-flex shrink-0 items-center justify-center bg-ink-100 px-1.5 font-mono text-[11px] font-medium text-ink-500 tabular-nums ring-1 ring-ink-200/80 ring-inset dark:bg-ink-800/80 dark:text-ink-400 dark:ring-ink-700 ${overflowSize}`}
        >
          +{watchLog.overflowCount}
        </li>
      )}
    </ul>
  );
}

/**
 * Requests come first, followed by conversations grouped by local calendar day.
 */
export function Activity({ taskRef }: ActivityProps) {
  const { me } = useSession();
  const activity = useActivity();
  const waiting = useTasksWaitingOnMe();
  const inbox = useInbox().data;
  const checkOlderDocs = activity.hasNextPage && (activity.data?.pages[0]?.docs?.needs_me ?? 0) > 0;
  const unreadDocs = useDocInbox(checkOlderDocs).data;
  const runsQuery = useRuns();
  const runs = runsQuery.data?.runs ?? [];
  const actorsQuery = useActors();
  const nowMs = useNow(true, 60_000);
  const openTaskRef = taskRef?.toUpperCase();
  const baseHash =
    typeof location !== "undefined" && location.hash.startsWith(INBOX_HASH) ? INBOX_HASH : ACTIVITY_HASH;

  const [filter, setFilter] = useState<ActivityFilter>(DEFAULT_ACTIVITY_FILTER);
  const [maximized, setMaximized] = useState(false);
  const [debugTarget, setDebugTarget] = useState<MessageTraceTarget | undefined>();
  const [prevOpenTaskRef, setPrevOpenTaskRef] = useState(openTaskRef);
  if (openTaskRef !== prevOpenTaskRef) {
    setPrevOpenTaskRef(openTaskRef);
    if (openTaskRef !== undefined && debugTarget !== undefined) {
      setDebugTarget(undefined);
    }
    if (openTaskRef === undefined && debugTarget === undefined && maximized) {
      setMaximized(false);
    }
  }

  const rootRef = useRef<HTMLDivElement>(null);
  const primaryPaneRef = useRef<HTMLDivElement>(null);
  const rowElementsRef = useRef(new Map<string, HTMLAnchorElement>());
  const taskOpenerRef = useRef<HTMLElement | null>(null);
  const debugOpenerRef = useRef<HTMLElement | null>(null);
  const pendingFocusTaskTargetRef = useRef<string | null>(null);
  const pendingFocusDebugOpenerRef = useRef(false);

  const registerRow = useCallback((target: string, element: HTMLAnchorElement | null) => {
    if (element === null) {
      rowElementsRef.current.delete(target);
    } else {
      rowElementsRef.current.set(target, element);
    }
  }, []);

  const focusRow = useCallback((target: string | undefined) => {
    if (target === undefined) return;
    const primaryPane = primaryPaneRef.current;
    if (primaryPane === null || primaryPane.clientHeight === 0) return;
    const rowEl = rowElementsRef.current.get(target);
    if (rowEl === undefined) return;
    rowEl.focus({ preventScroll: true });
    rowEl.scrollIntoView({ block: "nearest" });
  }, []);

  const openTaskFromList = useCallback(
    (nextTaskRef: string, opener: HTMLElement | null = null) => {
      if (opener !== null) taskOpenerRef.current = opener;
      navigateHash(hashForActivity(nextTaskRef, baseHash));
    },
    [baseHash],
  );

  const closeTaskPane = useCallback(() => {
    pendingFocusTaskTargetRef.current = openTaskRef ?? "";
    setMaximized(false);
    navigateHash(baseHash);
  }, [baseHash, openTaskRef]);

  const onDebugWorkroom = useCallback(
    (message: MessageDto, conversationTarget: string, opener?: HTMLElement | null) => {
      debugOpenerRef.current = opener ?? null;
      setDebugTarget({
        messageId: message.id,
        preview: message,
        conversationHint: { conversationId: message.conversation_id, target: conversationTarget },
      });
    },
    [],
  );

  const closeDebugPane = useCallback(() => {
    pendingFocusDebugOpenerRef.current = true;
    setDebugTarget(undefined);
  }, []);

  useLayoutEffect(() => {
    if (openTaskRef !== undefined || pendingFocusTaskTargetRef.current === null) return;
    const closingTarget = pendingFocusTaskTargetRef.current;
    pendingFocusTaskTargetRef.current = null;
    const rowEl = closingTarget !== "" ? rowElementsRef.current.get(closingTarget) : undefined;
    if (rowEl?.isConnected === true) {
      rowEl.focus({ preventScroll: true });
      rowEl.scrollIntoView({ block: "nearest" });
      return;
    }
    if (taskOpenerRef.current?.isConnected === true) {
      taskOpenerRef.current.focus({ preventScroll: true });
    }
  }, [openTaskRef]);

  useLayoutEffect(() => {
    if (debugTarget !== undefined || !pendingFocusDebugOpenerRef.current) return;
    pendingFocusDebugOpenerRef.current = false;
    if (debugOpenerRef.current?.isConnected === true) {
      debugOpenerRef.current.focus({ preventScroll: true });
    }
  }, [debugTarget]);

  const { effective: displayTimeZone } = useDisplayTimeZone();
  const entries = useMemo(
    () => activity.data === undefined
      ? undefined
      : activityWithRequests(
          flattenActivityPages(activity.data.pages), waiting.data?.tasks ?? [], me.handle,
          inbox?.entries, checkOlderDocs ? unreadDocs?.entries : undefined,
        ),
    [activity.data, waiting.data, me.handle, inbox, checkOlderDocs, unreadDocs],
  );
  const workingByConversationId = useMemo(() => activeRunsByConversationId(runs), [runs]);
  const rows = useMemo(
    () =>
      entries?.map((entry) =>
        describeActivityRow(entry, {
          myHandle: me.handle,
          workingByConversationId,
          openTaskRef,
          timeZone: displayTimeZone,
        }),
      ),
    [entries, me.handle, workingByConversationId, openTaskRef, displayTimeZone],
  );

  const latestPage = activity.data?.pages[activity.data.pages.length - 1];
  const headerSummary = useMemo(
    () =>
      rows === undefined
        ? undefined
        : describeActivityHeaderSummary(rows, {
            inboxSummary: latestPage,
            hasNextPage: activity.hasNextPage,
          }),
    [activity.hasNextPage, latestPage, rows],
  );
  const isCaughtUp = useMemo(
    () =>
      rows !== undefined &&
      isActivityCaughtUp(rows, {
        inboxSummary: latestPage,
        hasNextPage: activity.hasNextPage,
      }),
    [activity.hasNextPage, latestPage, rows],
  );
  const watchLog = useMemo(
    () =>
      !isCaughtUp || actorsQuery.data === undefined || runsQuery.data === undefined
        ? undefined
        : buildHarbourWatchLog({
            actors: actorsQuery.data.actors,
            runs: runsQuery.data.runs,
          }),
    [actorsQuery.data, isCaughtUp, runsQuery.data],
  );
  const scopedCounts = useMemo(
    () => (rows === undefined ? undefined : summarizeActivityRows(rows, filter.kind)),
    [rows, filter.kind],
  );
  const filteredRows = useMemo(
    () => (rows === undefined ? undefined : filterActivityRows(rows, filter)),
    [rows, filter],
  );
  const dayGroups = useMemo(
    () => (filteredRows === undefined ? undefined : groupActivityRows(filteredRows, new Date(nowMs), displayTimeZone)),
    [filteredRows, nowMs, displayTimeZone],
  );
  const visibleTargets = useMemo(() => dayGroups?.flatMap((group) => group.rows.map((row) => row.target)) ?? [], [dayGroups]);

  useEffect(() => {
    if (openTaskRef === undefined) return;
    const primaryPane = primaryPaneRef.current;
    if (primaryPane === null || primaryPane.clientHeight === 0) return;
    rowElementsRef.current.get(openTaskRef)?.scrollIntoView({ block: "nearest" });
  }, [openTaskRef, filteredRows !== undefined]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (isImeComposing(event)) return;
      const delta = activityStepForKey(event.key);
      if (delta === undefined || visibleTargets.length === 0) return;

      const primaryPane = primaryPaneRef.current;
      if (primaryPane === null || primaryPane.clientHeight === 0) return;
      if (document.querySelector(OPEN_BLOCKING_LAYER_SELECTOR) !== null) return;

      const target = event.target instanceof Element ? event.target : document.activeElement;
      if (isEditableTarget(target instanceof HTMLElement ? target : target)) return;

      const root = rootRef.current;
      if (root !== null && target instanceof Node && root.contains(target) && !primaryPane.contains(target)) {
        // Leave ArrowUp/ArrowDown and j/k untouched when focus lives inside the right-hand TaskPane or trace pane.
        return;
      }
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        const isEntryLink =
          target instanceof Element &&
          (target.getAttribute("href") === ACTIVITY_HASH || target.getAttribute("href") === INBOX_HASH);
        if (
          target !== null &&
          target !== document.body &&
          target !== document.documentElement &&
          !isEntryLink &&
          !(target instanceof Node && primaryPane.contains(target))
        ) {
          return;
        }
      }

      const activeRow =
        document.activeElement instanceof Element ? document.activeElement.closest("[data-activity-target]") : null;
      const focusedTarget = activeRow?.getAttribute("data-activity-target") ?? undefined;
      const currentTarget =
        focusedTarget ??
        (openTaskRef !== undefined && visibleTargets.includes(openTaskRef) ? openTaskRef : undefined);
      const nextTarget = stepActivityTarget(visibleTargets, currentTarget, delta);
      if (nextTarget === undefined) return;
      event.preventDefault();
      focusRow(nextTarget);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [focusRow, openTaskRef, visibleTargets]);

  const hasRightPane = openTaskRef !== undefined || debugTarget !== undefined;
  const hasActiveFilter = !isDefaultActivityFilter(filter);

  return (
    <div ref={rootRef} className="relative flex min-h-0 flex-1 overflow-hidden">
      <div
        ref={primaryPaneRef}
        className={`min-h-0 min-w-0 flex-col overflow-hidden ${sidePaneMainClass(hasRightPane)}`}
      >
        <header className={HEADER}>
          <BackLink />
          <h1 className="text-[15px] font-semibold">Activity</h1>
          {headerSummary !== undefined && (
            <span className="text-xs text-ink-500 tabular-nums dark:text-ink-400">{headerSummary}</span>
          )}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4 sm:py-4">
          <div className="@container mx-auto w-full max-w-4xl">
            {rows !== undefined && rows.length > 0 && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-1.5">
                <div
                  role="group"
                  aria-label="Filter activity by type"
                  className="inline-flex flex-wrap items-center gap-0.5 rounded-md bg-ink-200/65 p-0.5 ring-1 ring-ink-300/50 ring-inset dark:bg-ink-800/80 dark:ring-ink-700/60"
                >
                  {KIND_FILTER_OPTIONS.map((option) => {
                    const active = filter.kind === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setFilter((current) => ({ ...current, kind: option.value }))}
                        className={`inline-flex h-6 items-center justify-center rounded-sm px-2 sm:px-2.5 text-xs font-medium transition-colors ${
                          active
                            ? "bg-white text-ink-900 shadow-xs ring-1 ring-ink-200/80 dark:bg-ink-700 dark:text-white dark:ring-ink-600/80"
                            : "text-ink-600 hover:text-ink-900 dark:text-ink-400 dark:hover:text-ink-100"
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  aria-pressed={filter.onlyAttention}
                  title="Show unread items and items waiting on your answer, approval, or review"
                  onClick={() => setFilter((current) => ({ ...current, onlyAttention: !current.onlyAttention }))}
                  className={`inline-flex h-7 items-center justify-center gap-1.5 rounded-md px-2 sm:px-2.5 text-xs font-medium transition-colors ${
                    filter.onlyAttention
                      ? "bg-ink-900 text-white shadow-xs hover:bg-ink-800 dark:bg-ink-100 dark:text-ink-900 dark:hover:bg-white"
                      : "bg-white text-ink-700 shadow-2xs ring-1 ring-ink-200/90 hover:bg-ink-50 hover:text-ink-900 dark:bg-ink-800/70 dark:text-ink-200 dark:ring-ink-700 dark:hover:bg-ink-800 dark:hover:text-white"
                  }`}
                >
                  <span>Unread &amp; waiting</span>
                  {scopedCounts !== undefined && scopedCounts.attention > 0 && (
                    <span
                      className={`inline-flex min-w-4 items-center justify-center rounded px-1 text-center text-[11px] leading-4 font-semibold tabular-nums ${
                        filter.onlyAttention
                          ? "bg-white/20 text-white dark:bg-ink-900/15 dark:text-ink-900"
                          : scopedCounts.actionable > 0
                            ? "bg-amber-100 text-amber-900 dark:bg-amber-400/20 dark:text-amber-200"
                            : "bg-ink-200/90 text-ink-700 dark:bg-ink-700 dark:text-ink-100"
                      }`}
                    >
                      {scopedCounts.attention}
                    </span>
                  )}
                </button>
              </div>
            )}

            {rows === undefined ? (
              <p className="p-2 text-sm text-ink-500">
                {activity.error === null ? "Loading…" : messageOf(activity.error)}
              </p>
            ) : rows.length === 0 ? (
              watchLog !== undefined ? (
                <div
                  role="status"
                  data-harbour-watch-log="empty"
                  className="rounded-lg border border-ink-200/85 bg-white/80 px-4 py-8 text-center shadow-2xs dark:border-ink-800 dark:bg-ink-950/50"
                >
                  <p className="text-sm font-medium text-ink-800 dark:text-ink-100">{watchLog.line}</p>
                  {watchLog.critters.length > 0 && (
                    <div className="mt-3 flex justify-center">
                      <HarbourWatchCritterRow watchLog={watchLog} size="small" centered />
                    </div>
                  )}
                  <p className="mx-auto mt-3 max-w-md text-xs leading-relaxed text-ink-400 dark:text-ink-500">
                    No activity yet. Threads you reply to, Tasks you take part in, and Docs you edit or comment on
                    appear here.
                  </p>
                  {activity.hasNextPage && (
                    <div className="mt-3 flex justify-center">
                      <button
                        type="button"
                        className={OUTLINE_BUTTON}
                        disabled={activity.isFetchingNextPage}
                        onClick={() => void activity.fetchNextPage()}
                      >
                        {activity.isFetchingNextPage ? "Loading…" : "Load older activity"}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <p className="px-2 py-12 text-center text-sm text-ink-400">
                  No activity yet. Threads you reply to, Tasks you take part in, and Docs you edit or comment on appear
                  here.
                </p>
              )
            ) : dayGroups !== undefined && dayGroups.length === 0 ? (
              watchLog !== undefined ? (
                <div
                  role="status"
                  data-harbour-watch-log="empty"
                  className="rounded-lg border border-ink-200/85 bg-white/80 px-4 py-8 text-center shadow-2xs dark:border-ink-800 dark:bg-ink-950/50"
                >
                  <p className="text-sm font-medium text-ink-800 dark:text-ink-100">{watchLog.line}</p>
                  {filter.kind !== "all" && (
                    <p className="mt-1 text-xs text-ink-500 dark:text-ink-400">{describeEmptyActivityFilter(filter)}</p>
                  )}
                  {watchLog.critters.length > 0 && (
                    <div className="mt-3 flex justify-center">
                      <HarbourWatchCritterRow watchLog={watchLog} size="small" centered />
                    </div>
                  )}
                  {(hasActiveFilter || activity.hasNextPage) && (
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      {hasActiveFilter && (
                        <button
                          type="button"
                          className={OUTLINE_BUTTON}
                          onClick={() => setFilter(DEFAULT_ACTIVITY_FILTER)}
                        >
                          Show all activity
                        </button>
                      )}
                      {activity.hasNextPage && (
                        <button
                          type="button"
                          className={OUTLINE_BUTTON}
                          disabled={activity.isFetchingNextPage}
                          onClick={() => void activity.fetchNextPage()}
                        >
                          {activity.isFetchingNextPage ? "Loading…" : "Load older activity"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-ink-200 px-4 py-10 text-center dark:border-ink-800">
                  <p className="text-sm text-ink-500 dark:text-ink-400">{describeEmptyActivityFilter(filter)}</p>
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                    {hasActiveFilter && (
                      <button
                        type="button"
                        className={OUTLINE_BUTTON}
                        onClick={() => setFilter(DEFAULT_ACTIVITY_FILTER)}
                      >
                        Show all activity
                      </button>
                    )}
                    {activity.hasNextPage && (
                      <button
                        type="button"
                        className={OUTLINE_BUTTON}
                        disabled={activity.isFetchingNextPage}
                        onClick={() => void activity.fetchNextPage()}
                      >
                        {activity.isFetchingNextPage ? "Loading…" : "Load older activity"}
                      </button>
                    )}
                  </div>
                </div>
              )
            ) : (
              <>
                {watchLog !== undefined && isDefaultActivityFilter(filter) && (
                  <div
                    role="status"
                    data-harbour-watch-log="banner"
                    className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-ink-200/80 bg-ink-50/60 px-3.5 py-2.5 dark:border-ink-800 dark:bg-ink-900/45"
                  >
                    <p className="min-w-0 text-xs leading-relaxed text-ink-600 sm:text-[13px] dark:text-ink-300">
                      {watchLog.line}
                    </p>
                    {watchLog.critters.length > 0 && <HarbourWatchCritterRow watchLog={watchLog} size="tiny" />}
                  </div>
                )}
                <div className="space-y-5">
                  {dayGroups?.map((group) => (
                    <section key={group.key} aria-label={group.label} data-activity-day={group.label}>
                      <h2 className="px-1 pb-2 text-[13px] font-semibold text-ink-700 select-none dark:text-ink-300">
                        {group.label}
                      </h2>
                      <ul className="divide-y divide-ink-200/70 overflow-hidden rounded-lg border border-ink-200/90 bg-white shadow-xs dark:divide-ink-800/80 dark:border-ink-800 dark:bg-ink-950/55">
                        {group.rows.map((row) => (
                          <ActivityRow
                            key={row.id}
                            row={row}
                            onRegisterRow={registerRow}
                            onOpenTask={openTaskFromList}
                          />
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
                {activity.hasNextPage && (
                  <div className="flex justify-center py-5">
                    <button
                      type="button"
                      className={OUTLINE_BUTTON}
                      disabled={activity.isFetchingNextPage}
                      onClick={() => void activity.fetchNextPage()}
                    >
                      {activity.isFetchingNextPage ? "Loading…" : "Load older activity"}
                    </button>
                  </div>
                )}
              </>
            )}
            {rows === undefined && activity.error !== null && (
              <div className="px-2 pt-2">
                <button type="button" className={PRIMARY_BUTTON} onClick={() => void activity.refetch()}>
                  Try again
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      {openTaskRef !== undefined && (
        <LazyTaskPaneSlot
          key={openTaskRef}
          taskRef={openTaskRef}
          backHref={baseHash}
          backLabel="Back to Activity"
          maximized={maximized}
          hidden={debugTarget !== undefined}
          onOpenTask={(nextRef) => openTaskFromList(nextRef)}
          onDebug={onDebugWorkroom}
          debugMessageId={debugTarget?.messageId}
          onToggleMaximize={() => setMaximized((current) => !current)}
          onClose={closeTaskPane}
        />
      )}
      {debugTarget !== undefined && (
        <LazyMessageTracePaneSlot
          key={debugTarget.messageId}
          target={debugTarget}
          maximized={maximized}
          onToggleMaximize={() => setMaximized((current) => !current)}
          onClose={closeDebugPane}
        />
      )}
    </div>
  );
}
