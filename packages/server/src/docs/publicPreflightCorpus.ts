/**
 * The private history a Doc's public-preview preflight reads (`publicPreflight.ts`): the chat messages of the private
 * channels and DMs the caller sees, newest first, within the scan budget, and the short-lived sharing of that read
 * between preflights of several drafts asked at about the same time (T-735).
 */

import { and, desc, eq, inArray, sql } from "drizzle-orm";

import type { DbPool } from "../db/client.ts";
import { messages } from "../db/schema.ts";
import type { PreflightBudget } from "./publicPreflight.ts";

/** The private history a scan reads, bounded by the budget, lowercased once. */
export interface PrivateCorpus {
  readonly messages: readonly { readonly msgLower: string; readonly whole: boolean }[];
  /** Whether any bound cut what was read: the scan then warns that it could not read everything. */
  readonly budgetExceeded: boolean;
}

/**
 * Reads the private history visible to the caller for a scan: at most one bounded SQL query (capped by
 * `budget.maxConversations`, `budget.maxMessages`, SQL `left(..., budget.maxMessageChars)`), then cut to
 * `budget.maxCorpusChars` in memory. Undefined when no visible private conversation has a message.
 */
export async function loadPrivateCorpus(
  db: DbPool,
  visiblePrivateConversations: readonly { readonly id: string; readonly lastSeq: number }[],
  budget: PreflightBudget,
): Promise<PrivateCorpus | undefined> {
  const activeConversations = visiblePrivateConversations
    .filter((conversation) => conversation.lastSeq > 0)
    .toSorted((a, b) => b.lastSeq - a.lastSeq || a.id.localeCompare(b.id));
  if (activeConversations.length === 0) return undefined;

  let budgetExceeded = activeConversations.length > budget.maxConversations;
  const targetConversationIds = activeConversations.slice(0, budget.maxConversations).map((conversation) => conversation.id);

  // Single bounded DB query: never issues per-batch unindexed `OR strpos(...)` full scans.
  const rows = await db
    .select({
      excerpt: sql<string>`left(${messages.content}, ${budget.maxMessageChars})`,
      fullLength: sql<number>`char_length(${messages.content})::int`,
    })
    .from(messages)
    .where(and(eq(messages.kind, "chat"), inArray(messages.conversationId, targetConversationIds)))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(budget.maxMessages + 1);

  if (rows.length > budget.maxMessages) {
    budgetExceeded = true;
  }
  const read: { msgLower: string; whole: boolean }[] = [];
  let scannedChars = 0;
  for (const row of rows.slice(0, budget.maxMessages)) {
    if (row.fullLength > budget.maxMessageChars) {
      budgetExceeded = true;
    }
    const remaining = budget.maxCorpusChars - scannedChars;
    if (remaining <= 0) {
      budgetExceeded = true;
      break;
    }
    let slice = row.excerpt;
    let truncatedByCorpus = false;
    if (slice.length > remaining) {
      slice = slice.slice(0, remaining);
      truncatedByCorpus = true;
      budgetExceeded = true;
    }
    scannedChars += slice.length;
    read.push({ msgLower: slice.toLowerCase(), whole: !truncatedByCorpus && row.fullLength <= budget.maxMessageChars });
  }
  return { messages: read, budgetExceeded };
}

/**
 * Preflights of several drafts for the same person at about the same time (a request to publish many Docs is reviewed
 * as one page, each Doc read on its own) read the same private history: they share one read. It is keyed by the
 * caller, the budget and the watermark of every visible private conversation (`lastSeq`), so any new message there is
 * read afresh, and is kept only briefly. Preflights inside a transaction (publishing, approving) read their own.
 */
const SHARED_CORPUS_MS = 15_000;
const SHARED_CORPUS_ENTRIES = 4;
const sharedCorpora = new Map<string, { readonly at: number; readonly corpus: Promise<PrivateCorpus | undefined> }>();

export function sharedPrivateCorpus(key: string, load: () => Promise<PrivateCorpus | undefined>): Promise<PrivateCorpus | undefined> {
  const now = Date.now();
  for (const [each, entry] of sharedCorpora) {
    if (now - entry.at > SHARED_CORPUS_MS) sharedCorpora.delete(each);
  }
  const kept = sharedCorpora.get(key);
  if (kept !== undefined) return kept.corpus;
  const corpus = load();
  // A failed read is not kept: the next preflight reads again.
  corpus.catch(() => {
    if (sharedCorpora.get(key)?.corpus === corpus) sharedCorpora.delete(key);
  });
  sharedCorpora.set(key, { at: now, corpus });
  while (sharedCorpora.size > SHARED_CORPUS_ENTRIES) {
    const oldest = sharedCorpora.keys().next().value;
    if (oldest === undefined) break;
    sharedCorpora.delete(oldest);
  }
  return corpus;
}

/** Forgets every shared read (for tests, through `clearPublicationPreflightCache`). */
export function clearSharedPrivateCorpora(): void {
  sharedCorpora.clear();
}
