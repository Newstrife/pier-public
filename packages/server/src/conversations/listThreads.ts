import { and, desc, eq, sql } from "drizzle-orm";

import type { ThreadsResponse } from "@pier/shared/protocol";

import { isOwnerWebSession } from "../auth/permissions.ts";
import type { Actor } from "../auth/tokens.ts";
import type { DbPool } from "../db/client.ts";
import { actors, conversations, messages } from "../db/schema.ts";
import { ConversationNotFoundError } from "../errors.ts";
import { findConversation, isThreadParent, parseTarget } from "./access.ts";

/** `GET /api/conversations/:target/threads` lists at most this many, under the newest messages. */
const MAX_THREADS_LISTED = 500;
/** How many of a thread's newest repliers `/threads` names, newest first. */
const MAX_REPLIERS_LISTED = 3;

/** The threads under the messages of a channel or a direct conversation, with total entries, real `chat` reply counts, the last reply's time and the newest repliers for each. */
export async function listThreads(db: DbPool, actor: Actor, targetText: string): Promise<ThreadsResponse> {
  const conversation = await findConversation(db, actor.id, parseTarget(targetText), { observe: isOwnerWebSession(actor) });
  if (conversation === undefined) throw new ConversationNotFoundError(targetText);
  if (!isThreadParent(conversation.kind)) return { threads: [] };

  const page = db.$with("thread_page").as(
    db.select({ id: conversations.id, seq: messages.convSeq, replies: conversations.lastSeq })
      .from(conversations)
      .innerJoin(messages, eq(messages.id, conversations.parentMessageId))
      .where(and(eq(conversations.kind, "thread"), eq(conversations.parentConversationId, conversation.id)))
      .orderBy(desc(messages.convSeq))
      .limit(MAX_THREADS_LISTED),
  );
  // Restrict the aggregates to this page even when most chat messages belong to other channels. One row per replier
  // first, so the newest repliers can be taken from it; the thread's totals are sums over those rows.
  const bySender = db
    .select({
      conversationId: messages.conversationId,
      handle: actors.handle,
      count: sql<number>`count(*)::int`.as("sender_count"),
      lastAt: sql<Date>`max(${messages.createdAt})`.as("sender_last_at"),
    })
    .from(messages)
    .innerJoin(actors, eq(actors.id, messages.senderId))
    .where(and(eq(messages.kind, "chat"), sql`${messages.conversationId} = ANY(ARRAY(SELECT ${page.id} FROM ${page}))`))
    .groupBy(messages.conversationId, actors.handle)
    .as("by_sender");
  const counts = db
    .select({
      conversationId: bySender.conversationId,
      count: sql<number>`sum(${bySender.count})::int`.as("chat_count"),
      lastAt: sql<string>`to_char(max(${bySender.lastAt}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`.as("last_reply_at"),
      repliers: sql<string[]>`(array_agg(${bySender.handle} ORDER BY ${bySender.lastAt} DESC, ${bySender.handle}))[1:${sql.raw(String(MAX_REPLIERS_LISTED))}]`.as("repliers"),
    })
    .from(bySender)
    .groupBy(bySender.conversationId)
    .as("reply_counts");
  const rows = await db
    .with(page)
    .select({
      id: page.id,
      seq: page.seq,
      replies: page.replies,
      chatReplies: sql<number>`coalesce(${counts.count}, 0)`,
      lastReplyAt: counts.lastAt,
      repliers: counts.repliers,
    })
    .from(page)
    .leftJoin(counts, eq(counts.conversationId, page.id))
    .orderBy(desc(page.seq));
  return {
    threads: rows.map(({ id, seq, replies, chatReplies, lastReplyAt, repliers }) => ({
      seq,
      // Archived channels release their `#name`: address their historical threads by immutable thread id. The target
      // of a direct conversation the owner looks on at is its id already, so its threads are `<id>:<seq>`.
      target: conversation.archivedAt === null ? `${conversation.target}:${seq}` : id,
      replies,
      chat_replies: chatReplies,
      last_reply_at: lastReplyAt ?? null,
      repliers: repliers ?? [],
    })),
  };
}
