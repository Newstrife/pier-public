import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { TaskDto } from "@pier/shared/protocol";

import type { Database } from "../db/client.ts";
import { conversationMembers, docPublications, messages, taskDecisions } from "../db/schema.ts";
import { createActor, createConversation, createPgliteDatabase, seedWorkspace, startRun, type TestActor, type Workspace } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient, type WebSessionCaller } from "../http/testing.ts";

let database: Database;
let workspace: Workspace;
let scout: TestActor;
let app: ReturnType<typeof createApp>;
let api: ApiClient;
let ownerWeb: WebSessionCaller;

type AsRun = { readonly token: string; readonly runId: string };
interface Held {
  readonly task: TaskDto;
  readonly asRun: AsRun;
}

beforeAll(async () => {
  database = await createPgliteDatabase();
  app = createApp({ db: database.db, isDraining: () => false });
  api = apiClient(app);
});
afterAll(async () => {
  await database.close();
});
beforeEach(async () => {
  workspace = await database.db.transaction(seedWorkspace);
  scout = await database.db.transaction(async (tx) => {
    const agent = await createActor(tx, "agent", { defaultRunnerId: workspace.runnerId, runtime: "claude" });
    await tx.insert(conversationMembers).values({ conversationId: workspace.channelId, actorId: agent.id });
    return agent;
  });
  ownerWeb = await api.webLogin(workspace.owner);
});

/** A Task the agent has, and the Task's own Run, which it asks from. */
async function taskOf(agent: TestActor = scout): Promise<Held> {
  const task = (await api.createTask(workspace.owner, { title: "Publish the series", home: `#${workspace.channelName}`, assignee: agent.handle })).body.task;
  const run = await database.db.transaction((tx) =>
    startRun(tx, workspace, { agentId: agent.id, taskId: task.id, targetConversationId: task.workroom_conversation_id, status: "running" }),
  );
  await api.updateTask(run.asRun, task.ref, { status: "in_progress" });
  return { task, asRun: run.asRun };
}

/** A Doc in the channel with a saved draft, saved by the agent. */
async function draftedDoc(content = "A public article."): Promise<{ readonly ref: string; readonly id: string; readonly conversationId: string }> {
  const doc = (await api.createDoc(workspace.owner, { title: "Internal title", content: "Internal notes", home: `#${workspace.channelName}` })).body.doc;
  const saved = await api.saveDocPublicationDraft(scout, doc.ref, { title: `Public ${doc.ref}`, content, expected_revision: 0 });
  expect(saved.status).toBe(200);
  return { ref: doc.ref, id: doc.id, conversationId: doc.conversation_id };
}

const ask = (held: Held, docs: readonly string[], asRun: AsRun = held.asRun) =>
  api.updateTask(asRun, held.task.ref, { status: "waiting", waiting_on: "approval", waiting_action: { kind: "publish_docs", docs } });

/** What the owner's page sends: for the request it read, each Doc with the warnings it showed. */
async function seen(held: Held): Promise<{ readonly waiting_event_id: string; readonly publish_ack: { doc_id: string; warnings_sha256: string | null }[] }> {
  const review = await api.taskWaitingAction(ownerWeb, held.task.ref);
  expect(review.status).toBe(200);
  const ack = [];
  for (const doc of review.body.docs ?? []) {
    const state = (await api.docPublication(ownerWeb, doc.ref)).body;
    ack.push({ doc_id: doc.doc_id, warnings_sha256: state.draft?.preflight.warnings_sha256 ?? null });
  }
  return { waiting_event_id: review.body.waiting_event_id, publish_ack: ack };
}

async function lastEvent(conversationId: string): Promise<string> {
  const [event] = await database.db
    .select({ content: messages.content })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.kind, "event")))
    .orderBy(desc(messages.convSeq))
    .limit(1);
  return event?.content ?? "";
}

const publicationsOf = async (docId: string): Promise<number> =>
  (await database.db.select({ id: docPublications.id }).from(docPublications).where(eq(docPublications.docId, docId))).length;

