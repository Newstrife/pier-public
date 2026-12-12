/**
 * Pure presentation, filtering, temporal day-grouping, and keyboard-stepping logic
 * for the `Activity` screen (`#/activity` / `#/inbox`), formatting participated
 * threads, Tasks, and Docs in reverse-chronological order while grading unread
 * updates and items waiting on the signed-in person.
 */

import {
  isRunAtWork,
  summarizeThreadTopic,
  type ActorDto,
  type InboxEntry,
  type InboxLastMessage,
  type InboxResponse,
  type InboxTaskSummary,
  type RunDto,
  type TaskDto,
} from "@pier/shared/protocol";

import type { ActivityRequest } from "./activityRequests.ts";
import { hasActivityAttention } from "./messages/inboxSummary.ts";
import { hashForConversation, hashForDoc, hashForTarget } from "./routes.ts";
import { LIVE_GROUPS, statusLabel, waitsOnMe as waitsForViewer, type LiveGroup } from "./tasks/board.ts";
import { waitLabel } from "./tasks/liveLabels.ts";
import { calendarDayKey, formatDayDivider, formatHourMinute } from "./time.ts";

export const ACTIVITY_PAGE_SIZE = 100;
export const MAX_WATCH_LOG_CRITTERS = 20;
const MAX_WAITING_PREVIEW_CHARS = 100;

export type ActivityKind = "thread" | "task" | "doc" | "chat";
export type ActivityKindFilter = "all" | Exclude<ActivityKind, "chat">;
export type ActivityChipTone = "signal" | "neutral" | "sea" | "amber" | "emerald";

export interface ActivityChip {
  readonly label: string;
  readonly tone: ActivityChipTone;
  readonly title?: string | undefined;
}

export interface ActivityFilter {
  readonly kind: ActivityKindFilter;
  readonly onlyAttention: boolean;
  readonly focus?: LiveGroup | undefined;
}

export const DEFAULT_ACTIVITY_FILTER: ActivityFilter = {
  kind: "all",
  onlyAttention: false,
};

export function isDefaultActivityFilter(filter: ActivityFilter): boolean {
  return filter.kind === "all" && !filter.onlyAttention && filter.focus === undefined;
}

export interface ActivityRowView {
  readonly request?: ActivityRequest | undefined;
  readonly group?: LiveGroup | "backlog" | undefined;
  readonly id: string;
  readonly kind: ActivityKind;
  readonly target: string;
  readonly href: string;
  readonly ref?: string | undefined;
  readonly title: string;
  readonly fullTitle: string;
  readonly locator?: string | undefined;
  readonly isPrivate: boolean;
  readonly chips: readonly ActivityChip[];
  readonly versionLabel?: string | undefined;
  readonly preview?: string | undefined;
  /** Optional speaker prefix (such as `@pick:` or `Pier server`) for typographic contrast in `preview`. */
  readonly previewSender?: string | undefined;
  /** Message body following `previewSender`, or the full `preview` when unattributed. */
  readonly previewBody?: string | undefined;
  readonly timestamp: string | null;
  /** Concise `HH:mm` clock time shown inside a dated calendar-day section. */
  readonly timeLabel?: string | undefined;
  readonly workingLabel?: string | undefined;
  readonly unread?:
    | {
        readonly count: number;
        readonly capped: boolean;
        readonly mentioned: boolean;
      }
    | undefined;
  readonly waitsOnMe: boolean;
  readonly needsMyAction: boolean;
  readonly highlighted: boolean;
  readonly selected: boolean;
}

export interface ActivityDayGroup {
  readonly key: string;
  readonly label: string;
  readonly rows: readonly ActivityRowView[];
}

export interface ActivitySummaryCounts {
  readonly total: number;
  readonly attention: number;
  readonly actionable: number;
}

/**
 * Concatenates paginated `GET /api/inbox?include_read=true` responses while keeping
 * only `thread`, `task`, and `doc` entries and deduplicating across page boundaries
 * by immutable `conversation.id`.
 */
