/**
 * Who manages channels (docs/DESIGN.md §4.5, item 6): a person who is an owner, everywhere; and an agent an owner
 * made an admin, in the channels it can see. A private channel such an agent is not in is, to it, one that does not
 * exist. This is no boundary between Runs on one machine: it keeps agents that are not admins from managing channels
 * by mistake, and every change it makes is recorded in the channel.
 *
 * An owner sets an agent's role to admin or back to member under Manage → Agents (`PATCH /api/agents/:handle {role}`,
 * human owners only, so no agent changes its own role or another's). It is `actors.role`; nothing else is stored. The
 * role is read fresh on every request, so a Run is refused on its next request after the role is withdrawn.
 *
 * An admin agent may: create channels (`pier channels create`; it always joins, and the owner joins as channel
 * admin), rename them, add and remove members (`pier channels add|remove`; not an owner, but other admin agents and
 * itself), bind a guide, turn another agent's watching of a channel on or off (not of a Thread; the target must
 * already be a member), and read the member list of channels it sees. All of it only in channels it sees
 * (`visibleTo`): a private channel it is not in, asked for by its current or a former name, gets the same status,
 * code and body as one that does not exist, so it cannot add itself either. A guide's Doc is looked up the same way.
 * Owners keep the visibility each operation had for them (renaming already checked `visibleTo`). Archiving and
 * deleting channels are not given to admin agents. Elsewhere (stopping Runs, side questions, limit resets, approving
 * Tasks, memory, background processes) admin needs a person, and an admin agent gets what a member agent gets
 * (pinned by channelAdmin.test.ts); only reading machines' runtime usage (T-407) and Runs' transcripts (T-408) are
 * also open to admin agents. Creating agents, changing models, moving agents and pausing machines it asks an owner to
 * approve (tasks/waitingAction.ts).
 * `GET /api/actors` carries `role`, and `pier actors` marks owners and admins, so members know whom to ask.
 *
 * Every such change leaves an event in the channel, sent by whoever acted, a person too: "created #x (private) with
 * @a", "added @a to #x", "removed @a from #x" / "left #x", "set D-n as the guide of #x" / "removed the guide of #x",
 * "set @a to watch #x" / "set @a to standby in #x" (only when changed for someone else). A retry that changes nothing
 * records nothing. The rename event still counts as unread. When a Run acts, `holdRunLive` is called in the same
 * transaction (§6 rule 4). The receipt for leaving a private channel oneself carries no member list (`members: null`).
 */

import { eq } from "drizzle-orm";

import type { MessageDto } from "@pier/shared/protocol";

import { isOwner } from "../auth/permissions.ts";
import type { Actor } from "../auth/tokens.ts";
import type { DbTx } from "../db/client.ts";
import { actors } from "../db/schema.ts";
import { appendMessage } from "../messages/appendMessage.ts";
import { toMessageDto } from "../messages/queries.ts";
import { holdRunLive, wakeDepthOf } from "../runs/liveRun.ts";
import { visibleTo } from "./access.ts";

type Caller = Pick<Actor, "id" | "kind" | "role" | "run">;

/** Owners can manage memberships and guides across channels. Other managers see only their usual scope. */
export const managedVisibility = (caller: Caller) => isOwner(caller) ? undefined : visibleTo(caller.id);

/**
 * Keeps the caller's Run live until the transaction ends, when a Run makes the change (docs/DESIGN.md §6, red line 4),
 * and gives the hop the record is at.
 */
export async function holdCaller(tx: DbTx, caller: Caller): Promise<number> {
  const run = caller.run === undefined ? undefined : await holdRunLive(tx, caller.run.id);
  return wakeDepthOf(caller, run);
}

/**
 * Records a change to a channel in it: an event from whoever made it. It counts as no unread, never asks anyone to
 * read on before speaking, and wakes nobody (an event in a channel never does). Write it in the same transaction as
 * the change, after taking the channel's conversation lock and before locking its row, as renaming does.
 */
export async function recordChannelChange(
  tx: DbTx,
  caller: Pick<Actor, "id">,
  conversationId: string,
  content: string,
  wakeDepth: number,
): Promise<MessageDto> {
  const stored = await appendMessage(tx, {
    conversationId,
    senderId: caller.id,
    kind: "event",
    content,
    wakeDepth,
    countsUnread: false,
    breaksFreshness: false,
  });
  const [sender] = await tx.select({ handle: actors.handle }).from(actors).where(eq(actors.id, caller.id));
  return toMessageDto({ ...stored, senderHandle: sender?.handle ?? "" });
}