describe("asking to publish Docs", () => {
  it("holds each draft as it is, and names no Doc where the Task's audience reads", async () => {
    const held = await taskOf();
    const first = await draftedDoc();
    const second = await draftedDoc();
    const asked = await ask(held, [first.ref, second.ref]);
    expect(asked.status).toBe(200);
    expect(asked.body.task.status).toBe("waiting");
    expect(asked.body.task.waiting_action).toEqual({ kind: "publish_docs" });
    const note = asked.body.task.waiting_note ?? "";
    expect(note).toContain("2 Docs");
    expect(note).not.toContain(first.ref);
    expect(note).not.toContain("Public ");
    expect(asked.body.task.waiting_options?.map((option) => option.text)).toEqual(["Confirm warnings and publish 2 Docs", "Don't"]);

    const review = await api.taskWaitingAction(ownerWeb, held.task.ref);
    expect(review.body.kind).toBe("publish_docs");
    expect(review.body.unseen_docs).toBe(0);
    expect(review.body.docs?.map((doc) => [doc.ref, doc.doc_id, doc.new_link, doc.title])).toEqual([
      [first.ref, first.id, true, `Public ${first.ref}`],
      [second.ref, second.id, true, `Public ${second.ref}`],
    ]);
    // Only the owner reads it.
    expect((await api.taskWaitingAction(scout, held.task.ref)).status).toBe(403);
  });

  it("is asked only by the agent that has the Task, from its Run, for drafts it sees that nothing blocks", async () => {
    const held = await taskOf();
    const doc = await draftedDoc();
    expect((await ask(held, [doc.ref], { token: scout.token, runId: undefined as unknown as string })).status).toBe(403);
    expect((await api.updateTask(scout, held.task.ref, { status: "waiting", waiting_on: "approval", waiting_action: { kind: "publish_docs", docs: [doc.ref] } })).status).toBe(403);

    const bare = (await api.createDoc(workspace.owner, { title: "No draft", content: "x", home: `#${workspace.channelName}` })).body.doc;
    const noDraft = await ask(held, [doc.ref, bare.ref]);
    expect(noDraft.status).toBe(400);
    expect(noDraft.error?.message).toContain(`${bare.ref} has no public preview draft`);

    const blocked = await draftedDoc("Key: sk-ant-api03-1234567890abcdef123456");
    const refused = await ask(held, [blocked.ref]);
    expect(refused.status).toBe(400);
    expect(refused.error?.message).toContain("credential");

    expect((await ask(held, ["D-999999"])).status).toBe(400);
    expect((await ask(held, [doc.ref, doc.ref])).status).toBe(400);
  });
});