export function flattenActivityPages(pages: readonly InboxResponse[]): readonly InboxEntry[] {
  const seen = new Set<string>();
  const result: InboxEntry[] = [];
  for (const page of pages) {
    for (const entry of page.entries) {
      const kind = entry.conversation.kind;
      if (kind !== "thread" && kind !== "task" && kind !== "doc") continue;
      if (seen.has(entry.conversation.id)) continue;
      seen.add(entry.conversation.id);
      result.push(entry);
    }
  }
  return result;
}

/**
 * A request can be older than every loaded page. Only fill gaps, so a loaded workroom keeps its real
 * unread counts, mention and latest message, even if a refresh of the waiting list is still in flight.
 */
export function activityWithRequests(
  entries: readonly InboxEntry[],
  waiting: readonly (InboxTaskSummary & Pick<TaskDto, "ref" | "workroom_conversation_id" | "waiting_since" | "updated_at" | "home">)[],
  myHandle: string,
  inbox: readonly InboxEntry[] = [],
  unreadDocs: readonly InboxEntry[] = [],
): readonly InboxEntry[] {
  const unread = new Map(inbox.map((entry) => [entry.conversation.id, entry]));
  const seen = new Set(entries.map((entry) => entry.conversation.id));
  const extra: InboxEntry[] = [];
  for (const task of waiting) {
    const id = task.workroom_conversation_id;
    if (seen.has(id) || !waitsForViewer(task, myHandle)) continue;
    seen.add(id);
    const badge = unread.get(id);
    extra.push({
      conversation: { id, kind: "task", name: null, target: task.ref },
      task,
      home: task.home?.target,
      private: task.home?.kind === "private",
      last_activity_at: task.waiting_since ?? task.updated_at,
      last_chat_at: null,
      // The Task query has no read state. Only show a badge when the inbox reports one.
      unread: badge?.unread ?? 0,
      unread_capped: badge?.unread_capped ?? false,
      mentioned: badge?.mentioned ?? false,
    });
  }
  for (const doc of unreadDocs) {
    if (!doc.doc?.needs_me || seen.has(doc.conversation.id)) continue;
    seen.add(doc.conversation.id);
    extra.push(doc);
  }
  return [...entries, ...extra];
}

/** Running is a cross-section. A question being checked on still belongs to its original group. */
export function matchesLiveGroup(row: ActivityRowView, group: LiveGroup): boolean {
  return group === "running" ? row.workingLabel !== undefined : row.group === group;
}

/** Leave undated Tasks behind timed ones and Docs last. An edit time is not the age of a review. */
function requestStart(row: ActivityRowView): number {
  if (row.kind === "doc") return Number.MAX_SAFE_INTEGER;
  const at = Date.parse(row.request?.since ?? "");
  return Number.isFinite(at) ? at : Number.MAX_SAFE_INTEGER - 1;
}

/** Each row has just one home. This order also drives keyboard navigation. */
export function groupActivityRows(rows: readonly ActivityRowView[], now: Date, timeZone?: string): readonly ActivityDayGroup[] {
  const groups: ActivityDayGroup[] = [];
  for (const { id, title } of [...LIVE_GROUPS, { id: "backlog", title: "Backlog" }]) {
    const members = rows.filter((row) => row.group === id);
    if (id === "requests") members.sort((a, b) => requestStart(a) - requestStart(b));
    if (members.length > 0) groups.push({ key: id, label: title, rows: members });
  }
  return [...groups, ...groupActivityRowsByDay(rows.filter((row) => row.group === undefined), now, timeZone)];
}

/**
 * Maps `conversation.id` to an accessible live-work description for `starting` / `running` Runs.
 */
export function activeRunsByConversationId(runs: readonly RunDto[]): ReadonlyMap<string, string> {
  const handlesById = new Map<string, string[]>();
  for (const run of runs) {
    if (!isRunAtWork(run.status) || run.conversation === null) continue;
    const list = handlesById.get(run.conversation.id) ?? [];
    if (!list.includes(run.agent_handle)) list.push(run.agent_handle);
    handlesById.set(run.conversation.id, list);
  }
  const result = new Map<string, string>();
  for (const [id, handles] of handlesById) {
    result.set(id, `${handles.map((handle) => `@${handle}`).join(", ")} ${handles.length === 1 ? "is" : "are"} working`);
  }
  return result;
}

