/**
 * How Manage → Agents lists its rows: who is at work first, and each wait said once however many conversations wait
 * for the same reason (T-717).
 */

import type { ConversationDto } from "@pier/shared/protocol";

import type { ManagedAgentQueuedSummary, ManagedAgentView } from "./manageView.ts";

/** Working, then waiting, then needing a hand, then the rest. */
function rank(view: ManagedAgentView): number {
  if (view.working !== null) return 0;
  if (view.queued.length > 0 && !view.needsAttention) return 1;
  if (view.needsAttention) return 2;
  return 3;
}

/**
 * The rows in the order to show them: agents at work at the top, each group by handle. With `held`, the handles in
 * the order shown when a row was opened, rows keep that order, so a row being read or edited does not move under the
 * pointer when an agent starts or stops; agents not in it follow, in the usual order.
 */
export function orderAgentViews<V extends ManagedAgentView>(views: readonly V[], held: readonly string[] | null = null): readonly V[] {
  const usual = views.toSorted((a, b) => rank(a) - rank(b) || a.agent.handle.localeCompare(b.agent.handle));
  if (held === null) return usual;
  const place = new Map(held.map((handle, index) => [handle, index]));
  const kept = usual.filter((view) => place.has(view.agent.handle));
  kept.sort((a, b) => (place.get(a.agent.handle) ?? 0) - (place.get(b.agent.handle) ?? 0));
  return [...kept, ...usual.filter((view) => !place.has(view.agent.handle))];
}

export interface QueuedWaitGroup {
  readonly label: string;
  /** The conversations that wait for this reason, oldest first, each once. */
  readonly conversations: readonly ConversationDto[];
}

/** An agent's waits, one per reason, in the order the first of each began. */
export function groupQueuedWaits(queued: readonly ManagedAgentQueuedSummary[]): readonly QueuedWaitGroup[] {
  const groups = new Map<string, ConversationDto[]>();
  for (const wake of queued) {
    const conversations = groups.get(wake.label) ?? [];
    if (wake.conversation !== null && !conversations.some((c) => c.id === wake.conversation?.id)) conversations.push(wake.conversation);
    groups.set(wake.label, conversations);
  }
  return [...groups].map(([label, conversations]) => ({ label, conversations }));
}
