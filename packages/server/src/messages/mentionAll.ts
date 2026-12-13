/**
 * `@all` (T-402): a person who writes it in a channel, or in a thread under one, mentions everyone in that channel
 * at the time, as if each had been named. Nobody else's `@all` means anything: an agent's would let one agent wake
 * a dozen, whose replies wake each other, and hops limit how long such a chain is, not how wide.
 *
 * - Who: the channel's members when the message is stored, less the sender and archived agents. It puts nobody in
 *   the channel, and in a public channel it does not reach those who see it without being in it.
 * - What it does: those it reaches are stored among the message's `mentions`, so it wakes, counts as a mention in
 *   their unread and lights up for them as any mention does, and goes by the same hops.
 * - What it does not: it makes nobody follow a thread. Only those the message names do, as before; one reached only
 *   by `@all` in a thread it does not follow gets that message alone, and the replies after it do not reach it.
 *
 * The message's metadata (`mention_all`) keeps how many it reached and whom it named, so that the thread made under
 * it later is followed by those named alone (`followNewThread`) and the page can show the `@all` as a mention.
 *
 * Only an `@all` in the body text counts (mentions.ts: not in code or a quote), and only in a channel or a thread
 * under one: in a DM, a Task's workroom or a Doc it is plain text. `all` is reserved: no actor may take it as a
 * handle (`isReservedHandle`), and it is left out of the handles that pull someone into a channel, so `@all` adds
 * nobody. One reached only by `@all` in a thread gets a read state that does not follow it (`notFollowing`, so the
 * cursor a delivery makes does not default to following), where the inbox counts only what mentions them
 * (`isNewsWhereFollowedSql`); otherwise twenty agents in one thread would wake each other with every reply up to the
 * hop limit. The message carries `mention_all.count` as `mentions_all`, which the page shows the `@all` with; the
 * composer offers `@all` to a person in a channel or its threads, after the people a query matches, until the query
 * is `all`.
 */

import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";

import { MENTION_ALL, type ActorKind } from "@pier/shared/protocol";

import type { DbTx } from "../db/client.ts";
import { actors, conversationMembers, conversations } from "../db/schema.ts";

/** The metadata key of a message whose `@all` was worked out. */
export const MENTION_ALL_KEY = "mention_all";

export interface MentionAllMetadata {
  /** How many the `@all` reached. */
  readonly count: number;
  /** The ids of those the message names besides, who can see it: the ones that follow its thread. */
  readonly named: readonly string[];
}

/** The `mention_all` of a message's metadata, when its `@all` was worked out. */
export function mentionAllOf(metadata: Readonly<Record<string, unknown>> | null | undefined): MentionAllMetadata | undefined {
  const value = metadata?.[MENTION_ALL_KEY];
  if (typeof value !== "object" || value === null) return undefined;
  const { count, named } = value as { count?: unknown; named?: unknown };
  if (typeof count !== "number" || !Array.isArray(named) || !named.every((id) => typeof id === "string")) return undefined;
  return { count, named };
}

/** The handles a message names, `all` left out: it is nobody's handle. */
export const namedHandles = (handles: readonly string[]): string[] => handles.filter((handle) => handle !== MENTION_ALL);

/**
 * Everyone the sender's `@all` reaches in the conversation, by id; undefined when it reaches nobody because it does
 * not apply: the text has no `@all` (`handles` as `mentionedHandles` gives them), the sender is not a person, or the
 * conversation is not a channel nor a thread under one. Call it holding the channel's lock, so the members are
 * those the message is stored among.
 */
export async function everyoneMentioned(
  tx: DbTx,
  sender: { readonly id: string; readonly kind: ActorKind },
  conversation: { readonly kind: string; readonly rootId: string },
  handles: readonly string[],
): Promise<string[] | undefined> {
  if (sender.kind !== "human" || !handles.includes(MENTION_ALL)) return undefined;
  if (!["channel", "private", "thread"].includes(conversation.kind)) return undefined;
  const [channel] = await tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(eq(conversations.id, conversation.rootId), inArray(conversations.kind, ["channel", "private"])));
  if (channel === undefined) return undefined;
  const members = await tx
    .select({ id: actors.id })
    .from(conversationMembers)
    .innerJoin(actors, eq(actors.id, conversationMembers.actorId))
    .where(and(eq(conversationMembers.conversationId, channel.id), ne(actors.id, sender.id), isNull(actors.archivedAt)))
    .orderBy(asc(actors.id));
  return members.map((member) => member.id);
}
