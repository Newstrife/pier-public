/**
 * How a conversation compares with others of its kind and size over the last 30 days, and what to do about what is
 * high (T-586). A value is high at twice its peers' median or more, and only against a median above 0 from enough
 * peers. Advice is given only where the numbers show its cause: new sessions that one agent began soon after its
 * last Run here could have resumed; new sessions that are different agents' first Runs here could not; where the
 * new sessions differ, no cause is given. A main cause of high spending is named only when what the transcripts
 * record covers every Run of the same window.
 */

import type { ConversationContextResponse, ConversationPeerMetrics, ConversationPeersResponse } from "@pier/shared/protocol";

import { compactCount } from "../agents/agentDetails.ts";
import type { ContextSummary } from "./conversationUsage.ts";

const KIND_LABEL = { dm: "direct conversations", thread: "threads", task: "Tasks" } as const;
const SIZE_LABEL = { small: "up to 10 messages", medium: "11 to 50 messages", large: "over 50 messages" } as const;

/** At or above this many times the median, a value is high. */
export const HIGH_RATIO = 2;

/** Fewer new sessions than this are not worth advice, however few its peers had. */
export const MIN_FRESH_FOR_ADVICE = 3;

export interface PeerRow {
  readonly key: keyof ConversationPeerMetrics;
  readonly label: string;
  readonly current: string;
  readonly median: string | null;
  readonly high: boolean;
}

export interface PeerComparison {
  /** Some value is high, whether or not there is advice for it. */
  readonly anyHigh: boolean;
  /** What it is compared with: `Last 30 days, against 7 Tasks of up to 10 messages`. */
  readonly heading: string;
  /** Set when there is nothing to compare with, saying why. */
  readonly note: string | null;
  readonly rows: readonly PeerRow[];
  readonly advice: readonly string[];
}

const ROWS: readonly { readonly key: keyof ConversationPeerMetrics; readonly label: string }[] = [
  { key: "messages", label: "Messages" },
  { key: "runs", label: "Runs" },
  { key: "fresh_starts", label: "New sessions" },
  { key: "tokens", label: "Tokens" },
];

const show = (key: keyof ConversationPeerMetrics, value: number): string => (key === "tokens" ? compactCount(value) : `${Math.round(value * 10) / 10}`);

export const isHigh = (current: number, median: number | undefined): boolean => median !== undefined && median > 0 && current >= HIGH_RATIO * median;

/** A cause of the new sessions, only where every one of them shows it; otherwise none. */
function freshAdvice(peers: ConversationPeersResponse): string | null {
  const agents = peers.fresh_by_agent;
  const [top] = agents;
  if (top === undefined) return null;
  if (top.within_hour >= 2) {
    return `${top.agent_handle} began ${top.fresh_starts} new sessions here, ${top.within_hour} of them within an hour of its last turn here. Sending related messages together, or while it is still at work, lets it go on in the same session instead of loading its context again.`;
  }
  if (agents.every((agent) => agent.first === agent.fresh_starts)) {
    return `Each new session was an agent's first Run here (${agents.length} ${agents.length === 1 ? "agent" : "agents"}): each loads its context once, so sending messages together would not have saved them.`;
  }
  if (agents.every((agent) => agent.later === agent.fresh_starts)) {
    return "Each new session began an hour or more after the same agent's last turn here, or after Pier found its old session cold: there was nothing to send together.";
  }
  return null;
}

/**
 * What the transcripts record of the Runs in the comparison's window only (`since`), counted against the Runs in it.
 * `startedAt` gives the listed Runs' starts; a Run it does not list is older than every one it does.
 */
export function contextWithin(
  context: ConversationContextResponse,
  startedAt: ReadonlyMap<string, string>,
  since: string,
  windowRuns: number,
): ConversationContextResponse {
  const from = Date.parse(since);
  const runs = context.runs.filter((run) => {
    const at = startedAt.get(run.run_id);
    return at !== undefined && Date.parse(at) >= from;
  });
  return { ...context, runs_total: windowRuns, runs };
}

function spendingAdvice(context: ContextSummary | undefined): string {
  if (context === undefined) return "What the transcripts record is not read yet, so no main cause is named.";
  if (context.missing.length > 0 || context.rows.length === 0) {
    return `What the transcripts record covers ${context.coverage}, so no main cause is named.`;
  }
  if (context.partial) return "Some transcripts are too long to read whole, so no main cause is named.";
  const [top] = context.rows;
  if (top === undefined) return "Nothing recorded to name a cause by.";
  const share = `${Math.round(top.share * 100)}%`;
  if (top.key.startsWith("tool:")) {
    return `${top.label} is ${share} of what the transcripts record: check whether the agent reads whole large files or long logs where a search or a range would do.`;
  }
  switch (top.key) {
    case "input:memory":
      return `MEMORY.md is ${share} of what the transcripts record: every new session loads it, so shortening it pays off each time.`;
    case "input:guide":
      return `The channel guide is ${share} of what the transcripts record: every new session in its channel loads its opening.`;
    case "input:messages":
      return `The messages are ${share} of what the transcripts record: the conversation itself is long, so starting a new thread or Task for a new topic keeps each one small.`;
    case "reasoning":
    case "text":
      return `${top.label} is ${share} of what the transcripts record: the agent's own writing, not what it was given.`;
    default:
      return `${top.label} is the largest part, ${share} of what the transcripts record.`;
  }
}

export function comparePeers(peers: ConversationPeersResponse, context: ContextSummary | undefined): PeerComparison | null {
  if (peers.kind === null) return null;
  const what = `${KIND_LABEL[peers.kind]} of ${SIZE_LABEL[peers.size]}`;
  const medians = peers.medians;
  const rows = ROWS.map(({ key, label }): PeerRow => {
    const current = peers.current[key];
    const median = medians?.[key];
    return { key, label, current: show(key, current), median: median === undefined ? null : show(key, median), high: key !== "messages" && isHigh(current, median) };
  });
  if (medians === null) {
    return {
      heading: `Last 30 days, against other ${what}`,
      note: `Only ${peers.peers} other ${what} had Runs in the last 30 days: too few to say what is usual.`,
      rows,
      anyHigh: false,
      advice: [],
    };
  }
  const advice: string[] = [];
  const high = (key: keyof ConversationPeerMetrics) => rows.find((row) => row.key === key)?.high === true;
  if (high("fresh_starts") && peers.current.fresh_starts >= MIN_FRESH_FOR_ADVICE) {
    const line = freshAdvice(peers);
    if (line !== null) advice.push(`New sessions: ${peers.current.fresh_starts}, against a median of ${show("fresh_starts", medians.fresh_starts)}. ${line}`);
  }
  if (high("tokens")) {
    advice.push(`Tokens: ${compactCount(peers.current.tokens)}, against a median of ${compactCount(medians.tokens)}. ${spendingAdvice(context)}`);
  }
  return { heading: `Last 30 days, against the medians of ${peers.peers} other ${what}`, note: null, rows, anyHigh: rows.some((row) => row.high), advice };
}
