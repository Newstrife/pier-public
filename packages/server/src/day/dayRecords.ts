/**
 * What a day did besides the Tasks (T-558): `GET /api/day?since=&until=`, read when asked. Nothing is stored for it.
 *
 * - Docs: the versions written in the span, as one range per Doc and who wrote how many, and the changes of status
 *   recorded in the Doc's conversation, apart from the versions.
 * - Decisions: what an owner (a person) answered, approved or declined in a Task workroom in the span, read with
 *   T-250's `readEvent`. A decision's request and note come from the `task_decisions` row written in the same
 *   transaction (so at the same time); an answer's request is the last ask before it in the same workroom.
 *
 * Both read only what the reader sees (`visibleTo`, through the Doc's or Task's Home), in one read-only transaction.
 */

import { and, asc, count, desc, eq, gte, inArray, lt, max, min, sql } from "drizzle-orm";

import { DAY_RECORDS_LIMIT, DOC_STATUSES, type DayDecisionDto, type DayDocDto, type DayRecordsResponse, type DocStatus, type TaskDecision } from "@pier/shared/protocol";

import { humanOwnerRows } from "../auth/permissions.ts";
import type { Actor } from "../auth/tokens.ts";
import { isRootOfConversation, root, targetFor, visibleTo } from "../conversations/access.ts";
import type { DbPool, DbTx } from "../db/client.ts";
import { actors, conversations, docs, docVersions, messages, taskDecisions, tasks } from "../db/schema.ts";
import { DOC_STATUS_EVENT_KEY } from "../docs/comments.ts";
import { spanOf, type TaskDayQuery } from "../tasks/taskDay.ts";
import { BY_SERVER } from "../messages/byServer.ts";
import { FLOW_TEXT_LIMIT, readEvent } from "../tasks/taskFlow.ts";

/** One Doc's versions by one author in the span. */
export interface VersionGroup {
  readonly docId: string;
  readonly author: string;
  readonly count: number;
  readonly first: number;
  readonly last: number;
  readonly at: Date;
}

/** A change of a Doc's status in the span. */
export interface StatusEvent {
  readonly docId: string;
  readonly status: DocStatus;
  readonly by: string;
  readonly at: Date;
}

export interface DocAbout {
  readonly ref: string;
  readonly title: string;
  readonly status: DocStatus;
  readonly home: string | null;
}

const latestFirst = (one: { readonly at: string }, other: { readonly at: string }): number => other.at.localeCompare(one.at);

/**
 * The span's Docs, the latest changed first. A range starts at the version before the span's first, so a version
 * written on top of an older base (v6 on v3) still reads v5 → v6; 0 means the span made the Doc.
 */
export function docRecords(groups: readonly VersionGroup[], statuses: readonly StatusEvent[], about: ReadonlyMap<string, DocAbout>): DayDocDto[] {
  const byDoc = new Map<string, { groups: VersionGroup[]; statuses: StatusEvent[] }>();
  const of = (docId: string) => {
    const found = byDoc.get(docId);
    if (found !== undefined) return found;
    const made = { groups: [] as VersionGroup[], statuses: [] as StatusEvent[] };
    byDoc.set(docId, made);
    return made;
  };
  for (const group of groups) of(group.docId).groups.push(group);
  for (const status of statuses) of(status.docId).statuses.push(status);
  const out: DayDocDto[] = [];
  for (const [docId, { groups: written, statuses: changed }] of byDoc) {
    const doc = about.get(docId);
    if (doc === undefined) continue;
    const times = [...written.map((each) => each.at.getTime()), ...changed.map((each) => each.at.getTime())];
    out.push({
      ...doc,
      versions: written.length === 0 ? null : {
        from: Math.min(...written.map((each) => each.first)) - 1,
        to: Math.max(...written.map((each) => each.last)),
        count: written.reduce((sum, each) => sum + each.count, 0),
        authors: written
          .map(({ author, count: n }) => ({ handle: author, count: n }))
          .toSorted((one, other) => other.count - one.count || one.handle.localeCompare(other.handle)),
      },
      statuses: changed
        .toSorted((one, other) => one.at.getTime() - other.at.getTime())
        .map(({ status, by, at }) => ({ status, by, at: at.toISOString() })),
      at: new Date(Math.max(...times)).toISOString(),
    });
  }
  return out.toSorted(latestFirst);
}

/** A status event written before `doc_status` metadata: settled, archived, or working again. */
const OLD_STATUS_EVENT = /^(?:(Settled D-[0-9]+ at version [0-9]+)|(Archived D-[0-9]+)|D-[0-9]+ is working again)$/;
/**
 * A version written on a settled Doc, which makes it working again (`writeVersion`): its fixed words, before the
 * summary's free text.
 */
const REOPENED_BY_EDIT = /^Changed D-[0-9]+ to version [0-9]+(?: \(written over version [0-9]+, merged with the changes since\))?; it is working again(?::|$)/;

