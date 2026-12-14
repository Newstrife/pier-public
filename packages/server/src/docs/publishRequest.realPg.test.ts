import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "../db/client.ts";
import { conversationMembers, docPublications } from "../db/schema.ts";
import { createActor, createRealPgDatabase, seedWorkspace, startRun, type RealPgDatabase, type TestActor, type Workspace } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient, type WebSessionCaller } from "../http/testing.ts";

let server: RealPgDatabase;
let database: Database;
let api: ApiClient;
let workspace: Workspace;
let scout: TestActor;
let ownerWeb: WebSessionCaller;

beforeAll(async () => {
  server = await createRealPgDatabase();
  database = server.connect({ maxConnections: 8 });
  api = apiClient(createApp({ db: database.db, isDraining: () => false }));
  workspace = await database.db.transaction(seedWorkspace);
  scout = await database.db.transaction(async (tx) => {
    const agent = await createActor(tx, "agent", { defaultRunnerId: workspace.runnerId, runtime: "claude" });
    await tx.insert(conversationMembers).values({ conversationId: workspace.channelId, actorId: agent.id });
    return agent;
  });
  ownerWeb = await api.webLogin(workspace.owner);
});
afterAll(async () => {
  await server.drop();
});

async function draftedDoc(): Promise<{ readonly ref: string; readonly id: string }> {
  const doc = (await api.createDoc(workspace.owner, { title: "Notes", content: "Notes", home: `#${workspace.channelName}` })).body.doc;
  await api.saveDocPublicationDraft(scout, doc.ref, { title: `Public ${doc.ref}`, content: "A public article.", expected_revision: 0 });
  return { ref: doc.ref, id: doc.id };
}

/** A Task of the agent's, asking from its Run to publish these Docs; what the owner's page then sends to approve it. */
async function asked(docs: readonly string[]): Promise<{ readonly ref: string; readonly body: unknown }> {
  const task = (await api.createTask(workspace.owner, { title: "Publish", home: `#${workspace.channelName}`, assignee: scout.handle })).body.task;
  const run = await database.db.transaction((tx) =>
    startRun(tx, workspace, { agentId: scout.id, taskId: task.id, targetConversationId: task.workroom_conversation_id, status: "running" }),
  );
  await api.updateTask(run.asRun, task.ref, { status: "in_progress" });
  expect((await api.updateTask(run.asRun, task.ref, { status: "waiting", waiting_on: "approval", waiting_action: { kind: "publish_docs", docs } })).status).toBe(200);
  const review = (await api.taskWaitingAction(ownerWeb, task.ref)).body;
  return {
    ref: task.ref,
    body: { waiting_event_id: review.waiting_event_id, publish_ack: (review.docs ?? []).map((doc) => ({ doc_id: doc.doc_id, warnings_sha256: null })) },
  };
}

const publications = async (docId: string): Promise<number> =>
  (await database.db.select({ id: docPublications.id }).from(docPublications).where(eq(docPublications.docId, docId))).length;

describe("approving requests to publish Docs at the same moment on real Postgres", () => {
  it("locks the Docs in one order: two requests naming them in opposite orders end without a deadlock, one publishing", async () => {
    for (let round = 0; round < 5; round += 1) {
      const [a, b] = [await draftedDoc(), await draftedDoc()] as const;
      const forward = await asked([a.ref, b.ref]);
      const backward = await asked([b.ref, a.ref]);
      const [one, two] = await Promise.all([
        api.decideTask(ownerWeb, forward.ref, "approve", forward.body),
        api.decideTask(ownerWeb, backward.ref, "approve", backward.body),
      ]);
      expect([one.status, two.status]).toEqual([200, 200]);
      // The first to commit uses up each draft's confirmation code, so the other publishes nothing.
      expect(await publications(a.id)).toBe(1);
      expect(await publications(b.id)).toBe(1);
    }
  }, 60_000);

  it("ends beside a revocation of one of its Docs without a deadlock", async () => {
    for (let round = 0; round < 5; round += 1) {
      const [a, b] = [await draftedDoc(), await draftedDoc()] as const;
      const request = await asked([a.ref, b.ref]);
      const [approved, revoked] = await Promise.all([
        api.decideTask(ownerWeb, request.ref, "approve", request.body),
        api.call(undefined, "POST", `/api/docs/${b.ref}/publication/revoke`, { body: {}, headers: { authorization: `Bearer ${workspace.owner.token}` } }),
      ]);
      expect([approved.status, revoked.status]).toEqual([200, 200]);
      // Published and then revoked, or the revocation first and nothing published.
      expect(await publications(a.id)).toBe(await publications(b.id));
    }
  }, 60_000);
});
