/**
 * Agent review (T-499): `GET /api/agent-review?period=7d|30d`, which only an owner's signed-in web session may read.
 *
 * The review joins visible evidence with workspace usage. It neither infers acceptance from closing
 * a Task nor uses the collaboration map's special permission to observe other people's DMs. Each unarchived agent
 * appears once. Task events, Docs and conversation excerpts follow ordinary membership (`visibleTo`), DMs included.
 * As in Usage, Runs outside that scope add to the totals without naming their targets. It reads a rolling window
 * when asked and stores no scores or decisions.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";

import type { AgentReview, AgentReviewResponse, ReviewExample, UsageCost } from "@pier/shared/protocol";

import { requireOwnerWebSession } from "../auth/permissions.ts";
import type { Actor } from "../auth/tokens.ts";
import { isRootOfConversation, root, targetFor, visibleTo } from "../conversations/access.ts";
import type { DbPool, DbTx } from "../db/client.ts";
import { actors, conversations, docs, messages, runs, tasks } from "../db/schema.ts";
import { InvalidRequestError } from "../errors.ts";
import { BY_SERVER } from "../messages/byServer.ts";
import { annotateMergedPrs, type RuntimeRelease } from "../release.ts";
import { prId } from "../tasks/prWatch.ts";
import { readEvent } from "../tasks/taskFlow.ts";
import { runElapsedMs } from "../usage/workspaceUsage.ts";
import { costOf, countsOfRun, sumCosts, sumTokens, type Counts } from "../usage/cost.ts";
import { excerptOf, readReaches, type CollabRead, type Place, type Reach, type WorkroomEvent } from "./collab.ts";

type Agent = Pick<AgentReview, "handle" | "avatar_seed" | "runtime">;
type Facts = Omit<AgentReview, keyof Agent | "usage" | "examples">;
type Event = WorkroomEvent<Place>;
type Contact = Reach<Place>;

class Row {
  readonly agent: Agent;
  readonly facts: { -readonly [K in keyof Facts]: Facts[K] } = {
    hidden_runs: 0, failed_runs: 0, elapsed_ms: 0, last_run: null,
    merged: 0, tracked: 0, deployed: 0, completed: 0, approved: 0, answered_tasks: 0,
    reopened: 0, closed_prs: 0, asks: 0, wait_ms: 0, chats: 0, paired_mentions: 0, repeated_pairs: 0,
  };
  readonly counts: Counts[] = [];
  readonly costs: UsageCost[] = [];
  readonly tokensByRoom = new Map<string, number>();
  readonly merges = new Map<string, ReviewExample>();
  readonly closed = new Map<string, ReviewExample>();
  readonly examples: ReviewExample[] = [];

  constructor(agent: Agent) {
    this.agent = agent;
  }

  add(item: ReviewExample, room: string): void {
    const tokens = this.tokensByRoom.get(room);
    this.examples.push(tokens === undefined ? item : { ...item, tokens });
  }

  finish(): AgentReview {
    for (const [key, item] of this.merges) {
      this.closed.delete(key);
      this.examples.push(item);
      if (item.deployed !== undefined) this.facts.tracked++;
      if (item.deployed) this.facts.deployed++;
    }
    this.facts.merged = this.merges.size;
    this.facts.closed_prs = this.closed.size;
    this.examples.push(...this.closed.values());

    // Keep two recent examples per kind. Prefer the longest exchanges when showing repeat asks.
    const kept = new Map<ReviewExample["kind"], number>();
    const examples = this.examples.toSorted((a, b) => (b.count ?? 0) - (a.count ?? 0) || b.at.localeCompare(a.at))
      .filter(({ kind }) => {
        const n = kept.get(kind) ?? 0;
        kept.set(kind, n + 1);
        return n < 2;
      });
    return {
      ...this.agent, ...this.facts, examples,
      usage: { runs: this.counts.length, tokens: sumTokens(this.counts), cost: sumCosts(this.costs) },
    };
  }
}

type Rows = Map<string, Row>;

async function addUsage(tx: DbTx, reader: Actor, since: Date, until: Date, byId: Rows): Promise<void> {
  const usage = await tx.select({
    id: runs.agentId, room: runs.targetConversationId, start: runs.startedAt, end: runs.endedAt, status: runs.status,
    inputTokens: runs.inputTokens, inputNewTokens: runs.inputNewTokens, cacheReadTokens: runs.cacheReadTokens,
    cacheWriteTokens: runs.cacheWriteTokens, outputTokens: runs.outputTokens, byModel: runs.usageByModel,
    priceVersion: runs.priceVersion, visible: sql<boolean>`${visibleTo(reader.id)}`,
  }).from(runs)
    .innerJoin(conversations, eq(conversations.id, runs.targetConversationId))
    .innerJoin(root, isRootOfConversation)
    .where(and(gte(runs.startedAt, since), lt(runs.startedAt, until)));
  for (const run of usage) {
    const row = byId.get(run.id);
    if (!row) continue;
    const counts = countsOfRun(run);
    row.counts.push(counts);
    row.costs.push(costOf({ counts, byModel: run.byModel ?? [] }, run.priceVersion));
    const facts = row.facts;
    const start = run.start.toISOString();
    if (!facts.last_run || facts.last_run < start) facts.last_run = start;
    facts.elapsed_ms += runElapsedMs(run.start, run.end, until);
    if (run.status === "failed") facts.failed_runs++;
    if (!run.visible) facts.hidden_runs++;
    else row.tokensByRoom.set(run.room, (row.tokensByRoom.get(run.room) ?? 0) + counts.input + counts.output);
  }
}

function evidence(event: Event, kind: ReviewExample["kind"], text = event.content): ReviewExample {
  return { kind, text: excerptOf(text), target: event.task!, seq: event.where.seq, at: event.at.toISOString() };
}

async function addTasks(tx: DbTx, read: CollabRead, byId: Rows, byHandle: Rows, owner: string, release?: RuntimeRelease): Promise<void> {
  if (!read.workrooms.size) return;
  // The set of rooms comes exclusively from events that passed visibleTo in this snapshot.
  const visible = await tx.select({
    room: tasks.workroomConversationId, title: tasks.title, assignee: tasks.assigneeId, prs: tasks.mergedPrs, status: tasks.status,
  }).from(tasks).where(inArray(tasks.workroomConversationId, [...read.workrooms.keys()]));
  for (const task of visible) {
    const { room, title } = task;
    const row = task.assignee && byId.get(task.assignee);
    const events = read.workrooms.get(room)!;
    const answers = new Map<Row, ReviewExample>();
    const deployed = new Map(annotateMergedPrs(task.prs, release).map((pr) => [prId(pr), pr.deployed]));
    let done: ReviewExample | undefined;
    let approval: ReviewExample | undefined;
    for (const event of events) {
      const { effects, changes } = readEvent(event.content, event.metadata);
      const author = event.by && byHandle.get(event.by);
      const record = (pr: string, merged: boolean): void => {
        if (!row) return;
        const key = pr.toLowerCase();
        const live = deployed.get(key);
        const tokens = row.tokensByRoom.get(room);
        const examples = merged ? row.merges : row.closed;
        examples.set(key, {
          ...evidence(event, merged ? "merge" : "closed", `${pr} · ${title}`),
          ...(tokens === undefined ? {} : { tokens }),
          ...(merged && live !== undefined ? { deployed: live } : {}),
        });
      };
      for (const effect of effects) {
        if (effect.kind === "merged") for (const pr of effect.prs) record(pr, true);
      }
      for (const change of changes) {
        if (change.kind === "answered" && author) answers.set(author, evidence(event, "answer", change.text));
        if (change.kind === "assigned" && author && change.to && change.to !== event.by) {
          author.add({ ...evidence(event, "handoff", title), peer: change.to }, room);
        }
        if (!row) continue;
        if (change.kind === "pr" && change.seen !== "watching") record(change.pr, change.seen === "merged");
        if (change.kind === "decided" && change.decision === "approved" && event.by === owner) {
          approval = evidence(event, "approval");
        }
        if (change.kind === "status" && change.to === "done") {
          const result = changes.find((each) => each.kind === "result");
          done = evidence(event, "done", result ? `${title} · ${result.text}` : title);
        }
        if (change.kind === "status" && (change.from === "done" || change.from === "canceled")) {
          row.facts.reopened++;
          row.add(evidence(event, "reopen"), room);
        }
      }
    }
    for (const [answerer, answer] of answers) {
      answerer.facts.answered_tasks++;
      answerer.add(answer, room);
    }
    if (!row) continue;
    if (task.status === "done" && done) {
      row.facts.completed++;
      row.add(done, room);
      if (approval) {
        row.facts.approved++;
        row.add(approval, room);
      }
    } else if (task.status === "in_progress" || task.status === "waiting") {
      row.add(evidence(events.at(-1)!, "ongoing", title), room);
    }
  }
}

function addContacts({ reaches, actors: known, workrooms }: CollabRead, rows: Rows, owner: string): void {
  const requests = new Map<string, string>();
  for (const [room, events] of workrooms) {
    for (const event of events) requests.set(`${room}:${event.where.seq}`, event.content);
  }
  const mentions = new Map<string, Date>();
  const groups = new Map<string, Contact[]>();
  const peers = new Map<string, Set<string>>();
  for (const reach of reaches) {
    const { from, to, kind, where, task, at } = reach;
    const row = rows.get(from);
    const pair = `${where.room}:${from}:${to}`;
    if (kind === "mention") mentions.set(`${pair}:${where.seq}`, at);
    if ((kind === "mention" || kind === "dm") && row && to === owner) row.facts.chats++;
    if (kind !== "ask" || !task) continue;
    const base = { target: task, seq: where.seq, peer: to, at: at.toISOString() };
    if (row && to === owner) {
      row.facts.asks++;
      row.facts.wait_ms += reach.waitedMs ?? 0;
      const request = requests.get(`${where.room}:${where.seq}`);
      row.add({ ...base, kind: "ask", text: excerptOf(request ?? "Asked you for an answer or approval.") }, where.room);
    }
    const prior = mentions.get(`${pair}:${where.seq - 1}`);
    if (row && prior && at >= prior && at.getTime() - prior.getTime() <= 120_000) {
      row.facts.paired_mentions++;
      row.add({ ...base, kind: "mention", seq: where.seq - 1, text: `Mentioned @${to} just before asking them.` }, where.room);
    }
    if (known.get(from)?.kind !== "agent" || known.get(to)?.kind !== "agent") continue;
    const group = groups.get(pair) ?? [];
    group.push(reach);
    groups.set(pair, group);
    const key = `${where.room}:${from}`;
    const distinct = peers.get(key) ?? new Set<string>();
    if (distinct.has(to)) continue;
    distinct.add(to);
    peers.set(key, distinct);
    if (row && distinct.size === 2) {
      row.add({ ...base, kind: "peers", text: `Asked both @${[...distinct][0]} and @${to} on this Task.` }, where.room);
    }
  }
  for (const group of groups.values()) {
    if (group.length < 3) continue;
    const { from, to, where, task, at } = group[0]!;
    for (const participant of [from, to]) {
      const row = rows.get(participant);
      if (!row) continue;
      row.facts.repeated_pairs++;
      row.add({
        kind: "rounds", target: task!, seq: where.seq, at: at.toISOString(), count: group.length,
        peer: participant === from ? to : from, text: `@${from} asked @${to} ${group.length} times.`,
      }, where.room);
    }
  }
}

/** Some agents deliver their work directly in conversations or Docs. Keep links to the latest of each. */
async function addOtherWork(tx: DbTx, reader: Actor, since: Date, until: Date, byId: Rows): Promise<void> {
  const created = await tx.selectDistinctOn([docs.createdBy], {
    id: docs.createdBy, room: docs.conversationId, number: docs.docNumber, title: docs.title, at: docs.createdAt,
  }).from(docs).innerJoin(conversations, eq(conversations.id, docs.conversationId)).innerJoin(root, isRootOfConversation)
    .where(and(visibleTo(reader.id), gte(docs.createdAt, since), lt(docs.createdAt, until)))
    .orderBy(docs.createdBy, desc(docs.createdAt), desc(docs.docNumber));
  for (const doc of created) {
    byId.get(doc.id)?.add({
      kind: "doc", target: `D-${doc.number}`, seq: null, at: doc.at.toISOString(), text: excerptOf(doc.title),
    }, doc.room);
  }
  const link = sql<boolean>`${messages.content} LIKE '%/api/attachments/%'`;
  const chats = await tx.selectDistinctOn([messages.senderId, link], {
    id: messages.senderId, room: messages.conversationId, target: targetFor(reader.id), link,
    seq: messages.convSeq, at: messages.createdAt, text: sql<string>`left(${messages.content}, 200)`,
  }).from(messages).innerJoin(conversations, eq(conversations.id, messages.conversationId)).innerJoin(root, isRootOfConversation)
    .where(and(visibleTo(reader.id), eq(messages.kind, "chat"), gte(messages.createdAt, since), lt(messages.createdAt, until),
      sql`NOT (${messages.metadata} @> ${JSON.stringify(BY_SERVER)}::jsonb)`))
    .orderBy(messages.senderId, link, desc(messages.createdAt), desc(messages.id));
  for (const chat of chats) {
    byId.get(chat.id)?.add({
      kind: chat.link ? "attachment" : "chat", target: chat.target, seq: chat.seq, at: chat.at.toISOString(), text: excerptOf(chat.text),
    }, chat.room);
  }
}

