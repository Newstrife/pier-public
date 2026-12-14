/**
 * A Run's deliveries and turns as they happened (T-676), from the records of what messages led to (`wake_traces`,
 * kept a week): what the details of a conversation's usage draw as a timeline. A turn is paired from its start and
 * end records by its number where the daemon numbered it, else by order; a delivery goes to the turn that was given
 * it as `pier debug trace` says (`turnsGiven` in `runs/wakeTraces.ts`): the first of the Run's turns to end after it
 * whose end reported it delivered. Whether the Run was at rest when it came says nothing of which turn took it in.
 */

import {
  CONVERSATION_RUN_TIMELINE_LISTED,
  type ConversationRunDeliveryDto,
  type ConversationRunTimelineDto,
  type ConversationRunTurnDto,
  type ConversationWakeSourceDto,
} from "@pier/shared/protocol";

/** One record of a Run, of the steps a timeline reads. */
export interface TimelineTrace {
  readonly id: string;
  readonly seq: number;
  readonly at: Date;
  readonly step: string;
  readonly reason: string | null;
  readonly deliverySeq: number | null;
  readonly turnSeq: number | null;
  readonly detail: Readonly<Record<string, unknown>>;
}

/** The steps a timeline reads. */
export const TIMELINE_STEPS = ["run_started", "delivered", "turn_start", "turn_end"] as const;

const inOrder = (a: TimelineTrace, b: TimelineTrace): number => a.at.getTime() - b.at.getTime() || a.seq - b.seq;

const flag = (detail: Readonly<Record<string, unknown>>, name: string): boolean | null => {
  const value = detail[name];
  return typeof value === "boolean" ? value : null;
};

/** What a delivery record says led to it, given the messages of this conversation it answers. */
export function sourceOf(trace: Pick<TimelineTrace, "detail">, messages: ConversationWakeSourceDto["messages"]): ConversationWakeSourceDto {
  const retry = trace.detail.retry;
  return { messages, from_human: flag(trace.detail, "from_human"), retry: typeof retry === "string" ? retry : null };
}

interface Turn {
  readonly seq: number | null;
  start: TimelineTrace | null;
  end: TimelineTrace | null;
}

/** The turns of one Run, oldest first. A start or end whose pair is not recorded stands alone. */
function turnsOf(records: readonly TimelineTrace[]): Turn[] {
  const turns: Turn[] = [];
  let open: Turn | null = null;
  for (const record of records) {
    if (record.step === "turn_start") {
      // A start repeated after a reconnection, for the turn still open, is the same turn.
      if (open !== null && open.seq !== null && open.seq === record.turnSeq) continue;
      open = { seq: record.turnSeq, start: record, end: null };
      turns.push(open);
    } else if (record.step === "turn_end") {
      if (open !== null && (open.seq === null || record.turnSeq === null || open.seq === record.turnSeq)) {
        open.end = record;
        open = null;
      } else {
        // An end without its start: kept by number when an earlier turn has it, else on its own.
        const numbered = record.turnSeq === null ? undefined : turns.findLast((turn) => turn.seq === record.turnSeq && turn.end === null);
        if (numbered !== undefined) numbered.end = record;
        else turns.push({ seq: record.turnSeq, start: null, end: record });
      }
    }
  }
  return turns;
}

/**
 * One Run's timeline from its records (any order). `messagesOf` names the messages of this conversation a record
 * answers, oldest first. Lists the newest `CONVERSATION_RUN_TIMELINE_LISTED` of each.
 */
export function runTimeline(
  records: readonly TimelineTrace[],
  messagesOf: (traceId: string) => ConversationWakeSourceDto["messages"],
  limit: number = CONVERSATION_RUN_TIMELINE_LISTED,
): ConversationRunTimelineDto {
  const ordered = records.toSorted(inOrder);
  const turns = turnsOf(ordered);
  const shownTurns = turns.slice(-limit);
  const firstShown = turns.length - shownTurns.length;
  const ends = ordered.filter((record) => record.step === "turn_end" && record.deliverySeq !== null);
  const deliveries = ordered.filter((record) => record.step === "run_started" || record.step === "delivered");
  const shownDeliveries = deliveries.slice(-limit);
  return {
    deliveries: shownDeliveries.map((record): ConversationRunDeliveryDto => {
      const seq = record.deliverySeq;
      const end = seq === null ? undefined : ends.find((candidate) => inOrder(record, candidate) < 0 && (candidate.deliverySeq ?? 0) >= seq);
      const index = end === undefined ? -1 : turns.findIndex((turn) => turn.end === end) - firstShown;
      return {
        at: record.at.toISOString(),
        started_run: record.step === "run_started",
        starts_turn: record.step === "run_started" ? null : flag(record.detail, "starts_turn"),
        turn: index >= 0 ? index : null,
        source: sourceOf(record, messagesOf(record.id)),
      };
    }),
    turns: shownTurns.map(
      (turn): ConversationRunTurnDto => ({
        seq: turn.seq,
        started_at: turn.start?.at.toISOString() ?? null,
        ended_at: turn.end?.at.toISOString() ?? null,
        outcome: turn.end?.reason ?? null,
      }),
    ),
    trimmed: shownTurns.length < turns.length || shownDeliveries.length < deliveries.length,
  };
}