/**
 * What a Doc status event says it changed to: its metadata, the words of an older one, or a version written on a
 * settled Doc, which reopens it.
 */
export function statusOfEvent(content: string, metadata: Record<string, unknown>): DocStatus | undefined {
  const said = metadata[DOC_STATUS_EVENT_KEY];
  if (typeof said === "string") return (DOC_STATUSES as readonly string[]).includes(said) ? (said as DocStatus) : undefined;
  const old = OLD_STATUS_EVENT.exec(content);
  if (old !== null) return old[1] !== undefined ? "settled" : old[2] !== undefined ? "archived" : "working";
  return REOPENED_BY_EDIT.test(content) ? "working" : undefined;
}

/** A workroom event an owner wrote in the span. */
export interface OwnerEvent {
  readonly taskId: string;
  readonly task: { readonly ref: string; readonly title: string; readonly home: string | null };
  readonly room: string;
  readonly seq: number;
  readonly by: string;
  readonly at: Date;
  readonly content: string;
  readonly metadata: Record<string, unknown>;
}

/** A `task_decisions` row. */
export interface DecisionRow {
  readonly taskId: string;
  readonly decision: TaskDecision;
  readonly request: string | null;
  readonly note: string | null;
  readonly at: Date;
}

/** An ask in a workroom: what the Task waited for from `seq` on. */
export interface AskEvent {
  readonly room: string;
  readonly seq: number;
  readonly note: string | null;
}

const cut = (text: string | null): string | null =>
  text === null || text.length <= FLOW_TEXT_LIMIT ? text : `${text.slice(0, FLOW_TEXT_LIMIT - 1)}…`;

/**
 * The answers and decisions among the events, the latest first. An answer answers the last ask before it in its
 * workroom (by `conv_seq`, so an ask from an earlier day, or asked again since, is read right).
 */
export function decisionRecords(events: readonly OwnerEvent[], rows: readonly DecisionRow[], asks: readonly AskEvent[]): DayDecisionDto[] {
  const asksByRoom = new Map<string, AskEvent[]>();
  for (const ask of asks.toSorted((one, other) => one.seq - other.seq)) {
    const list = asksByRoom.get(ask.room);
    if (list === undefined) asksByRoom.set(ask.room, [ask]);
    else list.push(ask);
  }
  const askBefore = (room: string, seq: number): string | null =>
    (asksByRoom.get(room) ?? []).findLast((ask) => ask.seq < seq)?.note ?? null;
  const out: DayDecisionDto[] = [];
  for (const event of events) {
    const change = readEvent(event.content, event.metadata).changes[0];
    const base = { ref: `${event.task.ref}:${event.seq}`, task: event.task, by: event.by, at: event.at.toISOString() };
    if (change?.kind === "answered") {
      out.push({ kind: "answered", ...base, request: cut(askBefore(event.room, event.seq)), text: change.text });
    } else if (change?.kind === "decided") {
      const row = rows.find((each) => each.taskId === event.taskId && each.decision === change.decision && each.at.getTime() === event.at.getTime());
      out.push({ kind: change.decision, ...base, request: cut(row?.request ?? askBefore(event.room, event.seq)), text: cut(row?.note ?? null) });
    }
  }
  return out.toSorted(latestFirst);
}

/** Each Home's address as the reader writes it. */
async function homeTargets(tx: DbTx, actorId: string, ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => id !== null))];
  if (unique.length === 0) return new Map();
  const rows = await tx.select({ id: conversations.id, target: targetFor(actorId) }).from(conversations).where(inArray(conversations.id, unique));
  return new Map(rows.map((row) => [row.id, row.target]));
}