describe("approving it", () => {
  it("publishes every Doc from the owner's web session, with what was seen of each", async () => {
    const held = await taskOf();
    const first = await draftedDoc();
    const second = await draftedDoc("Write to someone@example.com for more.");
    await ask(held, [first.ref, second.ref]);
    const sent = await seen(held);
    expect(sent.publish_ack.find((each) => each.doc_id === second.id)?.warnings_sha256).toMatch(/^[0-9a-f]{64}$/);

    const approved = await api.decideTask(ownerWeb, held.task.ref, "approve", sent);
    expect(approved.status).toBe(200);
    expect(approved.body.task.status).toBe("in_progress");
    const said = await lastEvent(held.task.workroom_conversation_id);
    expect(said).toContain("Done: published 2 Docs, 2 with a new link.");
    expect(said).not.toContain(first.ref);
    expect(await lastEvent(first.conversationId)).toBe(`Published public preview #1 of ${first.ref} (from version 1), as asked in ${held.task.ref}`);

    for (const doc of [first, second]) {
      const state = (await api.docPublication(ownerWeb, doc.ref)).body;
      expect(state.published?.title).toBe(`Public ${doc.ref}`);
      const page = await app.request(state.public_link!.path!);
      expect(page.status).toBe(200);
    }
  });

  it("publishes contents and the articles they name in one approval, showing the reviewer which Doc each reference is", async () => {
    const held = await taskOf();
    const first = await draftedDoc("The first article.");
    const second = await draftedDoc("The second article.");
    const contents = await draftedDoc(`- ${first.ref}\n- ${second.ref}`);
    await ask(held, [first.ref, second.ref, contents.ref]);

    // Before approval neither article is live: the review names both references, the visitor preview neither.
    const before = (await api.docPublication(ownerWeb, contents.ref)).body.draft!;
    expect(before.doc_refs).toEqual([
      { ref: first.ref, line: 1, title: null },
      { ref: second.ref, line: 2, title: null },
    ]);
    expect(before.preview_html).not.toContain(first.ref);

    // Which of them is published first changes no warning, so the approval holds.
    const approved = await api.decideTask(ownerWeb, held.task.ref, "approve", await seen(held));
    expect(approved.status).toBe(200);
    expect(await lastEvent(held.task.workroom_conversation_id)).toContain("Done: published 3 Docs");

    const after = (await api.docPublication(ownerWeb, contents.ref)).body;
    expect(after.published?.doc_refs).toEqual([
      { ref: first.ref, line: 1, title: `Public ${first.ref}` },
      { ref: second.ref, line: 2, title: `Public ${second.ref}` },
    ]);
    const html = await (await app.request(after.public_link!.path!)).text();
    for (const doc of [first, second]) {
      const path = (await api.docPublication(ownerWeb, doc.ref)).body.public_link!.path!;
      expect(html).toContain(`<a class="pub-doc-link" href="${path}">Public ${doc.ref}</a>`);
    }
  });

  it("is refused before anything is recorded unless from the web session, naming each Doc once", async () => {
    const held = await taskOf();
    const first = await draftedDoc();
    const second = await draftedDoc();
    await ask(held, [first.ref, second.ref]);
    const sent = await seen(held);
    const decisions = async (): Promise<number> =>
      (await database.db.select({ id: taskDecisions.id }).from(taskDecisions).where(eq(taskDecisions.taskId, held.task.id))).length;

    // The owner's API token, as `pier task approve` uses.
    expect((await api.decideTask(workspace.owner, held.task.ref, "approve", sent)).status).toBe(403);
    expect((await api.decideTask(ownerWeb, held.task.ref, "approve", { waiting_event_id: sent.waiting_event_id })).status).toBe(409);
    expect((await api.decideTask(ownerWeb, held.task.ref, "approve", { ...sent, publish_ack: sent.publish_ack.slice(0, 1) })).status).toBe(409);
    expect((await api.decideTask(ownerWeb, held.task.ref, "approve", { ...sent, publish_ack: [sent.publish_ack[0], sent.publish_ack[0]] })).status).toBe(409);
    expect(await decisions()).toBe(0);
    expect((await api.taskWaitingAction(ownerWeb, held.task.ref)).body.waiting_event_id).toBe(sent.waiting_event_id);

    // Answered to discuss it first, it publishes nothing and decides nothing.
    expect((await api.answerTask(workspace.owner, held.task.ref, { answer: "Is the second one ready?", waiting_event_id: sent.waiting_event_id })).status).toBe(200);
    expect(await decisions()).toBe(0);
    expect(await publicationsOf(first.id)).toBe(0);
    await ask(held, [first.ref, second.ref]);

    // Declining needs none of it.
    expect((await api.decideTask(workspace.owner, held.task.ref, "decline", {})).status).toBe(200);
    expect(await decisions()).toBe(1);
    expect(await publicationsOf(first.id)).toBe(0);
  });

  it("publishes none when one Doc changed since it was asked, undoing those before it", async () => {
    const held = await taskOf();
    const docs = [await draftedDoc(), await draftedDoc()];
    // The later Doc by id is the one that changes, so the earlier one is published first and then undone.
    const [early, late] = docs.toSorted((a, b) => (a.id < b.id ? -1 : 1)) as [typeof docs[0], typeof docs[0]];
    await ask(held, [early.ref, late.ref]);
    const sent = await seen(held);
    expect((await api.taskWaitingAction(ownerWeb, held.task.ref)).body.docs?.map((doc) => doc.changed)).toEqual([false, false]);
    await api.saveDocPublicationDraft(scout, late.ref, { title: "Changed", content: "Changed text", expected_revision: 1 });
    // The list the page reads again when a Doc changes says which one, and names it by its draft's title now.
    const listed = (await api.taskWaitingAction(ownerWeb, held.task.ref)).body.docs ?? [];
    expect(listed.map((doc) => [doc.ref, doc.changed])).toEqual([
      [early.ref, false],
      [late.ref, true],
    ]);
    expect(listed[1]?.title).toBe("Changed");

    expect((await api.decideTask(ownerWeb, held.task.ref, "approve", sent)).status).toBe(200);
    expect(await lastEvent(held.task.workroom_conversation_id)).toContain("Not done: Doc 2 of 2 changed since it was asked");
    expect(await publicationsOf(early.id)).toBe(0);
    expect((await api.docPublication(ownerWeb, early.ref)).body.public_link).toBeNull();
    expect(await lastEvent(early.conversationId)).not.toContain("Published");
  });

  it("publishes none when a link was revoked, or the warnings differ from those confirmed", async () => {
    const held = await taskOf();
    const doc = await draftedDoc();
    const draft = (await api.docPublication(ownerWeb, doc.ref)).body.draft!;
    await api.publishDocPreview(ownerWeb, doc.ref, { draft_revision: draft.revision, content_sha256: draft.content_sha256, approval_nonce: draft.approval_nonce });
    await api.saveDocPublicationDraft(scout, doc.ref, { title: "Second edition", content: "Mail me at someone@example.com", expected_revision: 1 });
    await ask(held, [doc.ref]);
    expect((await api.taskWaitingAction(ownerWeb, held.task.ref)).body.docs?.[0]?.new_link).toBe(false);
    const sent = await seen(held);

    // Warnings not confirmed: nothing is published.
    expect((await api.decideTask(ownerWeb, held.task.ref, "approve", { ...sent, publish_ack: [{ doc_id: doc.id, warnings_sha256: null }] })).status).toBe(200);
    expect(await lastEvent(held.task.workroom_conversation_id)).toContain("Not done: Doc 1 of 1 has other preflight warnings than those you confirmed");
    expect(await publicationsOf(doc.id)).toBe(1);

    // Asked again, and the link revoked meanwhile: the old card cannot bring it back.
    await ask(held, [doc.ref]);
    const again = await seen(held);
    expect((await api.call(undefined, "POST", `/api/docs/${doc.ref}/publication/revoke`, { body: {}, headers: { authorization: `Bearer ${workspace.owner.token}` } })).status).toBe(200);
    expect((await api.taskWaitingAction(ownerWeb, held.task.ref)).body.docs?.[0]?.changed).toBe(true);
    expect((await api.decideTask(ownerWeb, held.task.ref, "approve", again)).status).toBe(200);
    expect(await lastEvent(held.task.workroom_conversation_id)).toContain("Not done: Doc 1 of 1 changed since it was asked");
    expect((await api.docPublication(ownerWeb, doc.ref)).body.public_link).toBeNull();
  });

  it("refuses what was seen of an earlier request once it is asked anew", async () => {
    const held = await taskOf();
    const doc = await draftedDoc();
    await ask(held, [doc.ref]);
    const stale = await seen(held);
    await api.saveDocPublicationDraft(scout, doc.ref, { title: "Fixed", content: "Fixed text", expected_revision: 1 });
    await ask(held, [doc.ref]);
    expect((await api.decideTask(ownerWeb, held.task.ref, "approve", stale)).status).toBe(409);
    const fresh = await seen(held);
    expect(fresh.waiting_event_id).not.toBe(stale.waiting_event_id);
    expect((await api.decideTask(ownerWeb, held.task.ref, "approve", fresh)).status).toBe(200);
    expect(await lastEvent(held.task.workroom_conversation_id)).toContain("Done: published 1 Doc, 1 with a new link.");
  });

  it("does nothing once the Task is handed to another agent", async () => {
    const held = await taskOf();
    const doc = await draftedDoc();
    await ask(held, [doc.ref]);
    const sent = await seen(held);
    const other = await database.db.transaction(async (tx) => {
      const agent = await createActor(tx, "agent", { defaultRunnerId: workspace.runnerId, runtime: "claude" });
      await tx.insert(conversationMembers).values({ conversationId: workspace.channelId, actorId: agent.id });
      return agent;
    });
    await api.updateTask(workspace.owner, held.task.ref, { assignee: other.handle });
    // Handed on, it is asked anew without the request: what was seen of it approves nothing.
    expect((await api.decideTask(ownerWeb, held.task.ref, "approve", sent)).status).toBe(409);
    expect((await api.taskWaitingAction(ownerWeb, held.task.ref)).status).toBe(409);
    expect(await publicationsOf(doc.id)).toBe(0);
  });
});

