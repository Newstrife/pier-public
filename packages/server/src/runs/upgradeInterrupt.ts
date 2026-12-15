/**
 * An upgrade that may cut work short (T-737): `pier daemon upgrade --interrupt-after <minutes>` pauses its computer as
 * any upgrade does, then asks the server to announce, in each busy Task Run's workroom, that the Run is stopped at a
 * time unless it comes to rest first (`announce`), and once that time has come, to stop them (`interrupt`).
 *
 * Nothing here decides on its own. Every step checks, against what the server holds now: the runner is paused by
 * that upgrade (same pause id), its daemon reported on the current connection what keeps it busy for that pause
 * (`runner:drain`, `DRAIN_REPORT_FEATURE`), and the announcement of each Run was stored, with its time, before the
 * Run is stopped. An upgrade that was called off, or lost, lifts its pause or never asks: nothing is stopped.
 *
 * `interrupt` is all or nothing: while anything that cannot be stopped keeps the daemon busy (a Run outside Tasks, a
 * side question, a Run not announced or not yet due, one whose Task waits and so would not be handed its turn again),
 * it stops nothing and says what blocks, so that no batch of Tasks is cut short only to wait for the rest.
 *
 * A stopped Run is ended as an owner's Stop ends it (`endRun`, then `runEnded` sends `run:stop`), but what its turn
 * was given is kept for a retry (`keepForRetry`), without counting as a failure: the next Run is handed it again,
 * opening with why. A Run with nothing in flight, only tasks of its runtime's own, gets one event in its Task's
 * workroom instead, which wakes whoever has the Task by the rules of `tasks/prWatch.ts`. Each Run is ended once,
 * so a repeated request, or a daemon repeating `run:stopped`, says nothing again.
 */

import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import { taskRef, type RunnerDrainFrame } from "@pier/shared/protocol";

import type { DbPool } from "../db/client.ts";
import { lockConversationsInOrder } from "../db/locks.ts";
import { messages, runners, runs, tasks } from "../db/schema.ts";
import { appendMessage } from "../messages/appendMessage.ts";
import { BY_SERVER } from "../messages/byServer.ts";
import { endRun, keepForRetry, type EndedRun } from "./runLifecycle.ts";
import { SELF_WAKE, taskWakeDepthLimit, WAKES_ASSIGNEE } from "./wake.ts";

/** The longest and shortest an upgrade may ask to wait before it stops what is busy. */
export const INTERRUPT_AFTER_LIMITS = { minMinutes: 1, maxMinutes: 10 } as const;

const NOTICE_KEY = "upgrade_notice";
const CUT_KEY = "upgrade_cut";

interface Notice {
  readonly pause_id: string;
  readonly run_id: string;
  readonly interrupt_at: string;
}

/** What the server holds of the runner now, for the pause the request names. */
export interface PausedRunner {
  readonly runnerId: string;
  readonly runnerName: string;
  readonly pauseId: string;
  readonly busy: RunnerDrainFrame["busy"];
}

export type InterruptRefusal =
  /** The runner is not paused by that upgrade now: it was lifted, or another pause holds it. */
  | "not_paused"
  /** Its daemon has not said on this connection what keeps it busy (not yet, or too old to say). */
  | "no_report";

export interface Announced {
  readonly kind: "announced";
  readonly interrupt_at: string;
  /** The Runs announced, now or by an earlier request for the same pause. */
  readonly announced: readonly string[];
  /** What keeps the daemon busy and will not be stopped, in words. */
  readonly blocking: readonly string[];
}

export type Interrupted =
  | { readonly kind: "interrupted"; readonly stopped: readonly string[] }
  | { readonly kind: "blocked"; readonly blocking: readonly string[] };

interface Candidate {
  readonly runId: string;
  readonly why: RunnerDrainFrame["busy"][number]["why"];
  readonly agentId: string;
  readonly wakeDepth: number;
  readonly taskId: string;
  readonly taskNumber: number;
  readonly taskStatus: string;
  readonly waitingOn: string | null;
  readonly assigneeId: string | null;
  readonly workroomId: string;
  readonly inFlight: boolean;
}

/** Rolls back the stopping of the whole batch: one of its Runs turned out not to be handed its turn again. */
class LeftBe extends Error {}

const minute = (at: Date): string => `${at.toISOString().slice(11, 16)} UTC`;