/** `GET /api/day`: the Docs changed and the owners' decisions in the span that the reader sees, the latest first. */
export async function getDayRecords(db: DbPool, actor: Pick<Actor, "id">, query: TaskDayQuery): Promise<DayRecordsResponse> {
  const { since, until } = spanOf(query);
  return db.transaction(async (tx) => {
    const seen = visibleTo(actor.id);
    // What the server wrote under the owner's name is nobody's change or decision.
    const someones = sql`NOT (${messages.metadata} @> ${JSON.stringify(BY_SERVER)}::jsonb)`;
    const lastWritten = max(docVersions.createdAt);
    const groups = await tx
      .select({
        docId: docVersions.docId,
        author: actors.handle,
        count: count(),
        first: min(docVersions.version),
        last: max(docVersions.version),
        at: lastWritten,
      })
      .from(docVersions)
      .innerJoin(docs, eq(docs.id, docVersions.docId))
      .innerJoin(conversations, eq(conversations.id, docs.conversationId))
      .innerJoin(root, isRootOfConversation)
      .innerJoin(actors, eq(actors.id, docVersions.authorId))
      .where(and(gte(docVersions.createdAt, since), lt(docVersions.createdAt, until), seen))
      .groupBy(docVersions.docId, actors.handle);
    const statusRows = await tx
      .select({ docId: docs.id, by: actors.handle, at: messages.createdAt, content: messages.content, metadata: messages.metadata })
      .from(messages)
      .innerJoin(docs, eq(docs.conversationId, messages.conversationId))
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .innerJoin(root, isRootOfConversation)
      .innerJoin(actors, eq(actors.id, messages.senderId))
      .where(and(
        eq(messages.kind, "event"), gte(messages.createdAt, since), lt(messages.createdAt, until), seen, someones,
        sql`(${messages.metadata} ? ${DOC_STATUS_EVENT_KEY} OR ${messages.content} ~ ${OLD_STATUS_EVENT.source} OR ${messages.content} ~ ${REOPENED_BY_EDIT.source})`,
      ));
    const statuses: StatusEvent[] = statusRows.flatMap((row) => {
      const status = statusOfEvent(row.content, row.metadata);
      return status === undefined ? [] : [{ docId: row.docId, status, by: row.by, at: row.at }];
    });
    const docIds = [...new Set([...groups.map((each) => each.docId), ...statuses.map((each) => each.docId)])];
    const docRows = docIds.length === 0 ? [] : await tx
      .select({ id: docs.id, number: docs.docNumber, title: docs.title, status: docs.status, homeId: conversations.parentConversationId })
      .from(docs)
      .innerJoin(conversations, eq(conversations.id, docs.conversationId))
      .where(inArray(docs.id, docIds));

    const events = await tx
      .select({
        taskId: tasks.id, number: tasks.taskNumber, title: tasks.title, homeId: conversations.parentConversationId,
        room: messages.conversationId, seq: messages.convSeq, by: actors.handle, at: messages.createdAt,
        content: messages.content, metadata: messages.metadata,
      })
      .from(messages)
      .innerJoin(tasks, eq(tasks.workroomConversationId, messages.conversationId))
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .innerJoin(root, isRootOfConversation)
      .innerJoin(actors, and(eq(actors.id, messages.senderId), humanOwnerRows))
      .where(and(
        eq(messages.kind, "event"), gte(messages.createdAt, since), lt(messages.createdAt, until), seen, someones,
        sql`${messages.content} ~ '^(answered: |approved|declined)'`,
      ))
      .orderBy(desc(messages.createdAt), desc(messages.convSeq))
      .limit(DAY_RECORDS_LIMIT + 1);
    const shownEvents = events.slice(0, DAY_RECORDS_LIMIT);
    const taskIds = [...new Set(shownEvents.map((each) => each.taskId))];
    const rooms = [...new Set(shownEvents.map((each) => each.room))];
    const rows = taskIds.length === 0 ? [] : await tx
      .select({ taskId: taskDecisions.taskId, decision: taskDecisions.decision, request: taskDecisions.request, note: taskDecisions.note, at: taskDecisions.decidedAt })
      .from(taskDecisions)
      .where(and(inArray(taskDecisions.taskId, taskIds), gte(taskDecisions.decidedAt, since), lt(taskDecisions.decidedAt, until)));
    const askRows = rooms.length === 0 ? [] : await tx
      .select({ room: messages.conversationId, seq: messages.convSeq, content: messages.content, metadata: messages.metadata })
      .from(messages)
      .where(and(inArray(messages.conversationId, rooms), eq(messages.kind, "event"), lt(messages.createdAt, until), sql`${messages.content} LIKE '%waits for %'`))
      .orderBy(asc(messages.convSeq));
    const asks: AskEvent[] = askRows.flatMap((row) => {
      const asked = readEvent(row.content, row.metadata).changes.find((change) => change.kind === "asked");
      return asked?.kind === "asked" ? [{ room: row.room, seq: row.seq, note: asked.note }] : [];
    });

    const homes = await homeTargets(tx, actor.id, [...docRows.map((each) => each.homeId), ...shownEvents.map((each) => each.homeId)]);
    const homeOf = (id: string | null): string | null => (id === null ? null : (homes.get(id) ?? null));
    const about = new Map(docRows.map((row) => [row.id, { ref: `D-${row.number}`, title: row.title, status: row.status, home: homeOf(row.homeId) }]));
    const allDocs = docRecords(groups.map((each) => ({ ...each, first: each.first ?? 1, last: each.last ?? 1, at: each.at ?? since })), statuses, about);
    const decisions = decisionRecords(
      shownEvents.map((each) => ({ ...each, task: { ref: `T-${each.number}`, title: each.title, home: homeOf(each.homeId) } })),
      rows,
      asks,
    );
    return {
      since: since.toISOString(),
      until: until.toISOString(),
      docs: allDocs.slice(0, DAY_RECORDS_LIMIT),
      decisions,
      truncated: allDocs.length > DAY_RECORDS_LIMIT || events.length > DAY_RECORDS_LIMIT,
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
