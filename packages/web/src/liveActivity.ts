/** Combine the current work with the paginated history without reading any conversation. */
import type { InboxEntry, InboxResponse, QueuedWakeDto } from "@pier/shared/protocol";

import {
  activeRunsByConversationId,
  activityWithRequests,
  describeActivityRow,
  flattenActivityPages,
  type ActivityChip,
  type ActivityKindFilter,
  type ActivityRowView,
} from "./activityFeed.ts";
import { describeRequest } from "./activityRequests.ts";
import { WAKE_WAIT_LABEL } from "./runs/activity.ts";
import { arrangeBoard, type BoardSources, type TaskCard } from "./tasks/board.ts";
import { prLabel, returnLabel, waitAge } from "./tasks/liveLabels.ts";

type Work = Omit<BoardSources, "closed" | "me"> & { readonly me: string };

interface ActivitySources {
  readonly pages: readonly InboxResponse[];
  readonly work: Work;
  readonly unreadDocs?: readonly InboxEntry[] | undefined;
  readonly openTaskRef?: string | undefined;
  /** The conversation open beside the list (a Task's reference, a thread's target): its row stays while it is open. */
  readonly selected?: string | undefined;
  readonly now: number;
  readonly zone: string;
}

const queuedChip = (wake: Pick<QueuedWakeDto, "reason" | "agent_handle">): ActivityChip => ({
  label: `@${wake.agent_handle} · ${WAKE_WAIT_LABEL[wake.reason]}`,
  tone: "sea",
});

function taskChips(card: TaskCard, row: ActivityRowView, now: number, zone: string): ActivityChip[] {
  const { task, queued, heldUpBy, scheduledWakes, unattended } = card;
  // A Task's status shows as a chip now that no group names it; in progress goes without saying.
  const chips = task.status === "in_progress" ? [] : [...row.chips];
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

export function buildActivityRows({ pages, work, unreadDocs, openTaskRef, selected, now, zone }: ActivitySources): ActivityRowView[] {
  const history = activityWithRequests(flattenActivityPages(pages), work.open, work.me, work.inbox, unreadDocs);
  // A Task in the Task list stands as the Board shows it, even when a history page is older or newer (T-416):
  // the history adds only its preview, read state and time. A Task outside the list keeps what the history says.
  const open = new Map(work.open.map((task) => [task.workroom_conversation_id, task]));
  const entries = new Map(history.map((entry) => {
    const task = entry.conversation.kind === "task" ? open.get(entry.conversation.id) : undefined;
    return [entry.conversation.id, task ? { ...entry, task } : entry];
  }));
  const working = new Map(activeRunsByConversationId(work.runs ?? []));
  const queued = new Map<string, QueuedWakeDto>();
  const rows = new Map<string, ActivityRowView>();
  const describe = (entry: InboxEntry) => describeActivityRow(entry, {
    myHandle: work.me, workingByConversationId: working, openTaskRef, timeZone: zone,
  });

  // The Board's cards lend a Task its live chips. Only a request is listed whatever its read state; any other
  // Task comes in through the history, or by being unread when it is older than the loaded pages (T-547). One
  // still open beside the list stays, so answering an old request does not pull its row out from under the reader.
  for (const { id: group, cards } of arrangeBoard({ ...work, closed: [] })) {
    if (group === "closed") continue;
    for (const card of cards) {
      const { task } = card;
      const id = task.workroom_conversation_id;
      const loaded = entries.get(id);
      const beside = task.ref.toUpperCase() === selected?.toUpperCase();
      if (group !== "requests" && !loaded && !card.inbox?.unread && !beside) continue;
      if (card.working && !working.has(id) && task.active_run) working.set(id, `@${task.active_run.agent_handle} is working`);
      const row = describe(loaded ?? {
        conversation: { id, kind: "task", name: null, target: task.ref },
        task, home: task.home?.target, private: task.home?.kind === "private",
        last_activity_at: task.updated_at, last_chat_at: null,
        unread: card.inbox?.unread ?? 0, unread_capped: card.inbox?.unread_capped ?? false, mentioned: card.inbox?.mentioned ?? false,
      });
      const request = group === "requests" ? describeRequest(task, work.me, now) : undefined;
      rows.set(id, { ...row, group: group === "requests" ? group : undefined, request, chips: taskChips(card, row, now, zone) });
    }
  }

  // A queued wake marks the row it belongs to. A Run or wake alone adds no row: Activity lists what is new.
  for (const wake of work.queued ?? []) {
    const id = wake.conversation?.id;
    if (id !== undefined && !working.has(id) && !queued.has(id)) queued.set(id, wake);
  }
  for (const [id, entry] of entries) {
    if (rows.has(id)) continue;
    const row = describe(entry);
    const wake = queued.get(id);
    rows.set(id, wake ? { ...row, chips: [...row.chips, queuedChip(wake)] } : row);
  }
  return [...rows.values()];
}

/** How many wait on the reader within the selected type. */
export function countRequests(rows: readonly ActivityRowView[], kind: ActivityKindFilter): number {
  return rows.filter((row) => row.group === "requests" && (kind === "all" || row.kind === kind)).length;
}
