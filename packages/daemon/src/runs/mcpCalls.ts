/**
 * Which MCP tools a Run's agent called, read from its transcript for the agent's details page (`run:mcp_request`,
 * T-603). Only the server and tool names, how often and when come back; never what a call was given or returned.
 *
 * A call is an MCP call when the runtime named its server (Codex, kept since T-603), or when the tool's name is
 * `mcp__<server>__<tool>` (Claude, and pi for the servers a session is given). A runtime that does neither, such as
 * one speaking ACP, says nothing either way; the server knows each Run's runtime and says so on the page.
 */

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createInterface } from "node:readline";

import { RUN_LOG_LIMITS, RUN_MCP_LIMITS, type RunLogEntry, type RunMcpCall, type RunMcpReading } from "@pier/shared/protocol";

import { TRANSCRIPT_FULL, transcriptFile } from "./transcripts.ts";

const MCP_NAME = /^mcp__(.+?)__(.+)$/s;

/** The MCP server and tool of a transcript entry, or undefined for any other entry. */
export function mcpCallOf(entry: RunLogEntry): { readonly server: string; readonly tool: string } | undefined {
  if (entry.kind !== "tool") return undefined;
  if (typeof entry.server === "string" && entry.server !== "") return { server: entry.server, tool: entry.tool };
  const named = MCP_NAME.exec(entry.tool);
  return named === null ? undefined : { server: named[1] ?? "", tool: named[2] ?? "" };
}

const clipName = (name: string): string => (name.length <= RUN_MCP_LIMITS.nameLength ? name : `${name.slice(0, RUN_MCP_LIMITS.nameLength - 1)}…`);

/** Adds up the MCP calls among a transcript's entries. `partial`: the entries are only its first part. */
export function mcpReading(entries: Iterable<RunLogEntry>, partial: boolean): Omit<RunMcpReading, "run_id"> {
  const calls = new Map<string, { server: string; tool: string; calls: number; last_at: string }>();
  let unmarked = 0;
  let cut = partial;
  for (const entry of entries) {
    if (entry.kind === "text" && entry.text === TRANSCRIPT_FULL) cut = true;
    if (entry.kind !== "tool") continue;
    const call = mcpCallOf(entry);
    if (call === undefined) {
      if (entry.server === undefined) unmarked += 1;
      continue;
    }
    const server = clipName(call.server);
    const tool = clipName(call.tool);
    const key = `${server}\u0000${tool}`;
    const seen = calls.get(key) ?? { server, tool, calls: 0, last_at: entry.at };
    seen.calls += 1;
    if (entry.at > seen.last_at) seen.last_at = entry.at;
    calls.set(key, seen);
  }
  const newest: RunMcpCall[] = [...calls.values()].toSorted((a, b) => (a.last_at < b.last_at ? 1 : a.last_at > b.last_at ? -1 : 0));
  return { calls: newest.slice(0, RUN_MCP_LIMITS.calls), unmarked, partial: cut || newest.length > RUN_MCP_LIMITS.calls };
}

/** Reads a transcript a line at a time, parsing only its tool entries and the one that says it is full. */
async function readMcp(file: string, size: number): Promise<Omit<RunMcpReading, "run_id">> {
  const limit = RUN_LOG_LIMITS.transcriptBytes;
  const lines = createInterface({ input: createReadStream(file, { end: Math.min(size, limit) - 1 }), crlfDelay: Infinity });
  const entries: RunLogEntry[] = [];
  for await (const line of lines) {
    if (!line.includes('"kind":"tool"') && !line.includes(TRANSCRIPT_FULL)) continue;
    try {
      const entry = JSON.parse(line) as RunLogEntry;
      // Keeps only what is counted, so a long transcript holds no outputs in memory.
      if (entry.kind === "tool") entries.push({ at: entry.at, kind: "tool", tool: entry.tool, ...(entry.server === undefined ? {} : { server: entry.server }) });
      else entries.push(entry);
    } catch {
      // A line cut by a daemon that died writing it, or by the limit, is no entry.
    }
  }
  return mcpReading(entries, size > limit);
}

/** How many Runs' readings a daemon remembers, so the page opened again does not read every transcript again. */
const REMEMBERED = 5_000;

export interface McpReader {
  /** The readings of the Runs this machine kept a transcript of, one transcript at a time. */
  read(runIds: readonly string[]): Promise<RunMcpReading[]>;
}

/** Remembers each transcript's reading for as long as the file keeps its size and time. */
export function createMcpReader(pierHome: string): McpReader {
  const remembered = new Map<string, { readonly size: number; readonly mtimeMs: number; readonly reading: Omit<RunMcpReading, "run_id"> }>();
  return {
    async read(runIds) {
      const found: RunMcpReading[] = [];
      for (const runId of runIds.slice(0, RUN_MCP_LIMITS.runs)) {
        try {
          const file = transcriptFile(pierHome, runId);
          const now = await stat(file).catch((error: unknown) => {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
            throw error;
          });
          if (now === undefined) continue;
          if (now.size === 0) {
            found.push({ run_id: runId, calls: [], unmarked: 0, partial: false });
            continue;
          }
          const kept = remembered.get(runId);
          if (kept !== undefined && kept.size === now.size && kept.mtimeMs === now.mtimeMs) {
            found.push({ run_id: runId, ...kept.reading });
            continue;
          }
          const reading = await readMcp(file, now.size);
          remembered.delete(runId);
          remembered.set(runId, { size: now.size, mtimeMs: now.mtimeMs, reading });
          if (remembered.size > REMEMBERED) remembered.delete(remembered.keys().next().value ?? "");
          found.push({ run_id: runId, ...reading });
        } catch (error: unknown) {
          console.error(`Reading the MCP calls in the transcript of Run ${runId} failed:`, error);
        }
      }
      return found;
    },
  };
}
