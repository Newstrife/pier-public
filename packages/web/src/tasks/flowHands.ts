/**
 * Who had a Task's next move over its life, as one bar (T-679): each stretch of the flow coloured by what kind of
 * hands it was in, the same colours as the usage timeline's (an agent's in blue, a person's in amber, done in green,
 * nobody's in grey).
 */

import type { TaskFlowResponse } from "@pier/shared/protocol";

export type HandsTone = "agent" | "person" | "done" | "idle";

export interface HandsPart {
  readonly start: number;
  readonly end: number;
  readonly tone: HandsTone;
  /** The actor who had it; undefined when nobody did. */
  readonly who: string | undefined;
}

export interface Hands {
  readonly start: number;
  /** Closing time of a closed Task, else now. */
  readonly end: number;
  readonly parts: readonly HandsPart[];
  /** Time each actor had it, most first. */
  readonly totals: readonly { readonly who: string; readonly ms: number; readonly tone: HandsTone }[];
}

/** `isAgent` says whether a handle is an agent's; anyone else who is asked is a person. */
export function handsOf(flow: Pick<TaskFlowResponse, "created_at" | "status" | "current" | "stretches">, now: number, isAgent: (handle: string) => boolean): Hands {
  const start = Date.parse(flow.created_at);
  const closed = flow.status === "done" || flow.status === "canceled";
  const end = Math.max(start, closed && flow.current.since !== null ? Date.parse(flow.current.since) : now);
  const parts: HandsPart[] = [];
  const totals = new Map<string, { ms: number; tone: HandsTone }>();
  for (const stretch of flow.stretches) {
    const from = Math.max(start, Date.parse(stretch.from));
    const to = Math.min(end, stretch.to === null ? end : Date.parse(stretch.to));
    const holder = stretch.holder;
    const who = holder.kind === "actor" ? holder.handle : undefined;
    const tone: HandsTone =
      holder.kind === "actor" ? (isAgent(holder.handle) ? "agent" : "person") : holder.kind === "person" ? "person" : holder.kind === "done" ? "done" : "idle";
    if (to <= from) continue;
    parts.push({ start: from, end: to, tone, who });
    if (who !== undefined) totals.set(who, { ms: (totals.get(who)?.ms ?? 0) + to - from, tone });
  }
  return {
    start,
    end,
    parts,
    totals: [...totals].map(([who, { ms, tone }]) => ({ who, ms, tone })).toSorted((a, b) => b.ms - a.ms || a.who.localeCompare(b.who)),
  };
}