interface FormattedPreview {
  readonly preview: string;
  readonly previewSender?: string | undefined;
  readonly previewBody: string;
}

function formatLastMessage(lastMessage: InboxLastMessage | undefined): FormattedPreview | undefined {
  if (lastMessage === undefined) return undefined;
  const text = lastMessage.text.trim();
  if (text === "") return undefined;
  if (lastMessage.kind === "projection") {
    return { preview: text, previewBody: text };
  }
  const sender = lastMessage.by_server === true ? "Pier server" : `@${lastMessage.sender_handle}`;
  if (lastMessage.kind === "event") {
    return {
      preview: `${sender} ${text}`,
      previewSender: sender,
      previewBody: text,
    };
  }
  const senderPrefix = `${sender}:`;
  return {
    preview: `${senderPrefix} ${text}`,
    previewSender: senderPrefix,
    previewBody: text,
  };
}

function formatRowTimeLabel(timestamp: string | null, timeZone?: string): string | undefined {
  if (timestamp === null) return undefined;
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return formatHourMinute(timestamp, timeZone);
}

export interface DescribeActivityRowOptions {
  readonly myHandle: string;
  readonly workingByConversationId: ReadonlyMap<string, string>;
  readonly openTaskRef?: string | undefined;
  readonly timeZone?: string | undefined;
}

/** Formats one `InboxEntry` (`thread`, `task`, or `doc`) for the `Activity` list. */
export function describeActivityRow(entry: InboxEntry, options: DescribeActivityRowOptions): ActivityRowView {
  const { conversation } = entry;
  const kind: ActivityKind =
    conversation.kind === "task" || conversation.kind === "doc" || conversation.kind === "thread" ? conversation.kind : "chat";
  const target = conversation.target;
  const selected =
    kind === "task" && options.openTaskRef !== undefined && target.toUpperCase() === options.openTaskRef.toUpperCase();
  const unread =
    selected || entry.unread <= 0
      ? undefined
      : {
          count: entry.unread,
          capped: entry.unread_capped,
          mentioned: entry.mentioned,
        };
  const workingLabel = options.workingByConversationId.get(conversation.id);
  const timestamp = entry.last_activity_at ?? entry.last_chat_at;
  const timeLabel = formatRowTimeLabel(timestamp, options.timeZone);
  const isPrivate = entry.private === true;

  if (kind === "thread" || kind === "chat") {
    const topic = entry.topic?.trim();
    const hasTopic = topic !== undefined && topic !== "";
    const shortTarget = target.startsWith("#") ? target.slice(1) : target;
    const title = hasTopic ? topic : shortTarget;
    const fullTitle = hasTopic ? `${target} — ${topic}` : target;
    const formatted = formatLastMessage(entry.last_message);
    const highlighted = unread !== undefined;
    return {
      id: conversation.id,
      kind,
      group: workingLabel ? "running" : undefined,
      target,
      href: hashForTarget(target),
      title,
      fullTitle,
      locator: hasTopic ? target : undefined,
      isPrivate,
      chips: [],
      preview: formatted?.preview,
      previewSender: formatted?.previewSender,
      previewBody: formatted?.previewBody,
      timestamp,
      timeLabel,
      workingLabel,
      unread,
      waitsOnMe: false,
      needsMyAction: false,
      highlighted,
      selected: false,
    };
  }

  if (kind === "task") {
    const task = entry.task;
    const title = task?.title ?? target;
    const waitsOnMe = task !== undefined && waitsForViewer(task, options.myHandle);
    const chips: ActivityChip[] = [];
    if (task?.status === "waiting") chips.push({ label: waitLabel(task, waitsOnMe), tone: waitsOnMe ? "signal" : "sea" });
    else if (task && task.status !== "in_progress") chips.push({ label: statusLabel(task), tone: task.status === "done" ? "emerald" : "neutral" });
    const waitingPreview =
      task?.status === "waiting" && task.waiting_note !== null
        ? summarizeThreadTopic(task.waiting_note, MAX_WAITING_PREVIEW_CHARS)
        : undefined;
    const formatted =
      waitingPreview !== undefined && waitingPreview !== ""
        ? { preview: waitingPreview, previewBody: waitingPreview }
        : formatLastMessage(entry.last_message);
    const needsMyAction = waitsOnMe;
    const highlighted = unread !== undefined || needsMyAction;
    return {
      id: conversation.id,
      kind: "task",
      group: waitsOnMe ? "requests" : task?.status === "waiting" ? "waiting" : workingLabel ? "running" : task?.status === "backlog" ? "backlog" : undefined,
      target,
      href: hashForConversation(conversation),
      ref: target,
      title,
      fullTitle: `${target} — ${title}`,
      locator: entry.home ?? undefined,
      isPrivate,
      chips,
      preview: formatted?.preview,
      previewSender: formatted?.previewSender,
      previewBody: formatted?.previewBody,
      timestamp,
      timeLabel,
      workingLabel,
      unread,
      waitsOnMe,
      needsMyAction,
      highlighted,
      selected,
    };
  }

  const doc = entry.doc;
  const title = doc?.title ?? target;
  const chips: ActivityChip[] = [];
  if (doc !== undefined) {
    if (doc.status !== "working" || (!doc.needs_me && !workingLabel)) {
      const statusTone: ActivityChipTone =
        doc.status === "working" ? "sea" : doc.status === "settled" ? "emerald" : "neutral";
      chips.push({ label: doc.status, tone: statusTone });
    }
    if (doc.needs_me) {
      chips.push({ label: "Comment for you", tone: "signal" });
    }
  }
  const formatted = formatLastMessage(entry.last_message);
  const needsMyAction = doc?.needs_me === true;
  const highlighted = unread !== undefined || needsMyAction;
  return {
    id: conversation.id,
    kind: "doc",
    group: needsMyAction ? "requests" : workingLabel ? "running" : undefined,
    target,
    href: hashForDoc(target),
    ref: target,
    title,
    fullTitle: `${target} — ${title}`,
    locator: entry.home ?? undefined,
    isPrivate,
    chips,
    versionLabel: doc === undefined ? undefined : `v${doc.version}`,
    preview: formatted?.preview,
    previewSender: formatted?.previewSender,
    previewBody: formatted?.previewBody,
    timestamp,
    timeLabel,
    workingLabel,
    unread,
    waitsOnMe: false,
    needsMyAction,
    highlighted,
    selected: false,
  };
}

