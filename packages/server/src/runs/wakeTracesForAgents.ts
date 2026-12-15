/**
 * What an agent is shown of the wake records (T-408). The owner sees each record as it was written; an agent sees
 * only records of conversations it may see (none of a record with no conversation), and of each only what neither
 * crosses into a conversation it may not see nor carries anyone's words:
 *
 * - the Run a record names, with its numbers, only when the agent may see that Run's conversation: a record of a
 *   public channel may name the Run in a direct conversation that kept the agent busy;
 * - the messages a record answers only where the agent may see them: a Run stopped in one conversation answers
 *   the messages of the one that needed the agent;
 * - the reason as a code (`debugReportCode`), and of the detail only the fields picked by name below, each a flag,
 *   a count or a code. Words, such as why a Run failed or is tried again, never leave the server for an agent.
 */

import { and, eq, inArray } from "drizzle-orm";

import { AGENT_RUNTIMES, debugReportCode, RUNNER_PAUSE_BY, type WakeTraceDto } from "@pier/shared/protocol";

import { isRootOfConversation, root, visibleTo } from "../conversations/access.ts";
import type { DbPool } from "../db/client.ts";
import { conversations, messages, runs } from "../db/schema.ts";

/** What of a record's detail an agent is shown, by name, and what each must be to be shown. */
const FLAGS: ReadonlySet<string> = new Set(["resumed", "from_human", "starts_turn", "turn_in_flight", "urgent", "needs_agent", "delivered_through_assumed"]);
const COUNTS: ReadonlySet<string> = new Set(["wake_depth", "hop", "limit", "task_limit"]);
/** Who decided: a Run's end, or who paused its computer (`runner_paused`). */
const DECIDED_BY: ReadonlySet<string> = new Set(["server", "daemon", "runtime", "request", ...RUNNER_PAUSE_BY]);
const RUNTIMES: ReadonlySet<string> = new Set(AGENT_RUNTIMES);
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;

/** The fields of a record's detail an agent may be shown; anything else, or of another shape, is left out. */
export function agentDetail(detail: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const shown: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(detail)) {
    if (FLAGS.has(key) && typeof value === "boolean") shown[key] = value;
    else if (COUNTS.has(key) && typeof value === "number" && Number.isSafeInteger(value)) shown[key] = value;
    else if (key === "by" && typeof value === "string" && DECIDED_BY.has(value)) shown[key] = value;
    else if (key === "runtime" && typeof value === "string" && RUNTIMES.has(value)) shown[key] = value;
    else if (key === "error_class" && typeof value === "string") shown[key] = debugReportCode(value);
    else if (key === "until" && typeof value === "string" && INSTANT.test(value)) shown[key] = value;
  }
  return shown;
}

/** Of the Runs and messages the records name, those the agent may see. */
export interface AgentSight {
  readonly runs: ReadonlySet<string>;
  readonly messages: ReadonlySet<string>;
}

const CHUNK = 500;

export async function agentSight(
  db: DbPool,
  viewerId: string,
  records: readonly { readonly runId: string | null; readonly sources: readonly string[] }[],
): Promise<AgentSight> {
  const runIds = [...new Set(records.flatMap((record) => (record.runId === null ? [] : [record.runId])))];
  const messageIds = [...new Set(records.flatMap((record) => record.sources))];
  const seenRuns = new Set<string>();
  const seenMessages = new Set<string>();
  for (let at = 0; at < runIds.length; at += CHUNK) {
    const rows = await db
      .select({ id: runs.id })
      .from(runs)
      .innerJoin(conversations, eq(conversations.id, runs.targetConversationId))
      .innerJoin(root, isRootOfConversation)
      .where(and(inArray(runs.id, runIds.slice(at, at + CHUNK)), visibleTo(viewerId)));
    for (const row of rows) seenRuns.add(row.id);
  }
  for (let at = 0; at < messageIds.length; at += CHUNK) {
    const rows = await db
      .select({ id: messages.id })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .innerJoin(root, isRootOfConversation)
      .where(and(inArray(messages.id, messageIds.slice(at, at + CHUNK)), visibleTo(viewerId)));
    for (const row of rows) seenMessages.add(row.id);
  }
  return { runs: seenRuns, messages: seenMessages };
}

/** A record as the owner is shown it, made what an agent is shown. */
export function forAgent(record: WakeTraceDto, sight: AgentSight): WakeTraceDto {
  const runShown = record.run_id !== null && sight.runs.has(record.run_id);
  const { given_to_turn_end_id: givenTo, ...rest } = record;
  return {
    ...rest,
    reason: debugReportCode(record.reason),
    run_id: runShown ? record.run_id : null,
    delivery_seq: runShown ? record.delivery_seq : null,
    turn_seq: runShown ? record.turn_seq : null,
    source_message_ids: record.source_message_ids.filter((id) => sight.messages.has(id)),
    ...(givenTo === undefined ? {} : { given_to_turn_end_id: runShown ? givenTo : null }),
    detail: agentDetail(record.detail),
  };
}
