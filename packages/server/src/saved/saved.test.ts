import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { SAVED_PAGE_SIZE, type SavedIdsResponse, type SavedListResponse, type SavedRef, type UnsaveResponse } from "@pier/shared/protocol";

import type { Database } from "../db/client.ts";
import { conversationMembers, messages, readStates, savedMessages } from "../db/schema.ts";
import { createActor, createConversation, createPgliteDatabase, seedWorkspace, type TestActor, type Workspace } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient } from "../http/testing.ts";

let database: Database;
let api: ApiClient;
let workspace: Workspace;

beforeAll(async () => {
  database = await createPgliteDatabase();
  api = apiClient(createApp({ db: database.db, isDraining: () => false }));
});
afterAll(async () => {
  await database.close();
});
beforeEach(async () => {
  workspace = await database.db.transaction(seedWorkspace);
});

const save = (caller: TestActor, messageId: string) => api.call<SavedRef>(caller.token, "POST", "/api/saved", { body: { message_id: messageId } });
const unsave = (caller: TestActor, id: string) => api.call<UnsaveResponse>(caller.token, "DELETE", `/api/saved/${id}`);
const ids = async (caller: TestActor) => (await api.call<SavedIdsResponse>(caller.token, "GET", "/api/saved/ids")).body.saved;
const list = (caller: TestActor, before?: string) =>
  api.call<SavedListResponse>(caller.token, "GET", `/api/saved${before === undefined ? "" : `?before=${encodeURIComponent(before)}`}`);

async function sendTo(caller: TestActor, target: string, content: string): Promise<string> {
  const sent = await api.send(caller, target, { content, force: true });
  expect(sent.status, JSON.stringify(sent.body)).toBe(201);
  return sent.body.message.id;
}