/**
 * True when `row` passes `filter`. A Task currently open in `TaskPane` (`row.selected`)
 * stays visible under `onlyAttention` so opening an unread Task never yanks the active
 * row out from under the reader's focus.
 */
export function matchesActivityFilter(row: ActivityRowView, filter: ActivityFilter): boolean {
  if (filter.kind !== "all" && row.kind !== filter.kind) return false;
  if (filter.focus && !matchesLiveGroup(row, filter.focus)) return false;
  if (filter.onlyAttention && !row.highlighted && !row.selected) return false;
  return true;
}

export function filterActivityRows(
  rows: readonly ActivityRowView[],
  filter: ActivityFilter,
): readonly ActivityRowView[] {
  if (isDefaultActivityFilter(filter)) return rows;
  return rows.filter((row) => matchesActivityFilter(row, filter));
}

/** Count unread and actionable conversations once each within the selected type. */
export function summarizeActivityRows(
  rows: readonly ActivityRowView[],
  kindFilter: ActivityKindFilter = "all",
): ActivitySummaryCounts {
  let total = 0;
  let attention = 0;
  let actionable = 0;
  for (const row of rows) {
    if (kindFilter !== "all" && row.kind !== kindFilter) continue;
    total += 1;
    if (row.highlighted) attention += 1;
    if (row.needsMyAction) actionable += 1;
  }
  return { total, attention, actionable };
}

export interface ActivityHeaderSummaryOptions {
  /** The view passes its latest page; `entries` are read only when the server sent no `threads` summary. */
  readonly inboxSummary?: (Pick<InboxResponse, "board" | "docs" | "threads"> & Partial<Pick<InboxResponse, "entries">>) | undefined;
  readonly hasNextPage?: boolean | undefined;
}

