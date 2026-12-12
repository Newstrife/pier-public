import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Database } from "../db/client.ts";
import { actors, conversationMembers, conversations, docs, messages, readStates } from "../db/schema.ts";
import { createActor, createConversation, createPgliteDatabase, seedWorkspace, type Workspace } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient } from "../http/testing.ts";

let database: Database;
let api: ApiClient;
let workspace: Workspace;
const channelsChangedFor: (string | undefined)[] = [];
const docChangedFor: (string | undefined)[] = [];
const actorsChangedFor: (string | undefined)[] = [];
const inboxChangedFor: string[] = [];

beforeAll(async () => {
  database = await createPgliteDatabase();
  api = apiClient(
    createApp({
      db: database.db,
      isDraining: () => false,
      onChannelsChanged: (actorId) => channelsChangedFor.push(actorId),
      onDocChanged: (actorId) => docChangedFor.push(actorId),
      onActorsChanged: (actorId) => actorsChangedFor.push(actorId),
      onInboxChanged: (actorId) => inboxChangedFor.push(actorId),
    }),
  );
});
afterAll(async () => {
  await database.close();
});
beforeEach(async () => {
  workspace = await database.db.transaction(seedWorkspace);
  channelsChangedFor.length = 0;
  docChangedFor.length = 0;
  actorsChangedFor.length = 0;
  inboxChangedFor.length = 0;
});

const channel = (memberIds: readonly string[] = []) =>
  database.db.transaction((tx) => createConversation(tx, { kind: "channel" }, memberIds));

const positionsOf = async (caller: Workspace["owner"], ids: readonly string[]) => {
  const listed = (await api.channels(caller)).body.channels;
  return ids.map((id) => listed.find((c) => c.id === id)?.sidebar_position);
};

const stateOf = async (actorId: string, conversationId: string) =>
  (
    await database.db
      .select()
      .from(readStates)
      .where(and(eq(readStates.actorId, actorId), eq(readStates.targetKind, "conv"), eq(readStates.targetId, conversationId)))
  )[0];