/** The busy Runs of the runner that are live Task Runs there, with their Task; the others, in words. */
async function candidatesOf(db: DbPool, runner: PausedRunner): Promise<{ readonly found: Candidate[]; readonly others: string[] }> {
  const others: string[] = [];
  const ids = runner.busy.filter((entry) => entry.why !== "other").map((entry) => entry.run_id);
  for (const entry of runner.busy) if (entry.why === "other") others.push(`Run ${entry.run_id.slice(0, 8)} is finishing something else`);
  const rows =
    ids.length === 0
      ? []
      : await db
          .select({
            runId: runs.id,
            agentId: runs.agentId,
            wakeDepth: runs.wakeDepth,
            pending: runs.pendingDeliveries,
            taskId: tasks.id,
            taskNumber: tasks.taskNumber,
            taskStatus: tasks.status,
            waitingOn: tasks.waitingOn,
            assigneeId: tasks.assigneeId,
            workroomId: tasks.workroomConversationId,
          })
          .from(runs)
          .leftJoin(tasks, eq(tasks.id, runs.taskId))
          .where(and(inArray(runs.id, ids), eq(runs.runnerId, runner.runnerId), isNull(runs.endedAt)));
  const found: Candidate[] = [];
  for (const entry of runner.busy) {
    if (entry.why === "other") continue;
    const row = rows.find((each) => each.runId === entry.run_id);
    // Ended since the daemon said so: it is on its way out, and holds nothing up.
    if (row === undefined) continue;
    const { pending, taskId, taskNumber, taskStatus, workroomId, ...rest } = row;
    if (taskId === null || taskNumber === null || taskStatus === null || workroomId === null) {
      others.push(`Run ${entry.run_id.slice(0, 8)} works outside a Task`);
      continue;
    }
    found.push({ ...rest, taskId, taskNumber, taskStatus, workroomId, why: entry.why, inFlight: Object.keys(pending).length > 0 });
  }
  return { found, others };
}

/** The notices already stored for this pause, by Run. */
async function noticesOf(db: DbPool, pauseId: string, workroomIds: readonly string[]): Promise<Map<string, Notice>> {
  if (workroomIds.length === 0) return new Map();
  const rows = await db
    .select({ notice: sql<Notice>`${messages.metadata} -> ${NOTICE_KEY}` })
    .from(messages)
    .where(and(inArray(messages.conversationId, [...workroomIds]), sql`${messages.metadata} -> ${NOTICE_KEY} ->> 'pause_id' = ${pauseId}`));
  return new Map(rows.map(({ notice }) => [notice.run_id, notice]));
}

/** Says, once per Run and pause, in each busy Task Run's workroom, that the Run is stopped at `interruptAt` if still busy. */
export async function announceInterrupt(db: DbPool, runner: PausedRunner, interruptAt: Date, told: (workroomId: string) => void): Promise<Announced> {
  const { found, others } = await candidatesOf(db, runner);
  const known = await noticesOf(db, runner.pauseId, found.map((each) => each.workroomId));
  const announced: string[] = [];
  let at = interruptAt;
  for (const run of found) {
    const earlier = known.get(run.runId);
    if (earlier !== undefined) {
      announced.push(run.runId);
      if (Date.parse(earlier.interrupt_at) < at.getTime()) at = new Date(earlier.interrupt_at);
      continue;
    }
    await db.transaction(async (tx) => {
      await lockConversationsInOrder(tx, [run.workroomId]);
      const notice: Notice = { pause_id: runner.pauseId, run_id: run.runId, interrupt_at: interruptAt.toISOString() };
      await appendMessage(tx, {
        conversationId: run.workroomId,
        senderId: run.agentId,
        kind: "event",
        content: `${runner.runnerName} is being upgraded: if this Run of ${taskRef(run.taskNumber)} is still busy at ${minute(interruptAt)}, it is stopped then, and what it was doing is taken up again once the computer takes work.`,
        metadata: { ...BY_SERVER, [NOTICE_KEY]: notice },
        wakeDepth: run.wakeDepth,
        countsUnread: false,
        breaksFreshness: false,
      });
    });
    told(run.workroomId);
    announced.push(run.runId);
  }
  return { kind: "announced", interrupt_at: at.toISOString(), announced, blocking: others };
}

/** Why a candidate cannot be stopped now; undefined when it can. */
function blockerOf(run: Candidate, notice: Notice | undefined, now: Date): string | undefined {
  const ref = taskRef(run.taskNumber);
  if (notice === undefined) return `the Run of ${ref} was not announced`;
  if (Date.parse(notice.interrupt_at) > now.getTime()) return `the Run of ${ref} is due at ${notice.interrupt_at}`;
  // Its turn is handed to it again only while the Task is being worked on (runs/wake.ts `findRetries`).
  if (run.inFlight && run.taskStatus !== "in_progress") return `${ref} is ${run.taskStatus}, so the turn of its Run would not be handed to it again`;
  if (run.inFlight && run.assigneeId !== run.agentId) return `${ref} was handed to someone else, so the turn of its Run would not be handed to it again`;
  return undefined;
}

/**
 * Stops every announced Run that is due, when nothing else keeps the daemon busy; otherwise stops nothing and says
 * what blocks. After the transaction committed, `ended` is called for each Run ended, and `told` for its workroom.
 */