/**
 * True when the signed-in reader has zero unread items and zero items waiting on their
 * action across loaded rows, and (when older pages exist) the server's uncapped inbox
 * summaries confirm nothing unread or actionable remains in older activity.
 */
export function isActivityCaughtUp(
  rows: readonly ActivityRowView[],
  options: ActivityHeaderSummaryOptions = {},
): boolean {
  const { attention } = summarizeActivityRows(rows, "all");
  if (attention > 0) return false;
  if (options.hasNextPage === true) {
    const summary = options.inboxSummary;
    const hasServerSummary =
      summary !== undefined &&
      (summary.board !== undefined || summary.docs !== undefined || summary.threads !== undefined);
    if (!hasServerSummary || hasActivityAttention(summary)) {
      return false;
    }
  }
  return true;
}

/**
 * Concise status line shown beside the `Activity` heading once entries have loaded.
 * When older pages remain unloaded (`hasNextPage`), consults the server's page-independent
 * `board` / `docs` / `threads` summaries before declaring the reader caught up.
 */
export function describeActivityHeaderSummary(
  rows: readonly ActivityRowView[],
  options: ActivityHeaderSummaryOptions = {},
): string | undefined {
  if (rows.length === 0) return undefined;
  const { attention, actionable } = summarizeActivityRows(rows, "all");
  if (attention > 0) {
    const unreadOnly = attention - actionable;
    if (actionable > 0 && unreadOnly > 0) {
      return `${actionable} waiting on you · ${unreadOnly} unread`;
    }
    if (actionable > 0) {
      return `${actionable} waiting on you`;
    }
    return `${unreadOnly} unread`;
  }
  if (!isActivityCaughtUp(rows, options)) {
    const summary = options.inboxSummary;
    const hasServerSummary =
      summary !== undefined &&
      (summary.board !== undefined || summary.docs !== undefined || summary.threads !== undefined);
    return hasServerSummary ? "Unread or waiting in older activity" : "Caught up in loaded activity";
  }
  return "All caught up";
}

export type HarbourCritterWatchState = "at_work" | "on_watch" | "asleep";

export interface HarbourWatchCritter {
  readonly handle: string;
  readonly avatarSeed: string | null;
  readonly state: HarbourCritterWatchState;
  /** Accessible label and hover tooltip describing the agent's current harbour watch state. */
  readonly label: string;
}

export interface HarbourWatchCounts {
  readonly atWorkCount: number;
  readonly onWatchCount: number;
  readonly asleepCount: number;
}

export interface HarbourWatchLog extends HarbourWatchCounts {
  /** Understated Inbox-Zero harbour watch log sentence derived from live workspace agents and Runs. */
  readonly line: string;
  readonly totalAgents: number;
  /** Workspace agent critters ordered `at_work` first, then `on_watch`, then `asleep`, up to `maxCritters`. */
  readonly critters: readonly HarbourWatchCritter[];
  /** Additional workspace agents omitted past `maxCritters`. */
  readonly overflowCount: number;
}

export interface BuildHarbourWatchLogOptions {
  readonly actors: readonly Pick<ActorDto, "handle" | "kind" | "avatar_seed">[];
  readonly runs: readonly Pick<RunDto, "agent_handle" | "status" | "conversation">[];
  readonly maxCritters?: number | undefined;
}

/**
 * Formats the single-sentence Inbox-Zero harbour watch log line from live agent counts:
 * - When any agent is actively running a turn: `Your watch is clear — 3 critters at work.`
 * - Otherwise, when all agents are standing watch (`idle`) or asleep: `All quiet on the pier — 12 critters asleep, 2 on watch.`
 */
