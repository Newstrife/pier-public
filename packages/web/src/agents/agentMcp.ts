/**
 * What the `MCP tools` section of Agent Details says (T-603): the servers an agent's Runs called tools of, and, when
 * some Runs could not be read or their runtime does not say which calls are MCP tools, why the list may be short.
 * "No MCP calls" is said only when every Run was read whole on a runtime that names them.
 */

import { AGENT_MCP_WINDOW, type AgentMcpGapDto, type AgentMcpResponse } from "@pier/shared/protocol";

import { exactCount, runtimeName } from "./agentDetails.ts";

export type AgentMcpView =
  /** Every Run was read whole, and none called an MCP tool. */
  | { readonly kind: "none" }
  /** Runs were there, and not one could be read. */
  | { readonly kind: "unread"; readonly notes: readonly string[] }
  /** What was found, possibly nothing, and what may be missing from it. */
  | { readonly kind: "found"; readonly notes: readonly string[] };

const runsOf = (count: number): string => (count === 1 ? "1 Run" : `${exactCount(count)} Runs`);

/** One sentence on why some Runs may hold MCP calls the list leaves out. */
export function gapNote(gap: AgentMcpGapDto): string {
  const one = gap.runs === 1;
  const runs = runsOf(gap.runs);
  const was = one ? "was" : "were";
  const their = one ? "its" : "their";
  const on = gap.runner === null ? "" : ` on ${gap.runner}`;
  switch (gap.reason) {
    case "unreported_runtime":
      return gap.runtime === null
        ? `${runs} ran on a runtime Pier did not record, so ${their} MCP calls cannot be told apart.`
        : `${runs} ran on ${runtimeName(gap.runtime)}, which does not say which calls are MCP tools.`;
    case "unmarked":
      return `${runs} on ${gap.runtime === null ? "Codex" : runtimeName(gap.runtime)} ran before Pier kept each call's MCP server, so ${their} MCP calls are not listed.`;
    case "partial":
      return `${runs} ${one ? "had a transcript" : "had transcripts"} too long to read whole, or called more tools than are listed for one Run.`;
    case "runner_offline":
      return `${runs}${on} ${was} not read: that computer's daemon is not connected.`;
    case "not_supported":
      return `${runs}${on} ${was} not read: that computer's daemon is too old to read MCP calls.`;
    case "timeout":
      return `${runs}${on} ${was} not read: that computer's daemon did not answer in time.`;
    case "no_transcript":
      return `No transcript was kept of ${runs}${on}.`;
    case "older_runs":
      return `${runs} older than the newest ${exactCount(AGENT_MCP_WINDOW.runs)} ${was} not read.`;
    default:
      return gap.reason satisfies never;
  }
}

export function agentMcpView(response: AgentMcpResponse): AgentMcpView {
  const notes = response.gaps.map(gapNote);
  if (response.runs_total > 0 && response.runs_read === 0) return { kind: "unread", notes };
  if (response.servers.length === 0 && notes.length === 0) return { kind: "none" };
  return { kind: "found", notes };
}

/** `3 tools · 12 calls`. */
export function serverCounts(server: { readonly calls: number; readonly tools: readonly unknown[] }): string {
  const tools = server.tools.length === 1 ? "1 tool" : `${exactCount(server.tools.length)} tools`;
  const calls = server.calls === 1 ? "1 call" : `${exactCount(server.calls)} calls`;
  return `${tools} · ${calls}`;
}