describe("saved messages", () => {
  it("saves a message once, lists it with where it was said, and removes it by the save's id", async () => {
    const messageId = await sendTo(workspace.agent, `#${workspace.channelName}`, "keep this decision");

    const first = await save(workspace.owner, messageId);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({ id: expect.any(String), message_id: messageId, saved_at: expect.any(String) });
    const again = await save(workspace.owner, messageId);
    expect(again.body).toEqual(first.body);

    expect(await ids(workspace.owner)).toEqual({ [messageId]: first.body.id });
    const listed = await list(workspace.owner);
    expect(listed.status).toBe(200);
    expect(listed.body.next_cursor).toBeUndefined();
    expect(listed.body.items).toEqual([
      {
        id: first.body.id,
        saved_at: first.body.saved_at,
        conversation: expect.objectContaining({ id: workspace.channelId, target: `#${workspace.channelName}` }),
        message: expect.objectContaining({ id: messageId, content: "keep this decision", sender_handle: workspace.agent.handle }),
      },
    ]);

    // Only one's own: another actor sees none of it and cannot remove it.
    expect(await ids(workspace.agent)).toEqual({});
    expect((await unsave(workspace.agent, first.body.id)).body).toEqual({ id: first.body.id, removed: false });
    expect(await ids(workspace.owner)).toEqual({ [messageId]: first.body.id });

    expect((await unsave(workspace.owner, first.body.id)).body).toEqual({ id: first.body.id, removed: true });
    expect((await unsave(workspace.owner, first.body.id)).body).toEqual({ id: first.body.id, removed: false });
    expect((await list(workspace.owner)).body.items).toEqual([]);
  });

  it("saves a thread's reply and lists it in the thread, without marking anything read", async () => {
    await sendTo(workspace.agent, `#${workspace.channelName}`, "root");
    const replyId = await sendTo(workspace.agent, `#${workspace.channelName}:1`, "a reply worth keeping");
    const before = await database.db.select().from(readStates).where(eq(readStates.actorId, workspace.ownerId));

    expect((await save(workspace.owner, replyId)).status).toBe(200);
    const [item] = (await list(workspace.owner)).body.items;
    expect(item?.conversation).toMatchObject({ kind: "thread", target: `#${workspace.channelName}:1` });
    expect(item?.message?.conv_seq).toBe(1);

    expect(await database.db.select().from(readStates).where(eq(readStates.actorId, workspace.ownerId))).toEqual(before);
  });

  it("refuses a message the caller cannot see, including a direct conversation the owner only looks on at", async () => {
    const other = await database.db.transaction((tx) => createActor(tx, "agent"));
    const hidden = await database.db.transaction((tx) => createConversation(tx, { kind: "private" }, [workspace.agentId]));
    const privateId = await sendTo(workspace.agent, `#${hidden.name ?? ""}`, "not for the owner");
    const dmId = await sendTo(workspace.agent, `@${other.handle}`, "between two agents");

    for (const id of [privateId, dmId, "00000000-0000-4000-8000-000000000000", "not-a-uuid"]) {
      const refused = await save(workspace.owner, id);
      expect(refused.status, id).toBe(404);
      expect(refused.error?.code).toBe("CONVERSATION_NOT_FOUND");
    }
    expect((await api.call(workspace.owner.token, "POST", "/api/saved", { body: { message: privateId } })).status).toBe(400);
    expect(await ids(workspace.owner)).toEqual({});
  });

  it("keeps a save whose message went out of sight or was deleted, shown without it, and still removable", async () => {
    const shared = await database.db.transaction((tx) => createConversation(tx, { kind: "private" }, [workspace.ownerId, workspace.agentId]));
    const leftId = await sendTo(workspace.agent, `#${shared.name ?? ""}`, "said while the owner was in");
    const deletedId = await sendTo(workspace.agent, `#${workspace.channelName}`, "about to go");
    const leftSave = (await save(workspace.owner, leftId)).body;
    const deletedSave = (await save(workspace.owner, deletedId)).body;

    await database.db
      .delete(conversationMembers)
      .where(and(eq(conversationMembers.conversationId, shared.id), eq(conversationMembers.actorId, workspace.ownerId)));
    await database.db.delete(messages).where(eq(messages.id, deletedId));

    expect(await ids(workspace.owner)).toEqual({});
    const listed = (await list(workspace.owner)).body.items;
    expect(listed).toEqual([
      { id: deletedSave.id, saved_at: deletedSave.saved_at },
      { id: leftSave.id, saved_at: leftSave.saved_at },
    ]);
    expect((await unsave(workspace.owner, leftSave.id)).body.removed).toBe(true);
    expect((await unsave(workspace.owner, deletedSave.id)).body.removed).toBe(true);
    expect((await list(workspace.owner)).body.items).toEqual([]);
  });

  it("pages the newest first, by time and then id, without losing or repeating saves made in the same instant", async () => {
    const count = SAVED_PAGE_SIZE + 5;
    const messageIds: string[] = [];
    for (let index = 0; index < count; index += 1) {
      messageIds.push(await sendTo(workspace.agent, `#${workspace.channelName}`, `message ${index}`));
    }
    // Half of them saved in the same microsecond, the rest a millisecond apart, the later ones newer.
    await database.db.insert(savedMessages).values(
      messageIds.map((messageId, index) => ({
        actorId: workspace.ownerId,
        messageId,
        savedAt: sql`timestamptz '2026-12-12 10:00:00.123456+00' + ${index < count / 2 ? 0 : index} * interval '1 millisecond'`,
      })),
    );

    const first = await list(workspace.owner);
    expect(first.body.items).toHaveLength(SAVED_PAGE_SIZE);
    expect(first.body.next_cursor).toEqual(expect.any(String));
    const second = await list(workspace.owner, first.body.next_cursor);
    expect(second.body.next_cursor).toBeUndefined();
    const seen = [...first.body.items, ...second.body.items].map((item) => item.message?.id);
    expect(new Set(seen).size).toBe(count);
    expect(seen.slice(0, 3)).toEqual(messageIds.slice(-3).toReversed());

    expect((await list(workspace.owner, "nonsense")).status).toBe(400);
  });
});
