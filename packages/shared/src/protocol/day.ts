/**
 * What a day did besides the Tasks (T-558): `GET /api/day?since=&until=`, read when asked from Doc versions, Doc
 * status events and the owners' answers and decisions in Task workrooms the reader sees. Nothing is stored for it.
 */

import type { DocStatus } from "./docs.ts";
import type { TaskDecision } from "./tasks.ts";

/** At most this many Docs, and this many decisions, in one answer of `GET /api/day`, the latest first. */
export const DAY_RECORDS_LIMIT = 200;

/** A Doc changed in the span: new versions, a change of status, or both. */
export interface DayDocDto {
  /** `D-n`. */
  readonly ref: string;
  /** As it is now. */
  readonly title: string;
  readonly status: DocStatus;
  /** Where it lives, as the reader addresses it (`#name`, …); null for none. */
  readonly home: string | null;
  /**
   * The span's versions as one range: `from` is the version before the span's first (0 when the span made the Doc),
   * `to` its last. Null when only its status changed.
   */
  readonly versions: {
    readonly from: number;
    readonly to: number;
    readonly count: number;
    /** Who wrote them, the most first. */
    readonly authors: readonly { readonly handle: string; readonly count: number }[];
  } | null;
  /** Changes of status in the span, oldest first, not counted as versions. */
  readonly statuses: readonly { readonly status: DocStatus; readonly by: string; readonly at: string }[];
  /** The span's last change to it. */
  readonly at: string;
}

/** An owner's answer, approval or refusal in a Task's workroom. */
export interface DayDecisionDto {
  readonly kind: "answered" | TaskDecision;
  /** The message that records it, `T-n:seq`. */
  readonly ref: string;
  readonly task: { readonly ref: string; readonly title: string; readonly home: string | null };
  readonly by: string;
  readonly at: string;
  /** What was asked: the request it answers, as the Task waited for it then; null when the record does not say. */
  readonly request: string | null;
  /** The answer, or the note given with the decision; null for a decision without one. */
  readonly text: string | null;
}

/** `GET /api/day?since=&until=`: the span's Doc changes and owners' decisions, the latest first. */
export interface DayRecordsResponse {
  readonly since: string;
  readonly until: string;
  readonly docs: readonly DayDocDto[];
  readonly decisions: readonly DayDecisionDto[];
  /** True when more Docs, or more decisions, were in the span than the answer holds. */
  readonly truncated: boolean;
}