export function formatHarbourWatchLine({ atWorkCount, onWatchCount, asleepCount }: HarbourWatchCounts): string {
  const total = atWorkCount + onWatchCount + asleepCount;
  if (total <= 0) {
    return "All quiet on the pier — nothing waiting on you.";
  }

  if (atWorkCount > 0) {
    const parts = [`${atWorkCount} ${atWorkCount === 1 ? "critter" : "critters"} at work`];
    if (onWatchCount > 0) parts.push(`${onWatchCount} on watch`);
    if (asleepCount > 0) parts.push(`${asleepCount} asleep`);
    return `Your watch is clear — ${parts.join(", ")}.`;
  }

  if (asleepCount > 0) {
    const parts = [`${asleepCount} ${asleepCount === 1 ? "critter" : "critters"} asleep`];
    if (onWatchCount > 0) parts.push(`${onWatchCount} on watch`);
    return `All quiet on the pier — ${parts.join(", ")}.`;
  }

  return `All quiet on the pier — ${onWatchCount} ${onWatchCount === 1 ? "critter" : "critters"} on watch.`;
}

const WATCH_STATE_RANK: Readonly<Record<HarbourCritterWatchState, number>> = {
  at_work: 0,
  on_watch: 1,
  asleep: 2,
};

/**
 * Derives the Inbox-Zero harbour watch log sentence and ordered pixel critter roster from
 * `GET /api/actors` and `GET /api/runs`, distinguishing agents actively running turns (`at_work`),
 * agents with warm between-turn processes (`on_watch`), and sleeping agents without a live Run (`asleep`).
 */
export function buildHarbourWatchLog({
  actors,
  runs,
  maxCritters = MAX_WATCH_LOG_CRITTERS,
}: BuildHarbourWatchLogOptions): HarbourWatchLog {
  const humanHandles = new Set<string>();
  const agentByHandle = new Map<string, { readonly handle: string; readonly avatarSeed: string | null }>();

  for (const actor of actors) {
    if (actor.kind === "human") {
      humanHandles.add(actor.handle);
      continue;
    }
    agentByHandle.set(actor.handle, {
      handle: actor.handle,
      avatarSeed: actor.avatar_seed ?? null,
    });
  }

  const runSummaryByHandle = new Map<
    string,
    {
      hasAtWork: boolean;
      hasIdle: boolean;
      readonly workTargets: string[];
      readonly watchTargets: string[];
    }
  >();

  for (const run of runs) {
    if (humanHandles.has(run.agent_handle)) continue;
    if (!agentByHandle.has(run.agent_handle)) {
      agentByHandle.set(run.agent_handle, { handle: run.agent_handle, avatarSeed: null });
    }
    let summary = runSummaryByHandle.get(run.agent_handle);
    if (summary === undefined) {
      summary = { hasAtWork: false, hasIdle: false, workTargets: [], watchTargets: [] };
      runSummaryByHandle.set(run.agent_handle, summary);
    }
    const target = run.conversation?.target;
    if (isRunAtWork(run.status)) {
      summary.hasAtWork = true;
      if (target !== undefined && !summary.workTargets.includes(target)) {
        summary.workTargets.push(target);
      }
    } else if (run.status === "idle") {
      summary.hasIdle = true;
      if (target !== undefined && !summary.watchTargets.includes(target)) {
        summary.watchTargets.push(target);
      }
    }
  }

  let atWorkCount = 0;
  let onWatchCount = 0;
  let asleepCount = 0;
  const allCritters: HarbourWatchCritter[] = [];

  for (const agent of agentByHandle.values()) {
    const summary = runSummaryByHandle.get(agent.handle);
    let state: HarbourCritterWatchState;
    let label: string;
    if (summary?.hasAtWork === true) {
      state = "at_work";
      atWorkCount += 1;
      label =
        summary.workTargets.length > 0
          ? `@${agent.handle} — at work in ${summary.workTargets.join(", ")}`
          : `@${agent.handle} — at work`;
    } else if (summary?.hasIdle === true) {
      state = "on_watch";
      onWatchCount += 1;
      label =
        summary.watchTargets.length > 0
          ? `@${agent.handle} — on watch in ${summary.watchTargets.join(", ")}`
          : `@${agent.handle} — on watch`;
    } else {
      state = "asleep";
      asleepCount += 1;
      label = `@${agent.handle} — asleep`;
    }
    allCritters.push({
      handle: agent.handle,
      avatarSeed: agent.avatarSeed,
      state,
      label,
    });
  }

  allCritters.sort((a, b) => {
    const rankDiff = WATCH_STATE_RANK[a.state] - WATCH_STATE_RANK[b.state];
    return rankDiff !== 0 ? rankDiff : a.handle.localeCompare(b.handle);
  });

  const cap = Math.max(0, Math.floor(maxCritters));
  const critters = allCritters.slice(0, cap);
  return {
    line: formatHarbourWatchLine({ atWorkCount, onWatchCount, asleepCount }),
    atWorkCount,
    onWatchCount,
    asleepCount,
    totalAgents: allCritters.length,
    critters,
    overflowCount: Math.max(0, allCritters.length - critters.length),
  };
}

