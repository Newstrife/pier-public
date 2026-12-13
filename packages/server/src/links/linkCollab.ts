/**
 * How people and agents worked on each Task of a links graph (T-591), read from its workroom's events as the Task
 * flow and `GET /api/collab` read them (`readEvent`, `eventReaches`). Nothing is stored for it.
 *
 * - Who had it in turn: the one it was made for, then each one it was given to or taken by.
 * - Whom it waited on, and how each wait ended: an answer, an approval, a refusal, or another change.
 * - Codex's reviews, as Pier said them (`pr_result`): which pull request, at which commit, and the status only.
 */

import { LINKS_COLLAB_LIMIT, type LinkAskDto, type LinkCollabDto, type LinkReviewDto } from "@pier/shared/protocol";

import { eventReaches } from "../collab/collab.ts";
import { PR_RESULT_KEY } from "../tasks/prWatch.ts";
import { readEvent, type FlowEvent } from "../tasks/taskFlow.ts";

/** A review result's key, as `prWatch.ts` writes it: `review:<kind>:<head>:<status>`. */
const REVIEW_KEY = /^review:([^:]+):([0-9a-f]+):([^:]+)$/;

function holdersOf(events: readonly FlowEvent[]): (string | null)[] {
  const holders: (string | null)[] = [];
  for (const event of events) {
    for (const change of readEvent(event.content, event.metadata).changes) {
      const to = change.kind === "created" ? change.assignee : change.kind === "assigned" ? change.to : change.kind === "took" ? change.who : undefined;
      if (to === undefined || (holders.length > 0 && holders.at(-1) === to)) continue;
      holders.push(to);
    }
  }
  return holders;
}

function asksOf(ref: string, events: readonly FlowEvent[], until: Date): LinkAskDto[] {
  // The owner may make a Task wait for their own answer or approval: that is a wait like any other here.
  const reaches = eventReaches(events.map((event) => ({ ...event, where: event.seq })), until, { selfAsks: true });
  return reaches.flatMap((reach): LinkAskDto[] => {
    if (reach.kind !== "ask" || reach.waitingOn === undefined) return [];
    const at = `${ref}:${reach.where}`;
    const ended = reach.ended;
    if (ended === undefined) return [{ from: reach.from, to: reach.to, waiting_on: reach.waitingOn, state: "waiting", at }];
    return [{ from: reach.from, to: reach.to, waiting_on: reach.waitingOn, state: ended.kind, by: ended.by, at }];
  });
}

function reviewsOf(events: readonly FlowEvent[]): LinkReviewDto[] {
  const seen = new Set<string>();
  const out: LinkReviewDto[] = [];
  for (const event of events) {
    const mark = event.metadata[PR_RESULT_KEY];
    if (typeof mark !== "object" || mark === null) continue;
    const { pr, key } = mark as { pr?: unknown; key?: unknown };
    if (typeof pr !== "string" || typeof key !== "string") continue;
    const review = REVIEW_KEY.exec(key);
    const [repo, number] = pr.split("#");
    if (review === null || repo === undefined || number === undefined || seen.has(`${pr} ${key}`)) continue;
    seen.add(`${pr} ${key}`);
    out.push({
      pr,
      url: `https://github.com/${repo}/pull/${number}`,
      kind: review[1] ?? "",
      head: (review[2] ?? "").slice(0, 7),
      status: review[3] ?? "",
    });
  }
  return out;
}

/** What a Task's workroom events say of how it was worked on; `ref` names the Task, `until` ends waits still open. */
export function collabOf(ref: string, events: readonly FlowEvent[], until: Date): LinkCollabDto {
  return {
    holders: holdersOf(events),
    asks: asksOf(ref, events, until).slice(-LINKS_COLLAB_LIMIT),
    reviews: reviewsOf(events).slice(-LINKS_COLLAB_LIMIT),
  };
}