/** A line the owner wrote in a direct conversation the agent is not in, as in T-681: the agent's preflight passes it. */
async function ownersPrivateLine(): Promise<string> {
  const confidant = await database.db.transaction((tx) => createActor(tx, "human", { role: "member" }));
  const line = `pnpm --filter @example/cli build-${Math.random().toString(36).slice(2, 10)}`;
  expect((await api.send(workspace.owner, `@${confidant.handle}`, line)).status).toBe(201);
  return line;
}
const quoting = (line: string): string => ["An introduction.", "", "More text.", "", line].join("\n");
const recordOf = async (held: Held, reader: TestActor) => (await api.read(reader, held.task.ref)).body.messages.at(-1);
const agentInChannel = (): Promise<TestActor> =>
  database.db.transaction(async (tx) => {
    const agent = await createActor(tx, "agent", { defaultRunnerId: workspace.runnerId, runtime: "claude" });
    await tx.insert(conversationMembers).values({ conversationId: workspace.channelId, actorId: agent.id });
    return agent;
  });

describe("when preflight blocks it as the owner sees it (T-684)", () => {
  it("on declining, names the blocked Docs by place only and shows the agent that asked every blocked line", async () => {
    const line = await ownersPrivateLine();
    const held = await taskOf();
    const first = await draftedDoc(quoting(line));
    const clean = await draftedDoc();
    const third = await draftedDoc(quoting(line));
    // The agent's own preflight passes both drafts: it does not see the owner's direct conversation.
    expect((await api.docPublication(scout, first.ref)).body.draft?.preflight.blocked).toBe(false);
    expect((await ask(held, [first.ref, clean.ref, third.ref])).status).toBe(200);
    expect((await api.docPublication(ownerWeb, first.ref)).body.draft?.preflight.blocked).toBe(true);

    expect((await api.decideTask(ownerWeb, held.task.ref, "decline", {})).status).toBe(200);
    const said = await lastEvent(held.task.workroom_conversation_id);
    expect(said).toContain("Doc 1 and Doc 3 of 3 are blocked by preflight now");
    expect(said).toContain(`pier read ${held.task.ref}`);
    for (const hidden of [first.ref, third.ref, line]) expect(said).not.toContain(hidden);

    const record = await recordOf(held, scout);
    expect(record?.content).toBe(said);
    expect(record?.publish_blocks?.map((block) => [block.ref, block.position, block.draft_revision])).toEqual([
      [first.ref, 1, 1],
      [third.ref, 3, 1],
    ]);
    const finding = record?.publish_blocks?.[0]?.findings.find((each) => each.rule === "private_excerpt");
    expect(finding).toMatchObject({ severity: "block", field: "content", line: 5, excerpt: line });
    // Only the agent that asked is shown them: not another agent that reads the Docs, nor the owner.
    const other = await agentInChannel();
    expect((await api.docPublication(other, first.ref)).status).toBe(200);
    expect((await recordOf(held, other))?.publish_blocks).toBeUndefined();
    expect((await recordOf(held, workspace.owner))?.publish_blocks).toBeUndefined();
    expect(JSON.stringify((await api.read(other, held.task.ref)).body)).not.toContain(line);

    // Rewritten and asked again, it goes through.
    for (const doc of [first, third]) {
      expect((await api.saveDocPublicationDraft(scout, doc.ref, { title: `Public ${doc.ref}`, content: "A public summary.", expected_revision: 1 })).status).toBe(200);
    }
    expect((await ask(held, [first.ref, clean.ref, third.ref])).status).toBe(200);
    expect((await api.decideTask(ownerWeb, held.task.ref, "approve", await seen(held))).status).toBe(200);
    expect(await lastEvent(held.task.workroom_conversation_id)).toContain("Done: published 3 Docs");
  });

  it("on approving, checks every Doc, reports each that fails and publishes none", async () => {
    const held = await taskOf();
    const line = `pnpm --filter @example/cli build-${Math.random().toString(36).slice(2, 10)}`;
    const docs = [await draftedDoc(quoting(line)), await draftedDoc(), await draftedDoc(quoting(line))];
    await ask(held, docs.map((doc) => doc.ref));
    const sent = await seen(held);
    // Between the page and the approval: the owner writes the line privately, and the middle draft changes.
    const confidant = await database.db.transaction((tx) => createActor(tx, "human", { role: "member" }));
    expect((await api.send(workspace.owner, `@${confidant.handle}`, line)).status).toBe(201);
    await api.saveDocPublicationDraft(scout, docs[1]!.ref, { title: "Changed", content: "Changed text", expected_revision: 1 });

    expect((await api.decideTask(ownerWeb, held.task.ref, "approve", sent)).status).toBe(200);
    const said = await lastEvent(held.task.workroom_conversation_id);
    expect(said).toContain("Not done: Doc 2 of 3 changed since it was asked");
    expect(said).toContain("Doc 1 and Doc 3 of 3 are blocked by preflight now; none was published. Ask again.");
    for (const doc of docs) expect(await publicationsOf(doc.id)).toBe(0);
    expect((await recordOf(held, scout))?.publish_blocks?.map((block) => block.position)).toEqual([1, 3]);
  });

  it("stops showing a Doc the agent that asked can no longer see", async () => {
    const line = await ownersPrivateLine();
    const held = await taskOf();
    const room = await database.db.transaction((tx) => createConversation(tx, { kind: "private" }, [workspace.ownerId, scout.id]));
    const secret = (await api.createDoc(workspace.owner, { title: "Private", content: "Notes", home: `#${room.name ?? ""}` })).body.doc;
    expect((await api.saveDocPublicationDraft(scout, secret.ref, { title: "Public", content: quoting(line), expected_revision: 0 })).status).toBe(200);
    const open = await draftedDoc(quoting(line));
    await ask(held, [secret.ref, open.ref]);
    await api.decideTask(ownerWeb, held.task.ref, "decline", {});
    expect((await recordOf(held, scout))?.publish_blocks?.map((block) => block.ref)).toEqual([secret.ref, open.ref]);

    await database.db.delete(conversationMembers).where(and(eq(conversationMembers.conversationId, room.id), eq(conversationMembers.actorId, scout.id)));
    expect((await recordOf(held, scout))?.publish_blocks?.map((block) => block.ref)).toEqual([open.ref]);
  });

  it("refuses an ask naming every draft its own preflight blocks", async () => {
    const held = await taskOf();
    const one = await draftedDoc("Key: sk-ant-api03-1234567890abcdef123456");
    const two = await draftedDoc("Key: sk-ant-api03-abcdef1234567890abcdef");
    const refused = await ask(held, [one.ref, two.ref]);
    expect(refused.status).toBe(400);
    expect(refused.error?.message).toContain(`${one.ref} (credential`);
    expect(refused.error?.message).toContain(`${two.ref} (credential`);
  });
});
