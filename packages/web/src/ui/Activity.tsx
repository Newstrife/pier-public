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
  activityStepForKey,
  buildHarbourWatchLog,
  DEFAULT_ACTIVITY_FILTER,
  describeActivityHeaderSummary,
  describeEmptyActivityFilter,
  filterActivityRows,
  groupActivityRows,
  isDefaultActivityFilter,
  stepActivityTarget,
  summarizeActivityRows,
  type ActivityFilter,
  type ActivityKindFilter,
  type HarbourWatchLog,
} from "../activityFeed.ts";
import { activityOverview, buildActivityRows } from "../liveActivity.ts";
import { useLiveWork } from "./useLiveWork.ts";
import { isEditableTarget, isImeComposing } from "../keyboard.ts";
import { ACTIVITY_HASH, hashForActivity, INBOX_HASH, navigateHash } from "../routes.ts";
import {
  Avatar,
  BackLink,
  HEADER,
  OUTLINE_BUTTON,
  PRIMARY_BUTTON,
} from "./bits.tsx";
import { ActivityRow } from "./ActivityRow.tsx";
import { LazyMessageTracePaneSlot, LazyTaskPaneSlot } from "./LazyPanels.tsx";
import type { MessageTraceTarget } from "./MessageTracePane.tsx";
import { messageOf, useActivity, useDisplayTimeZone, useDocInbox, useDocs, useNow } from "./session.ts";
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

const MAX_AVATARS = 4;

function WorkingAgents({ log }: { readonly log: HarbourWatchLog }) {
  const overflow = log.atWorkCount - MAX_AVATARS;
  return (
    <ul aria-label="Agents at work" data-harbour-watch-log="banner" className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
      {log.critters.filter((agent) => agent.state === "at_work").map((agent) => (
        <li
          key={agent.handle}
          title={agent.label}
          data-watch-critter={agent.handle}
          data-watch-state={agent.state}
          className="relative inline-flex rounded-md ring-1 ring-ink-100 dark:ring-ink-800"
        >
          <Avatar handle={agent.handle} agent size="tiny" seed={agent.avatarSeed} />
          <span aria-hidden className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-working ring-2 ring-white dark:ring-ink-950" />
          <span className="sr-only">{agent.label}</span>
        </li>
      ))}
      {overflow > 0 && <li className="pl-2 text-xs text-ink-500 tabular-nums">+{overflow}</li>}
    </ul>
  );
}

/**
 * Live work comes first. Only the remaining history is grouped by calendar day.
 */
