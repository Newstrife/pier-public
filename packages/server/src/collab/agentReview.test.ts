import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "../db/client.ts";
import { actors, messages, tasks } from "../db/schema.ts";
import { createActor, createConversation, createPgliteDatabase, seedWorkspace, startRun, type Workspace } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient, type WebSessionCaller } from "../http/testing.ts";
import { appendMessage } from "../messages/appendMessage.ts";

let database: Database;
let api: ApiClient;
let workspace: Workspace;
let page: WebSessionCaller;
const commit = "a".repeat(40);
const day = 86_400_000;
const until = new Date(Date.now() + 60_000);

beforeAll(async () => {
  database = await createPgliteDatabase();
  workspace = await database.db.transaction(seedWorkspace);
  api = apiClient(createApp({
    db: database.db, isDraining: () => false, now: () => until,
    release: {
      build: { commit }, repo: "o/r", previous_commit: null, added_pr_count: 1, checkpoints: {},
      pull_requests: [{ number: 5, commit, notes: [] }],
    },
  }));
  page = await api.webLogin(workspace.owner);
});

afterAll(async () => { await database.close(); });

function ok<T>(response: { body: T; error?: unknown }): T {
  expect(response.error).toBeUndefined();
  return response.body;
}

describe("The owner's agent review", () => {
  it("requires the owner's web session and restricts the rolling window", async () => {
    expect((await api.agentReview(workspace.agent)).status).toBe(403);
    expect((await api.agentReview(workspace.owner, "?period=1d")).status).toBe(403);
    expect((await api.agentReview(page, "?period=1d")).status).toBe(400);
    expect(ok(await api.agentReview(page))).toMatchObject({
      period: "7d", since: new Date(+until - 7 * day).toISOString(), until: until.toISOString(),
    });
  });

  it("includes idle agents, omits archived agents and keeps private work anonymous in usage totals", async () => {
    const { agent, owner } = workspace;
    const peer = await database.db.transaction((tx) => createActor(tx, "agent"));
    const archived = await database.db.transaction((tx) => createActor(tx, "agent"));
    await database.db.update(actors).set({ archivedAt: until }).where(eq(actors.id, archived.id));
    const room = await database.db.transaction((tx) => createConversation(tx, { kind: "private" }, [agent.id, peer.id]));
    ok(await api.send(agent, `@${peer.handle}`, { force: true, content: "Private discussion." }));
    ok(await api.send(agent, `#${room.name}`, "Private work."));
    const secret = ok(await api.createTask(agent, { title: "Private delivery", home: `#${room.name}`, assignee: agent.handle })).task;
    ok(await api.createDoc(agent, { title: "Private notes", content: "Notes", home: `#${room.name}` }));
    ok(await api.updateTask(agent, secret.ref, { status: "in_progress" }));
    ok(await api.updateTask(agent, secret.ref, { status: "done", result: "Private result." }));
    await database.db.transaction(async (tx) => {
      for (const offset of [0, 7, 8, 30, 31]) {
        await startRun(tx, workspace, {
          targetConversationId: secret.workroom_conversation_id, startedAt: new Date(+until - offset * day),
          endedAt: new Date(+until - offset * day + 1000), status: "failed", inputNewTokens: 50, outputTokens: 12,
        });
      }
    });
    const week = ok(await api.agentReview(page));
    expect(week.agents.map(({ handle }) => handle)).toEqual([agent.handle, peer.handle].toSorted());
    expect(week.agents.find((row) => row.handle === peer.handle)).toMatchObject({ usage: { runs: 0 }, examples: [] });
    expect(week.agents.find((row) => row.handle === agent.handle)).toMatchObject({
      usage: { runs: 1, cost: { status: "unknown", usd: null }, tokens: { input: { value: 50 } } },
      completed: 0, hidden_runs: 1, failed_runs: 1, elapsed_ms: 1000, examples: [],
    });
    expect(JSON.stringify(week)).not.toContain("Private");
    expect(JSON.stringify(week)).not.toContain(secret.ref);
    const month = ok(await api.agentReview(page, "?period=30d"));
    expect(month.agents.find((row) => row.handle === agent.handle)?.usage.runs).toBe(3);
    expect(month.agents.some((row) => row.handle === owner.handle)).toBe(false);
  });

  it("separates a formal ask from the previous mention and counts answered Tasks once across rounds", async () => {
    const author = await database.db.transaction((tx) => createActor(tx, "agent"));
    const reviewer = await database.db.transaction((tx) => createActor(tx, "agent"));
    const { owner } = workspace;
    const task = ok(await api.createTask(owner, { title: "Keep the draft", assignee: author.handle, home: null })).task;
    const change = async (body: unknown) => ok(await api.updateTask(author, task.ref, body));
    await change({ status: "in_progress" });
    for (let i = 0; i < 3; i++) {
      await change({ status: "waiting", waiting_on: "answer", waiting_for: reviewer.handle, waiting_note: "Check the draft?" });
      ok(await api.read(reviewer, task.ref));
      ok(await api.answerTask(reviewer, task.ref, { answer: `Keep version ${i}.` }));
      ok(await api.read(author, task.ref));
    }
    const prior = ok(await api.send(author, task.ref, `@${owner.handle} please check.`)).message;
    await change({ status: "waiting", waiting_on: "approval", waiting_note: "Publish the draft?" });
    ok(await api.decideTask(owner, task.ref, "approve"));
    ok(await api.read(author, task.ref));
    await change({ status: "done", result: "Saved." });
    const review = ok(await api.agentReview(page));
    const writer = review.agents.find((row) => row.handle === author.handle);
    expect(writer).toMatchObject({ asks: 1, chats: 1, paired_mentions: 1, repeated_pairs: 1, approved: 1, completed: 1, merged: 0 });
    expect(writer?.examples.find((item) => item.kind === "mention")).toMatchObject({ seq: prior.conv_seq, target: task.ref });
    expect(writer?.examples.find((item) => item.kind === "ask")?.text).toContain("Publish the draft?");
    const reader = review.agents.find((row) => row.handle === reviewer.handle);
    expect(reader).toMatchObject({ answered_tasks: 1, repeated_pairs: 1, approved: 0, completed: 0 });
    expect(reader?.examples.find((item) => item.kind === "rounds")).toMatchObject({ count: 3, peer: author.handle });
    expect(reader?.examples.find((item) => item.kind === "answer")?.text).toBe("Keep version 2.");
    await change({ status: "todo" });
    expect(ok(await api.agentReview(page)).agents.find((row) => row.handle === author.handle))
      .toMatchObject({ approved: 0, completed: 0, reopened: 1 });
  });

  it("links the first ask to the second distinct peer only once, even after more rounds", async () => {
    const { owner, agent: first } = workspace;
    const author = await database.db.transaction((tx) => createActor(tx, "agent"));
    const second = await database.db.transaction((tx) => createActor(tx, "agent"));
    const task = ok(await api.createTask(owner, { title: "Check both views", assignee: author.handle, home: null })).task;
    ok(await api.updateTask(author, task.ref, { status: "in_progress" }));
    for (const peer of [first, second, first, first, second]) {
      ok(await api.updateTask(author, task.ref, { status: "waiting", waiting_on: "answer", waiting_for: peer.handle }));
      ok(await api.read(peer, task.ref));
      ok(await api.answerTask(peer, task.ref, { answer: "Checked." }));
      ok(await api.read(author, task.ref));
    }
    const row = ok(await api.agentReview(page)).agents.find((each) => each.handle === author.handle);
    expect(row?.examples.filter((item) => item.kind === "peers")).toMatchObject([{
      target: task.ref, seq: 5, peer: second.handle, text: `Asked both @${first.handle} and @${second.handle} on this Task.`,
    }]);
    expect(row?.examples.find((item) => item.kind === "rounds")).toMatchObject({ peer: first.handle, count: 3 });
  });

  it("requires the same recipient, the immediately preceding message and no more than two minutes", async () => {
    const { owner, agent } = workspace;
    const sender = await database.db.transaction((tx) => createActor(tx, "agent"));
    const task = ok(await api.createTask(owner, { title: "Check a decision", assignee: sender.handle, home: null })).task;
    const room = task.workroom_conversation_id;
    await database.db.transaction(async (tx) => {
      const say = async (secondsAgo: number, kind: "event" | "chat", content: string, mentions: string[] = []) => {
        const msg = await appendMessage(tx, {
          senderId: sender.id, conversationId: room, kind, content, mentions, countsUnread: false, breaksFreshness: false,
        });
        await tx.update(messages).set({ createdAt: new Date(+until - secondsAgo * 1000) }).where(eq(messages.id, msg.id));
      };
      const ask = (seconds: number) => say(seconds, "event", `waits for an answer from @${owner.handle}: Ready?`);
      await say(700, "chat", "First mention", [owner.id]);
      await ask(580);
      await say(500, "chat", "Too early", [owner.id]);
      await ask(379);
      await say(300, "chat", "A different recipient", [agent.id]);
      await ask(299);
      await say(200, "chat", "One more mention", [owner.id]);
      await say(199, "chat", "Intervening context");
      await ask(198);
    });
    const row = ok(await api.agentReview(page)).agents.find((each) => each.handle === sender.handle);
    expect(row).toMatchObject({ asks: 4, chats: 3, paired_mentions: 1, repeated_pairs: 0, wait_ms: 580_000 });
    expect(row?.examples.filter((item) => item.kind === "ask")).toHaveLength(2);
    expect(row?.examples.find((item) => item.kind === "mention")?.seq).toBe(2);
  });

  it("deduplicates watched and recorded PRs and checks the repository and merge commit against the running build", async () => {
    const { agent, owner } = workspace;
    const task = ok(await api.createTask(owner, { title: "A visible delivery", assignee: agent.handle, home: null })).task;
    const room = task.workroom_conversation_id;
    const doc = ok(await api.createDoc(agent, { title: "Release notes", content: "Ready." })).doc;
    ok(await api.updateTask(agent, task.ref, { status: "in_progress" }));
    ok(await api.updateTask(agent, task.ref, { status: "done", result: "Shipped." }));
    const prs = ["o/r#5", "o/r#6", "other/r#5"];
    await database.db.transaction(async (tx) => {
      const event = (content: string, metadata: Record<string, unknown>) => appendMessage(tx, {
        conversationId: room, senderId: agent.id, kind: "event", countsUnread: false, breaksFreshness: false, content, metadata,
      });
      await tx.update(tasks).set({ mergedPrs: prs.map((pr) => ({
        repo: pr.split("#")[0]!, number: Number(pr.split("#")[1]), url: "https://example.com", merge_commit: commit,
      })) }).where(eq(tasks.workroomConversationId, room));
      await event("The PR closed.", { pr_result: { pr: "o/r#7", key: "closed:abc1234" } });
      await event("The PR merged.", { pr_result: { pr: "O/r#5", key: "merged:abc1234" } });
      await event(`in progress → done; merged: ${prs.map((pr) => `${pr} (aaaaaaa)`).join(", ")}; result: Ready.`, {});
      await startRun(tx, workspace, { targetConversationId: room, inputNewTokens: 12, outputTokens: 8 });
    });
    const row = ok(await api.agentReview(page)).agents.find((each) => each.handle === agent.handle);
    expect(row).toMatchObject({ merged: 3, deployed: 1, tracked: 2, closed_prs: 1, approved: 0, completed: 1 });
    expect(row?.examples.find((item) => item.kind === "doc")).toMatchObject({ target: doc.ref, text: "Release notes" });
    expect(row?.examples.find((item) => item.kind === "merge")).toMatchObject({ target: task.ref, tokens: 20 });
  });
});