describe("putting a sidebar section in order (read_states.sidebar_position)", () => {
  it("places channels by their index for the caller only, leaves unread and following as they were, and tells only the caller", async () => {
    const other = await database.db.transaction((tx) => createActor(tx, "human"));
    const a = await channel([workspace.ownerId]);
    const b = await channel();
    const c = await channel([workspace.ownerId]);
    expect((await api.send(workspace.owner, `#${b.name}`, "Before anyone ordered anything.")).status).toBe(201);
    const unreadBefore = (await api.inbox(workspace.owner)).body.entries.map((e) => [e.conversation.target, e.unread]);

    const ordered = await api.sidebarOrder(workspace.owner, { section: "channels", targets: [c.id, `#${b.name}`, a.id] });
    expect(ordered.status, JSON.stringify(ordered.body)).toBe(200);
    expect(ordered.body).toEqual({ section: "channels", placed: [c.id, `#${b.name}`, a.id], skipped: [] });
    expect(channelsChangedFor).toEqual([workspace.ownerId]);
    expect(actorsChangedFor).toEqual([]);
    expect(docChangedFor).toEqual([]);
    expect(inboxChangedFor).toEqual([]);

    expect(await positionsOf(workspace.owner, [a.id, b.id, c.id])).toEqual([2, 1, 0]);
    expect(await positionsOf(other, [a.id, b.id, c.id])).toEqual([null, null, null]);

    // Placing the unjoined #b made its first read-state row, with pinning's defaults: nothing reads differently.
    expect(await stateOf(workspace.ownerId, b.id)).toMatchObject({ following: true, lastReadSeq: 0, pinnedAt: null, sidebarPosition: 1 });
    expect((await api.inbox(workspace.owner)).body.entries.map((e) => [e.conversation.target, e.unread])).toEqual(unreadBefore);
    expect(
      await database.db.select().from(conversationMembers).where(and(eq(conversationMembers.conversationId, b.id), eq(conversationMembers.actorId, workspace.ownerId))),
    ).toEqual([]);
  });

  it("keeps the place of rows the order leaves out, counts a row named twice once, and skips what is not in the section", async () => {
    const a = await channel([workspace.ownerId]);
    const b = await channel([workspace.ownerId]);
    const c = await channel([workspace.ownerId]);
    const pinned = await channel([workspace.ownerId]);
    const archived = await channel([workspace.ownerId]);
    const hidden = await database.db.transaction((tx) => createConversation(tx, { kind: "private" }, [workspace.agentId]));
    expect((await api.pin(workspace.owner, pinned.id, true)).status).toBe(200);
    await database.db.update(conversations).set({ archivedAt: new Date() }).where(eq(conversations.id, archived.id));

    expect((await api.sidebarOrder(workspace.owner, { section: "channels", targets: [a.id, b.id, c.id] })).status).toBe(200);
    // Another page that has not loaded #a orders only #c and #b: #a keeps 0.
    const partial = await api.sidebarOrder(workspace.owner, {
      section: "channels",
      targets: [c.id, b.id, c.id, pinned.id, archived.id, hidden.id, `T-1`, `#no-such-channel`, workspace.channelId],
    });
    expect(partial.status, JSON.stringify(partial.body)).toBe(200);
    expect(partial.body).toEqual({
      section: "channels",
      placed: [c.id, b.id, workspace.channelId],
      skipped: [c.id, pinned.id, archived.id, hidden.id, "T-1", "#no-such-channel"],
    });
    expect(await positionsOf(workspace.owner, [a.id, b.id, c.id, workspace.channelId])).toEqual([0, 1, 0, 8]);
    expect((await stateOf(workspace.ownerId, pinned.id))?.sidebarPosition).toBeNull();
    expect(await stateOf(workspace.agentId, hidden.id)).toBeUndefined();
    expect(await stateOf(workspace.ownerId, hidden.id)).toBeUndefined();

    // A section that is not one, or a target list that is not a list, is refused.
    expect((await api.sidebarOrder(workspace.owner, { section: "docs", targets: [] })).status).toBe(400);
    expect((await api.sidebarOrder(workspace.owner, { section: "channels", targets: a.id })).status).toBe(400);
    expect((await api.sidebarOrder(workspace.owner, { section: "channels", targets: [] })).body).toEqual({
      section: "channels",
      placed: [],
      skipped: [],
    });
  });

  it("clears the place only when pinning or unpinning moves the row to another section", async () => {
    const a = await channel([workspace.ownerId]);
    const b = await channel([workspace.ownerId]);
    expect((await api.sidebarOrder(workspace.owner, { section: "channels", targets: [b.id, a.id] })).status).toBe(200);

    // Unpinning what is not pinned keeps its place in Channels.
    expect((await api.pin(workspace.owner, a.id, false)).status).toBe(200);
    expect(await positionsOf(workspace.owner, [a.id, b.id])).toEqual([1, 0]);

    // Pinning moves it to the end of Pinned: its Channels place is gone.
    expect((await api.pin(workspace.owner, a.id, true)).status).toBe(200);
    expect(await positionsOf(workspace.owner, [a.id, b.id])).toEqual([null, 0]);
    expect((await api.sidebarOrder(workspace.owner, { section: "pinned", targets: [a.id] })).status).toBe(200);
    expect(await positionsOf(workspace.owner, [a.id])).toEqual([0]);

    // Pinning it again keeps its Pinned place; unpinning brings it back to the end of Channels.
    expect((await api.pin(workspace.owner, a.id, true)).status).toBe(200);
    expect(await positionsOf(workspace.owner, [a.id])).toEqual([0]);
    expect((await api.pin(workspace.owner, a.id, false)).status).toBe(200);
    expect(await positionsOf(workspace.owner, [a.id, b.id])).toEqual([null, 0]);
  });

  it("orders Pinned across channels, Docs and direct messages without making a direct message, and leaves a pure reader's Doc unread as it was", async () => {
    const writer = await database.db.transaction((tx) => createActor(tx, "human"));
    const stranger = await database.db.transaction((tx) => createActor(tx, "human"));
    const doc = (await api.createDoc(writer, { title: "Plan", home: `#${workspace.channelName}`, content: "One." })).body.doc;
    expect((await api.pin(workspace.owner, doc.ref, true)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 2));
    expect((await api.editDoc(writer, doc.ref, { edits: [{ old_text: "One.", new_text: "One.\n\nTwo." }] })).status).toBe(200);
    expect((await api.pin(workspace.owner, workspace.channelId, true)).status).toBe(200);
    const dm = await api.pin(workspace.owner, `@${workspace.agent.handle}`, true);
    expect(dm.status).toBe(200);
    const stateBefore = await stateOf(workspace.ownerId, doc.conversation_id);
    const unreadBefore = (await api.inbox(workspace.owner)).body.entries.find((e) => e.conversation.target === doc.ref);
    expect(unreadBefore).toMatchObject({ unread: 1 });
    const dmsBefore = await database.db.select({ id: conversations.id }).from(conversations).where(eq(conversations.kind, "dm"));
    channelsChangedFor.length = 0;
    actorsChangedFor.length = 0;
    docChangedFor.length = 0;

    const ordered = await api.sidebarOrder(workspace.owner, {
      section: "pinned",
      targets: [`@${workspace.agent.handle}`, doc.ref, `@${stranger.handle}`, workspace.channelId],
    });
    expect(ordered.status, JSON.stringify(ordered.body)).toBe(200);
    expect(ordered.body.skipped).toEqual([`@${stranger.handle}`]);
    expect(await database.db.select({ id: conversations.id }).from(conversations).where(eq(conversations.kind, "dm"))).toEqual(dmsBefore);
    expect(channelsChangedFor).toEqual([workspace.ownerId]);
    expect(actorsChangedFor).toEqual([workspace.ownerId]);
    expect(docChangedFor).toEqual([workspace.ownerId]);

    expect((await api.actors(workspace.owner)).body.actors.find((a) => a.id === workspace.agentId)?.sidebar_position).toBe(0);
    expect((await api.docs(workspace.owner)).body.docs.find((d) => d.id === doc.id)?.sidebar_position).toBe(1);
    expect((await api.doc(workspace.owner, doc.ref)).body.doc.sidebar_position).toBe(1);
    expect((await api.docs(writer)).body.docs.find((d) => d.id === doc.id)?.sidebar_position).toBeNull();
    expect(await positionsOf(workspace.owner, [workspace.channelId])).toEqual([3]);

    // The Doc's pin time, which is where a pure reader's unread starts, did not move; neither did its unread.
    const stateAfter = await stateOf(workspace.ownerId, doc.conversation_id);
    expect(stateAfter?.pinnedAt).toEqual(stateBefore?.pinnedAt);
    expect(stateAfter?.following).toBe(false);
    expect((await api.inbox(workspace.owner)).body.entries.find((e) => e.conversation.target === doc.ref)).toEqual(unreadBefore);

    // An archived Doc is no longer in Pinned.
    await database.db.update(docs).set({ status: "archived" }).where(eq(docs.id, doc.id));
    expect((await api.sidebarOrder(workspace.owner, { section: "pinned", targets: [doc.ref] })).body.skipped).toEqual([doc.ref]);
  });

  it("orders direct messages, making an empty one with whom the caller never wrote to, and skips archived agents and the caller", async () => {
    const alice = await database.db.transaction((tx) => createActor(tx, "human"));
    const archived = await database.db.transaction((tx) => createActor(tx, "agent"));
    await database.db.update(actors).set({ archivedAt: new Date() }).where(eq(actors.id, archived.id));
    const pinnedPeer = await database.db.transaction((tx) => createActor(tx, "human"));
    expect((await api.pin(workspace.owner, `@${pinnedPeer.handle}`, true)).status).toBe(200);
    actorsChangedFor.length = 0;
    inboxChangedFor.length = 0;

    const ordered = await api.sidebarOrder(workspace.owner, {
      section: "dms",
      targets: [`@${alice.handle}`, `@${archived.handle}`, `@${workspace.owner.handle}`, `@${pinnedPeer.handle}`, `@${workspace.agent.handle}`, "@nobody-here"],
    });
    expect(ordered.status, JSON.stringify(ordered.body)).toBe(200);
    expect(ordered.body).toEqual({
      section: "dms",
      placed: [`@${alice.handle}`, `@${workspace.agent.handle}`],
      skipped: [`@${archived.handle}`, `@${workspace.owner.handle}`, `@${pinnedPeer.handle}`, "@nobody-here"],
    });
    expect(actorsChangedFor).toEqual([workspace.ownerId]);
    expect(inboxChangedFor).toEqual([]);

    const listed = (await api.actors(workspace.owner)).body.actors;
    expect(listed.find((a) => a.id === alice.id)).toMatchObject({ pinned_at: null, sidebar_position: 0 });
    expect(listed.find((a) => a.id === workspace.agentId)).toMatchObject({ pinned_at: null, sidebar_position: 4 });
    expect(listed.find((a) => a.id === pinnedPeer.id)).toMatchObject({ pinned_at: expect.any(String), sidebar_position: null });
    expect((await api.actors(alice)).body.actors.find((a) => a.id === workspace.ownerId)?.sidebar_position).toBeNull();

    // The direct message with alice exists now, empty, and nobody has anything unread in it.
    const dmWithAlice = (await api.pin(workspace.owner, `@${alice.handle}`, false)).body.id;
    expect(await database.db.select().from(messages).where(eq(messages.conversationId, dmWithAlice))).toEqual([]);
    expect((await api.inbox(alice)).body.entries.some((e) => e.conversation.id === dmWithAlice)).toBe(false);
    expect(await stateOf(alice.id, dmWithAlice)).toBeUndefined();
  });
});