export function Activity({ taskRef }: ActivityProps) {
  const activity = useActivity();
  const { sources, actors: actorsQuery, runs: runsQuery, open, wakes } = useLiveWork();
  const docs = useDocs().data?.docs;
  const [backlogOpen, setBacklogOpen] = useState(false);
  const checkOlderDocs = activity.hasNextPage && (activity.data?.pages[0]?.docs?.needs_me ?? 0) > 0;
  const unreadDocs = useDocInbox(checkOlderDocs).data;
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

  const listRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    listRef.current?.scrollTo(0, 0);
  }, [filter]);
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
  const rows = useMemo(
    () => buildActivityRows({
      pages: activity.data?.pages ?? [], work: sources, docs,
      unreadDocs: checkOlderDocs ? unreadDocs?.entries : undefined,
      openTaskRef, now: nowMs, zone: displayTimeZone,
    }),
    [activity.data, sources, docs, checkOlderDocs, unreadDocs, openTaskRef, nowMs, displayTimeZone],
  );
  const overview = activityOverview(rows, filter.kind);
  const incomplete = open.isError || runsQuery.isError || wakes.isError || actorsQuery.isError || open.data?.truncated === true;
  const ready = open.data !== undefined && sources.runs !== undefined && sources.wakes !== undefined && sources.agents !== undefined;
  const selectedBacklog = rows.some((row) => row.group === "backlog" && row.selected);
  useLayoutEffect(() => {
    if (selectedBacklog) setBacklogOpen(true);
  }, [selectedBacklog, openTaskRef]);
  const showBacklog = backlogOpen || filter.onlyAttention;
  const latestPage = activity.data?.pages[activity.data.pages.length - 1];
  const headerSummary = useMemo(
    () =>
      activity.data === undefined
        ? undefined
        : describeActivityHeaderSummary(rows, {
            inboxSummary: latestPage,
            hasNextPage: activity.hasNextPage,
          }),
    [activity.data, activity.hasNextPage, latestPage, rows],
  );
  const watchLog = useMemo(
    () => actorsQuery.data && sources.runs
      ? buildHarbourWatchLog({ actors: actorsQuery.data.actors, runs: sources.runs, maxCritters: MAX_AVATARS })
      : undefined,
    [actorsQuery.data, sources.runs],
  );
  const scopedCounts = useMemo(
    () => summarizeActivityRows(rows, filter.kind),
    [rows, filter.kind],
  );
  const filteredRows = useMemo(
    () => filterActivityRows(rows, filter),
    [rows, filter],
  );
  const dayGroups = useMemo(
    () => groupActivityRows(filteredRows, new Date(nowMs), displayTimeZone),
    [filteredRows, nowMs, displayTimeZone],
  );
  const visibleTargets = useMemo(
    () => dayGroups.flatMap((group) => group.key === "backlog" && !showBacklog ? [] : group.rows.map((row) => row.target)),
    [dayGroups, showBacklog],
  );

  const openRowVisible = openTaskRef !== undefined && visibleTargets.includes(openTaskRef);
  useEffect(() => {
    if (!openRowVisible || openTaskRef === undefined) return;
    const primaryPane = primaryPaneRef.current;
    if (primaryPane === null || primaryPane.clientHeight === 0) return;
    rowElementsRef.current.get(openTaskRef)?.scrollIntoView({ block: "nearest" });
  }, [openTaskRef, openRowVisible]);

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
  const hasOlder = activity.hasNextPage && !filter.focus;
  const liveDots = { requests: "bg-signal-600 dark:bg-signal-300", running: "bg-working", waiting: "bg-sky-600", unattended: "bg-amber-700 dark:bg-amber-300" };

  return (
    <div ref={rootRef} className="relative flex min-h-0 flex-1 overflow-hidden">
      <div
        ref={primaryPaneRef}
        className={`min-h-0 min-w-0 flex-col overflow-hidden ${sidePaneMainClass(hasRightPane)}`}
      >
        <header className={HEADER}>
          <BackLink />
          <h1 className="font-serif text-lg leading-tight font-[680] tracking-[-0.025em]">Activity</h1>
          {headerSummary !== undefined && (
            <span className="min-w-0 truncate text-xs text-ink-500 tabular-nums dark:text-ink-400">{headerSummary}</span>
          )}
          {watchLog && watchLog.atWorkCount > 0 && <WorkingAgents log={watchLog} />}
        </header>

        <div ref={listRef} className="min-h-0 flex-1 scroll-pt-32 overflow-y-auto px-3 pb-4 sm:px-4">
          <div className="@container mx-auto w-full max-w-4xl">
            <div className="sticky top-0 z-10 mb-3 bg-ink-50 py-2.5 dark:bg-ink-900">
              <div role="group" aria-label="Filter live activity" className="mb-2.5 grid grid-cols-4 gap-1 rounded-lg border border-ink-200 bg-white p-1 shadow-2xs dark:border-ink-700 dark:bg-ink-950/60">
                {overview.map(({ id, title, count }) => (
                  <button
                    key={id}
                    type="button"
                    aria-label={`${title} (${ready ? count : "…"})`}
                    aria-pressed={filter.focus === id}
                    title={id === "running" ? "Counts conversations with active Runs, including Tasks still waiting for a reply." : undefined}
                    onClick={() => setFilter((current) => ({ ...current, onlyAttention: false, focus: current.focus === id ? undefined : id }))}
                    className="flex flex-col items-center justify-center gap-1 rounded-md px-0.5 py-1.5 text-[11px] font-medium leading-tight text-ink-600 transition-colors hover:bg-ink-100 aria-pressed:bg-ink-900 aria-pressed:text-white @[30rem]:flex-row-reverse @[30rem]:gap-2 @[30rem]:text-xs dark:text-ink-300 dark:hover:bg-ink-800 dark:aria-pressed:bg-ink-100 dark:aria-pressed:text-ink-900"
                  >
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold tabular-nums">
                      <span aria-hidden className={`size-2 rounded-full ${count > 0 ? liveDots[id] : "bg-ink-300 dark:bg-ink-700"}`} />
                      {ready ? count : "–"}
                    </span>
                    <span>{title}</span>
                  </button>
                ))}
              </div>
              {incomplete && <p role="status" className="mb-2 text-xs text-amber-700 dark:text-amber-300">Some live information is unavailable.</p>}
              <div className="flex flex-wrap items-center justify-between gap-1.5">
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
                            ? "bg-ink-900 text-white shadow-xs dark:bg-ink-100 dark:text-ink-900"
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
                  onClick={() => setFilter((current) => ({ ...current, focus: undefined, onlyAttention: !current.onlyAttention }))}
                  className={`inline-flex h-7 items-center justify-center gap-1.5 rounded-md px-2 sm:px-2.5 text-xs font-medium transition-colors ${
                    filter.onlyAttention
                      ? "bg-ink-900 text-white shadow-xs hover:bg-ink-800 dark:bg-ink-100 dark:text-ink-900 dark:hover:bg-white"
                      : "bg-white text-ink-700 shadow-2xs ring-1 ring-ink-200/90 hover:bg-ink-50 hover:text-ink-900 dark:bg-ink-800/70 dark:text-ink-200 dark:ring-ink-700 dark:hover:bg-ink-800 dark:hover:text-white"
                  }`}
                >
                  <span>Unread &amp; waiting</span>
                  {scopedCounts.attention > 0 && (
                    <span
                      className={`inline-flex min-w-4 items-center justify-center rounded px-1 text-center text-[11px] leading-4 font-semibold tabular-nums ${
                        filter.onlyAttention
                          ? "bg-white/20 text-white dark:bg-ink-900/15 dark:text-ink-900"
                          : scopedCounts.actionable > 0
                            ? "bg-signal-100 text-signal-900 dark:bg-signal-400/20 dark:text-signal-200"
                            : "bg-ink-200/90 text-ink-700 dark:bg-ink-700 dark:text-ink-100"
                      }`}
                    >
                      {scopedCounts.attention}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {activity.isError && (
              <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                {messageOf(activity.error)}
                <button type="button" className={PRIMARY_BUTTON} onClick={() => void activity.refetch()}>Try again</button>
              </div>
            )}
            {dayGroups.length === 0 && !activity.isError && (
              <div className="rounded-lg border border-dashed border-ink-200 px-4 py-10 text-center text-sm text-ink-500 dark:border-ink-800 dark:text-ink-400">
                {activity.isPending || (!ready && !incomplete) ? "Loading…" : describeEmptyActivityFilter(filter)}
                {hasActiveFilter && (
                  <div className="mt-3">
                    <button type="button" className={OUTLINE_BUTTON} onClick={() => setFilter(DEFAULT_ACTIVITY_FILTER)}>Show all activity</button>
                  </div>
                )}
              </div>
            )}
            <div className="space-y-4">
              {dayGroups.map((group) => (
                <section key={group.key} aria-label={group.label} data-activity-day={group.label}>
                  <h2 className="px-1 text-[13px] font-semibold text-ink-700 select-none dark:text-ink-300">
                    {group.key === "backlog" && !filter.onlyAttention ? (
                      <button
                        type="button"
                        aria-expanded={showBacklog}
                        className="flex w-full items-center gap-2 rounded-md py-1 text-left tabular-nums hover:text-ink-950 dark:hover:text-white"
                        onClick={() => setBacklogOpen(!showBacklog)}
                      >
                        <span aria-hidden>{showBacklog ? "▾" : "▸"}</span> Backlog {group.rows.length}
                      </button>
                    ) : group.label}
                  </h2>
                  {(group.key !== "backlog" || showBacklog) && (
                    <ul className="mt-1.5 divide-y divide-ink-200/70 overflow-hidden rounded-lg border border-ink-200/90 bg-white shadow-xs dark:divide-ink-800/80 dark:border-ink-800 dark:bg-ink-950/55">
                      {group.rows.map((row) => (
                        <ActivityRow key={row.id} row={row} onRegisterRow={registerRow} onOpenTask={openTaskFromList} />
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>
            {hasOlder && (
              <div className="flex justify-center py-5">
                <button type="button" className={OUTLINE_BUTTON} disabled={activity.isFetchingNextPage} onClick={() => void activity.fetchNextPage()}>
                  {activity.isFetchingNextPage ? "Loading…" : "Load older activity"}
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