export async function getAgentReview(
  db: DbPool, reader: Actor, period = "7d", until: Date, release?: RuntimeRelease,
): Promise<AgentReviewResponse> {
  requireOwnerWebSession(reader, "Only the signed-in workspace owner can review agents.");
  if (period !== "7d" && period !== "30d") throw new InvalidRequestError("Choose a period of 7d or 30d.");
  const since = new Date(until.getTime() - (period === "7d" ? 7 : 30) * 86_400_000);
  return db.transaction(async (tx) => {
    const roster = await tx.select({
      id: actors.id, handle: actors.handle, avatar_seed: actors.avatarSeed, runtime: actors.runtime,
    }).from(actors).where(and(eq(actors.kind, "agent"), isNull(actors.archivedAt))).orderBy(asc(actors.handle));
    const byId = new Map(roster.map(({ id, ...agent }) => [id, new Row(agent)]));
    const byHandle = new Map([...byId.values()].map((row) => [row.agent.handle, row]));
    await addUsage(tx, reader, since, until, byId);
    const read = await readReaches(tx, reader, since, until);
    await addTasks(tx, read, byId, byHandle, reader.handle, release);
    addContacts(read, byHandle, reader.handle);
    await addOtherWork(tx, reader, since, until, byId);
    return { period, since: since.toISOString(), until: until.toISOString(), agents: [...byId.values()].map((row) => row.finish()) };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
