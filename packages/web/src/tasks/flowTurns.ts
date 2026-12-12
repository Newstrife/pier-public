import type { WakeTraceDto } from "@pier/shared/protocol";

import type { Api } from "../api/client.ts";

// The server keeps wake records for one week. Bound the work per refresh even for a very busy workroom.
export const TURN_HISTORY_MS = 7 * 24 * 60 * 60_000;
const PAGE_LIMIT = 4;

type Boundary = Pick<WakeTraceDto, "at" | "agent_handle" | "run_id" | "turn_seq" | "step">;

export interface TurnHistory {
  readonly boundaries: readonly Boundary[];
  /** When paging stops early, nothing before this point can be called a gap. */
  readonly truncatedAt: number | null;
}

/** Read only this workroom. Keep neither message ids nor trace details in the Flow cache. */
export async function readTurns(api: Pick<Api, "debugTraces">, room: string, signal: AbortSignal): Promise<TurnHistory> {
  const boundaries: Boundary[] = [];
  let before: string | undefined;
  for (let page = 1; ; page++) {
    signal.throwIfAborted();
    const { traces, next_before } = await api.debugTraces({ conversationId: room, before, limit: 500 });
    for (const { conversation_id, at, step, agent_handle, run_id, turn_seq } of traces) {
      if (conversation_id !== room) continue;
      if (step === "turn_start" || step === "turn_end" || step === "run_started" || step === "run_stopped" || step === "failed") {
        boundaries.push({ at, step, agent_handle, run_id, turn_seq });
      }
    }
    if (next_before === null) return { boundaries: boundaries.toReversed(), truncatedAt: null };
    if (page >= PAGE_LIMIT || before === next_before) {
      const last = traces.at(-1);
      return { boundaries: boundaries.toReversed(), truncatedAt: last === undefined ? Infinity : Date.parse(last.at) };
    }
    before = next_before;
  }
}

interface Turn {
  readonly start: number;
  readonly end: number;
  readonly kind: "running" | "unknown";
}

interface Run {
  previous: number;
  seq: number | null;
  open: Boundary | null;
}

/** A Run can spend hours idle between turns. Only a matching start and end, or a confirmed live turn, count. */
export function turnsByAgent(history: TurnHistory | undefined, liveRun: string | undefined, now: number) {
  const since = Math.max(now - TURN_HISTORY_MS, history?.truncatedAt ?? 0);
  const runs = new Map<string, Run>();
  const agents = new Map<string, Turn[]>();
  function add(handle: string, start: number, end: number, kind: Turn["kind"]) {
    const turns = agents.get(handle) ?? [];
    turns.push({ start, end, kind });
    agents.set(handle, turns);
  }
  for (const event of history?.boundaries ?? []) {
    const { agent_handle: handle, run_id: id, turn_seq: seq, step } = event;
    if (id === null || handle === null) continue;
    const at = Date.parse(event.at);
    const run: Run = runs.get(id) ?? { previous: since, seq: null, open: null };
    runs.set(id, run);
    if (step === "run_started") {
      run.previous = at;
      run.seq = 0;
    } else if (step === "turn_start") {
      if (run.open !== null || (seq !== null && seq !== (run.seq ?? 0) + 1)) {
        add(handle, run.previous, at, "unknown");
      }
      run.previous = at;
      run.open = event;
    } else if (step === "turn_end") {
      add(handle, run.previous, at, run.open?.turn_seq === seq ? "running" : "unknown");
      run.previous = at;
      run.seq = seq;
      run.open = null;
    } else {
      if (run.open !== null) add(handle, run.previous, at, "unknown");
      runs.delete(id);
    }
  }
  for (const [id, run] of runs) {
    const handle = run.open?.agent_handle;
    if (handle != null) add(handle, run.previous, now, id === liveRun ? "running" : "unknown");
  }
  for (const turns of agents.values()) turns.sort((a, b) => a.start - b.start);
  return { agents, since };
}
