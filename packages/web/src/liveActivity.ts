/** Combine the current work with the paginated history without reading any conversation. */
import type { DocDto, InboxEntry, InboxResponse, QueuedWakeDto } from "@pier/shared/protocol";

import {
  activeRunsByConversationId,
  activityWithRequests,
  describeActivityRow,
  flattenActivityPages,
  matchesLiveGroup,
  type ActivityChip,
  type ActivityKindFilter,
  type ActivityRowView,
} from "./activityFeed.ts";
import { describeRequest } from "./activityRequests.ts";
import { WAKE_WAIT_LABEL } from "./runs/activity.ts";
import { arrangeBoard, LIVE_GROUPS, type BoardSources, type TaskCard } from "./tasks/board.ts";
import { prLabel, returnLabel, waitAge } from "./tasks/liveLabels.ts";

type Work = Omit<BoardSources, "closed" | "me"> & { readonly me: string };

interface ActivitySources {
  readonly pages: readonly InboxResponse[];
  readonly work: Work;
  readonly docs?: readonly DocDto[] | undefined;
  readonly unreadDocs?: readonly InboxEntry[] | undefined;
  readonly openTaskRef?: string | undefined;
  readonly now: number;
  readonly zone: string;
}

const queuedChip = (wake: Pick<QueuedWakeDto, "reason" | "agent_handle">): ActivityChip => ({
  label: `@${wake.agent_handle} · ${WAKE_WAIT_LABEL[wake.reason]}`,
  tone: "sea",
});

function taskChips(card: TaskCard, row: ActivityRowView, now: number, zone: string): ActivityChip[] {
  const { task, queued, heldUpBy, scheduledWakes, unattended } = card;
  const chips = task.status === "waiting" ? [...row.chips] : [];
  const age = waitAge(task, now);
  if (age && chips[0]) chips[0] = { ...chips[0], label: `${chips[0].label} · ${age}` };
  if (heldUpBy.length) chips.push({ label: `Needs ${heldUpBy.join(", ")} first`, tone: "sea" });
  if (queued) chips.push(queuedChip(queued));
  const wake = scheduledWakes[0];
  if (wake) {
    const who = wake.agent_handle !== task.assignee ? `@${wake.agent_handle} · ` : "";
    chips.push({ label: who + returnLabel(wake, now, zone), tone: "sea", title: wake.reason });
  }
  const prs = prLabel(task.watched_prs, now);
  if (prs) chips.push({ ...prs, tone: "sea" });
  if (unattended) chips.push({ label: "No follow-up scheduled", tone: "amber" });
  if (!card.working && task.assignee && task.assignee !== queued?.agent_handle) {
    chips.push({ label: `@${task.assignee}`, tone: "neutral" });
  }
  return chips;
}

export function buildActivityRows({ pages, work, docs, unreadDocs, openTaskRef, now, zone }: ActivitySources): ActivityRowView[] {
  const history = activityWithRequests(flattenActivityPages(pages), work.open, work.me, work.inbox, unreadDocs);
  // A Task in the Task list stands as the Board shows it, even when a history page is older or newer (T-416):
  // the history adds only its preview, read state and time. A Task outside the list keeps what the history says.
  const open = new Map(work.open.map((task) => [task.workroom_conversation_id, task]));
  const entries = new Map(history.map((entry) => {
    const task = entry.conversation.kind === "task" ? open.get(entry.conversation.id) : undefined;
    return [entry.conversation.id, task ? { ...entry, task } : entry];
  }));
  const unread = new Map(work.inbox.map((entry) => [entry.conversation.id, entry]));
  const working = new Map(activeRunsByConversationId(work.runs ?? []));
  const queued = new Map<string, QueuedWakeDto>();
  const rows = new Map<string, ActivityRowView>();
  const describe = (entry: InboxEntry) => describeActivityRow(entry, {
    myHandle: work.me, workingByConversationId: working, openTaskRef, timeZone: zone,
  });

  // Start with the Board's order. Loading older pages fills in previews without moving a live row.
  for (const { id: group, cards } of arrangeBoard({ ...work, closed: [] })) {
    if (group === "closed" || group === "todo" || group === "in_progress") continue;
    for (const card of cards) {
      const { task } = card;
      const id = task.workroom_conversation_id;
      const loaded = entries.get(id);
      if (card.working && !working.has(id) && task.active_run) working.set(id, `@${task.active_run.agent_handle} is working`);
      const row = describe(loaded ?? {
        conversation: { id, kind: "task", name: null, target: task.ref },
        task, home: task.home?.target, private: task.home?.kind === "private",
        last_activity_at: task.updated_at, last_chat_at: null,
        unread: card.inbox?.unread ?? 0, unread_capped: card.inbox?.unread_capped ?? false, mentioned: card.inbox?.mentioned ?? false,
      });
      const request = group === "requests" ? describeRequest(task, work.me, now) : undefined;
      rows.set(id, { ...row, group, request, chips: taskChips(card, row, now, zone) });
    }
  }

  // A Run can be in an already-read thread or Doc, or outside the viewer's followed history.
  // Hidden conversations have no target. An idle process alone contributes nothing.
  for (const item of [...(work.runs ?? []), ...(work.queued ?? [])]) {
    const conversation = item.conversation;
    if (!conversation || ("status" in item && item.status === "idle")) continue;
    const { id, kind } = conversation;
    if ("reason" in item && !working.has(id) && !queued.has(id)) queued.set(id, item);
    if (rows.has(id) || entries.has(id)) continue;
    const badge = unread.get(id);
    const doc = kind === "doc" ? docs?.find((candidate) => candidate.conversation_id === id) : undefined;
    entries.set(id, {
      conversation, last_chat_at: null, unread: 0, unread_capped: false, mentioned: false,
      ...badge,
      ...(doc && !badge?.doc ? { doc: { ...doc, needs_me: false }, home: doc.home?.target, private: doc.home?.kind === "private" } : {}),
    });
  }
  for (const [id, entry] of entries) {
    if (rows.has(id)) continue;
    const row = describe(entry);
    const wake = queued.get(id);
    rows.set(id, wake ? {
      ...row, group: row.needsMyAction ? "requests" : "waiting", chips: [...row.chips, queuedChip(wake)],
    } : row);
  }
  return [...rows.values()];
}

/** Count conversations, including a running check-in even if its row belongs to a question. */
export function activityOverview(rows: readonly ActivityRowView[], kind: ActivityKindFilter) {
  const scoped = kind === "all" ? rows : rows.filter((row) => row.kind === kind);
  return LIVE_GROUPS.map((group) => ({
    ...group, count: scoped.filter((row) => matchesLiveGroup(row, group.id)).length,
  }));
}