/** Explains why no loaded rows match a non-default `ActivityFilter`. */
export function describeEmptyActivityFilter(filter: ActivityFilter): string {
  if (filter.focus) return "No activity matches this group.";
  if (filter.onlyAttention) {
    switch (filter.kind) {
      case "thread":
        return "No unread threads in loaded activity.";
      case "task":
        return "No unread or waiting Tasks in loaded activity.";
      case "doc":
        return "No unread Docs or open comments for you in loaded activity.";
      case "all":
        return "Nothing unread or waiting on you in loaded activity.";
    }
  }
  switch (filter.kind) {
    case "thread":
      return "No threads in loaded activity yet.";
    case "task":
      return "No Tasks in loaded activity yet.";
    case "doc":
      return "No Docs in loaded activity yet.";
    case "all":
      return "No activity yet.";
  }
}

function localDayKey(
  iso: string | null,
  timeZone?: string,
): { readonly dayKey: string; readonly validIso: string | null } {
  const key = calendarDayKey(iso, timeZone);
  if (key === null || iso === null) return { dayKey: "earlier", validIso: null };
  return { dayKey: key, validIso: iso };
}

/**
 * Partitions ordered `ActivityRowView` items into consecutive calendar-day sections
 * (`Today`, `Yesterday`, `Dec 6`, `Dec 6, 2025`, or `Earlier` when undated) in the
 * active display time zone without altering the server's reverse-chronological ordering.
 */
export function groupActivityRowsByDay(
  rows: readonly ActivityRowView[],
  now: Date = new Date(),
  timeZone?: string,
): readonly ActivityDayGroup[] {
  const groups: { dayKey: string; key: string; label: string; rows: ActivityRowView[] }[] = [];
  const keyOccurrences = new Map<string, number>();

  for (const row of rows) {
    const { dayKey, validIso } = localDayKey(row.timestamp, timeZone);
    const last = groups[groups.length - 1];
    if (last !== undefined && last.dayKey === dayKey) {
      last.rows.push(row);
      continue;
    }
    const occurrence = (keyOccurrences.get(dayKey) ?? 0) + 1;
    keyOccurrences.set(dayKey, occurrence);
    const key = occurrence === 1 ? dayKey : `${dayKey}#${occurrence}`;
    const label = validIso === null ? "Earlier" : formatDayDivider(validIso, now, timeZone);
    groups.push({ dayKey, key, label, rows: [row] });
  }

  return groups;
}

/** Maps vertical list navigation keys (`j` / `k` / `ArrowDown` / `ArrowUp`) to a row step delta. */
export function activityStepForKey(key: string): 1 | -1 | undefined {
  if (key === "ArrowDown" || key === "j" || key === "J") return 1;
  if (key === "ArrowUp" || key === "k" || key === "K") return -1;
  return undefined;
}

/**
 * Returns the next `target` to focus when stepping `delta` (`1` down, `-1` up)
 * through `targets`, clamping at the first and last visible rows.
 */
export function stepActivityTarget(
  targets: readonly string[],
  currentTarget: string | undefined,
  delta: 1 | -1,
): string | undefined {
  if (targets.length === 0) return undefined;
  if (currentTarget === undefined) {
    return delta === 1 ? targets[0] : targets[targets.length - 1];
  }
  const index = targets.indexOf(currentTarget);
  if (index === -1) {
    return delta === 1 ? targets[0] : targets[targets.length - 1];
  }
  const nextIndex = Math.max(0, Math.min(targets.length - 1, index + delta));
  return targets[nextIndex];
}