export async function interruptForUpgrade(
  db: DbPool,
  runner: PausedRunner,
  now: Date,
  options: { readonly wakeDepthLimit: number; readonly ended: (run: EndedRun) => void; readonly told: (workroomId: string) => void },
): Promise<Interrupted> {
  const { found, others } = await candidatesOf(db, runner);
  const notices = await noticesOf(db, runner.pauseId, found.map((each) => each.workroomId));
  const blocking = [...others, ...found.flatMap((run) => blockerOf(run, notices.get(run.runId), now) ?? [])];
  if (blocking.length > 0) return { kind: "blocked", blocking };

  if (found.length === 0) return { kind: "interrupted", stopped: [] };
  // All in one transaction, all or nothing: a Run found not to be handed its turn again keeps every other one going.
  // Tasks, then Runs, then workrooms, each in order, as updateTask.ts and sendMessage.ts take them.
  const reason = `the daemon of ${runner.runnerName} was upgraded at ${minute(now)} and stopped this turn; check what it had already done (pushes, merges, messages sent, changes to the Task) before going on`;
  const ended = await db
    .transaction(async (tx) => {
      const taskRows = await tx
        .select({ id: tasks.id, status: tasks.status, waitingOn: tasks.waitingOn, assigneeId: tasks.assigneeId })
        .from(tasks)
        .where(inArray(tasks.id, [...new Set(found.map((run) => run.taskId))].toSorted()))
        .orderBy(tasks.id)
        .for("share");
      await tx.select({ id: runs.id }).from(runs).where(inArray(runs.id, found.map((run) => run.runId))).orderBy(runs.id).for("update");
      await lockConversationsInOrder(tx, found.map((run) => run.workroomId));
      const done: EndedRun[] = [];
      for (const run of found) {
        const task = taskRows.find((row) => row.id === run.taskId);
        const endedRun = await endRun(tx, run.runId, "stopped", now);
        if (endedRun === undefined) continue;
        const inFlight = Object.keys(endedRun.pending).length > 0;
        // Given a turn since it was looked at, by a Task no longer worked on: it would not be handed back.
        if (inFlight && task?.status !== "in_progress") throw new LeftBe(`${taskRef(run.taskNumber)} is ${task?.status ?? "gone"}, so the turn of its Run would not be handed to it again`);
        // As wake.ts's `taskStillTheirs`: a Task handed to someone else by its own Run discards the retry.
        if (inFlight && task?.assigneeId !== run.agentId) throw new LeftBe(`${taskRef(run.taskNumber)} was handed to someone else, so the turn of its Run would not be handed to it again`);
        if (inFlight) await keepForRetry(tx, endedRun, reason);
        // Woken by this event only when nothing is handed back to it: the retry wakes it otherwise. Whoever has the
        // Task now, and only while it is being worked on, one hop further than the Run.
        const wakeDepth = run.wakeDepth + 1;
        const theirs = task !== undefined && task.assigneeId === run.agentId && ["todo", "in_progress", "waiting"].includes(task.status);
        const wakes = !inFlight && theirs && wakeDepth < taskWakeDepthLimit(options.wakeDepthLimit);
        await appendMessage(tx, {
          conversationId: run.workroomId,
          senderId: run.agentId,
          kind: "event",
          content: inFlight
            ? `Stopped for the upgrade of ${runner.runnerName} at ${minute(now)}: its turn is handed to it again once the computer takes work.`
            : `Stopped for the upgrade of ${runner.runnerName} at ${minute(now)}: tasks its runtime ran on its own were ended. Look at what they were for, and start them again if still needed.`,
          metadata: {
            ...BY_SERVER,
            [CUT_KEY]: { pause_id: runner.pauseId, run_id: run.runId },
            ...(wakes ? WAKES_ASSIGNEE : {}),
            ...(wakes && task?.status === "waiting" && task.waitingOn === "external" ? SELF_WAKE : {}),
          },
          wakeDepth,
          countsUnread: false,
          breaksFreshness: false,
        });
        done.push(endedRun);
      }
      return done;
    })
    .catch((error: unknown) => {
      if (error instanceof LeftBe) return error;
      throw error;
    });
  if (ended instanceof LeftBe) return { kind: "blocked", blocking: [ended.message] };
  for (const run of ended) options.ended(run);
  for (const run of found) if (ended.some((each) => each.id === run.runId)) options.told(run.workroomId);
  const stopped = ended.map((run) => run.id);
  return { kind: "interrupted", stopped };
}

/** The runner's name, for what is said in workrooms. */
export async function runnerNameOf(db: DbPool, runnerId: string): Promise<string> {
  const [row] = await db.select({ name: runners.name }).from(runners).where(eq(runners.id, runnerId)).orderBy(desc(runners.createdAt)).limit(1);
  return row?.name ?? "this computer";
}
