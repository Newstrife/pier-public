import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { LinkNodeDto, LinksResponse, LinkTaskNodeDto, TaskDto } from "@pier/shared/protocol";

import type { Database } from "../db/client.ts";
import * as schema from "../db/schema.ts";
import { createActor, createConversation, createRealPgDatabase, sayPrResult, seedWorkspace, type RealPgDatabase, type TestActor, type Workspace } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient } from "../http/testing.ts";

let server: RealPgDatabase;
let database: Database;
let api: ApiClient;
let workspace: Workspace;
let outsider: TestActor;
let reviewer: TestActor;
beforeAll(async () => {
  server = await createRealPgDatabase();
  database = server.connect({ maxConnections: 4 });
  api = apiClient(createApp({ db: database.db, isDraining: () => false }));
  workspace = await database.db.transaction(seedWorkspace);
  outsider = await database.db.transaction((tx) => createActor(tx, "agent"));
  reviewer = await database.db.transaction((tx) => createActor(tx, "agent"));
});
afterAll(async () => {
  await server.drop();
});

const ok = <T>(response: { status: number; body: T; error?: { code: string } | undefined }): T => {
  expect(response.error).toBeUndefined();
  return response.body;
};

const node = (links: LinksResponse, id: string): LinkNodeDto | undefined => links.nodes.find((each) => each.id === id);
const taskAt = (links: LinksResponse, ref: string): LinkTaskNodeDto => {
  const found = node(links, ref);
  if (found?.kind !== "task") throw new Error(`${ref} is not in the graph: ${links.nodes.map((each) => each.id).join(", ")}`);
  return found;
};
const edge = (links: LinksResponse, from: string, to: string) => links.edges.find((each) => each.from === from && each.to === to);
const ids = (links: LinksResponse): string[] => links.nodes.map((each) => each.id);

/** The number of the last report of `ref` among `messages`. */
const posted = (messages: readonly { kind: string; content: string; conv_seq: number }[], ref: string) =>
  messages.findLast((message) => message.kind === "projection" && message.content.startsWith(`${ref} `))?.conv_seq;

async function say(target: string, content: string, by: TestActor = workspace.owner): Promise<number> {
  return ok(await api.send(by, target, content)).message.conv_seq;
}

async function task(body: Record<string, unknown>): Promise<TaskDto> {
  return ok(await api.createTask(workspace.owner, { assignee: workspace.agent.handle, ...body })).task;
}

async function finish(ref: string, result: string): Promise<void> {
  ok(await api.updateTask(workspace.agent, ref, { status: "in_progress" }));
  ok(await api.updateTask(workspace.agent, ref, { status: "done", result }));
}

describe("GET /api/links", () => {
  it("follows a chain from where it came from to what it led to, recorded relations apart from names", async () => {
    const channel = `#${workspace.channelName}`;
    const asked = await say(channel, "Plan the iOS app.");
    const plan = await task({ title: "plan", from_message: { target: channel, seq: asked }, brief: "Plan it." });
    const split = await say(plan.ref, "Two pieces of work follow.");
    const first = await task({ title: "first piece", from_message: { target: plan.ref, seq: split }, brief: `The first piece of ${plan.ref}.` });
    const needs = await task({ title: "after the first", depends_on: [first.ref] });
    const unrelated = await task({ title: "only an example" });
    const followUp = await task({
      title: "follow-up",
      brief: `After ${first.ref} went live, two things look wrong; ${unrelated.ref} shows the same.\n\n\`${needs.ref}\` in code is no reference.`,
    });
    // Named by a Task that was itself only named: two names in a row are not a path.
    const second = await task({ title: "named twice over", brief: `Goes on from ${followUp.ref}.` });
    await finish(plan.ref, `Done: ${first.ref} does the work; see D-999 and ${second.ref}.`);

    const fromPlan = ok(await api.links(workspace.owner, plan.ref));
    expect(fromPlan.center).toBe(plan.ref);
    expect(fromPlan.nodes[0]?.id).toBe(plan.ref);
    expect(node(fromPlan, `${channel}:${asked}`)).toMatchObject({ kind: "message", side: "up", sender_handle: workspace.owner.handle });
    expect(edge(fromPlan, `${channel}:${asked}`, plan.ref)).toEqual({ from: `${channel}:${asked}`, to: plan.ref, relations: ["made_from"], at: `${channel}:${asked}` });
    expect(edge(fromPlan, plan.ref, first.ref)).toEqual({ from: plan.ref, to: first.ref, relations: ["made_from", "named_in_brief", "named_in_result"], at: `${plan.ref}:${split}` });
    expect(taskAt(fromPlan, first.ref)).toMatchObject({ side: "down", depth: 1 });
    expect(edge(fromPlan, first.ref, needs.ref)?.relations).toEqual(["needed_by"]);
    expect(taskAt(fromPlan, needs.ref).depth).toBe(2);
    expect(edge(fromPlan, first.ref, followUp.ref)).toEqual({ from: first.ref, to: followUp.ref, relations: ["named_in_brief"], at: `${followUp.ref}:2` });
    // Its result named `second`: one name, then nothing further by name.
    expect(edge(fromPlan, plan.ref, second.ref)?.relations).toEqual(["named_in_result"]);
    // Not followed: what the follow-up names besides (upstream of a downstream node), the code span, a name after a name,
    // and a Doc that does not exist.
    expect(ids(fromPlan)).not.toContain(unrelated.ref);
    expect(edge(fromPlan, needs.ref, followUp.ref)).toBeUndefined();
    expect(edge(fromPlan, followUp.ref, second.ref)).toBeUndefined();
    expect(ids(fromPlan)).not.toContain("D-999");
    expect(fromPlan.truncated).toBe(false);

    // From the follow-up, what its brief names is upstream, and from there only recorded relations go further up.
    const fromFollowUp = ok(await api.links(workspace.owner, followUp.ref));
    expect(edge(fromFollowUp, first.ref, followUp.ref)?.relations).toEqual(["named_in_brief"]);
    expect(edge(fromFollowUp, unrelated.ref, followUp.ref)?.relations).toEqual(["named_in_brief"]);
    expect(edge(fromFollowUp, plan.ref, first.ref)?.relations).toEqual(["made_from"]);
    expect(taskAt(fromFollowUp, plan.ref)).toMatchObject({ side: "up", depth: 2 });
    expect(edge(fromFollowUp, followUp.ref, second.ref)?.relations).toEqual(["named_in_brief"]);
  });

  it("follows a Task again once a recorded path reaches what a name reached first", async () => {
    const start = await task({ title: "start" });
    const between = await task({ title: "between", depends_on: [start.ref] });
    const named = await task({ title: "named, then needed", depends_on: [between.ref] });
    const further = await task({ title: "names it", brief: `Goes on from ${named.ref}.` });
    await finish(start.ref, `See ${named.ref}.`);

    const links = ok(await api.links(workspace.owner, start.ref));
    expect(edge(links, start.ref, named.ref)?.relations).toEqual(["named_in_result"]);
    expect(edge(links, between.ref, named.ref)?.relations).toEqual(["needed_by"]);
    // start → between → named is recorded, so the one name after it is still a path.
    expect(edge(links, named.ref, further.ref)?.relations).toEqual(["named_in_brief"]);
  });

  it("reports where each report was actually posted: under a channel's message, in a direct conversation, or where a reply is", async () => {
    const { owner, agent } = workspace;
    const channel = `#${workspace.channelName}`;
    const root = await say(channel, "Fix the sign-in.");
    const fromChannel = await task({ title: "from a channel", from_message: { target: channel, seq: root } });
    await finish(fromChannel.ref, "fixed");
    const reply = await say(`${channel}:${root}`, "And the sign-out.");
    const fromReply = await task({ title: "from a reply", from_message: { target: `${channel}:${root}`, seq: reply } });
    await finish(fromReply.ref, "fixed too");
    const direct = await say(`@${agent.handle}`, "Look at the push.");
    const fromDirect = await task({ title: "from a direct message", from_message: { target: `@${agent.handle}`, seq: direct } });
    await finish(fromDirect.ref, "looked");
    const inWorkroom = await say(fromChannel.ref, "One more thing.");
    const fromWorkroom = await task({ title: "from a workroom", from_message: { target: fromChannel.ref, seq: inWorkroom } });
    await finish(fromWorkroom.ref, "done here");

    const resultOf = (links: LinksResponse, ref: string) => taskAt(links, ref).reports.find((report) => report.kind === "result")?.ref;
    const channelThread = ok(await api.read(owner, `${channel}:${root}`)).messages;

    const links = ok(await api.links(owner, fromChannel.ref));
    expect(resultOf(links, fromChannel.ref)).toBe(`${channel}:${root}:${posted(channelThread, fromChannel.ref)}`);
    expect(taskAt(links, fromChannel.ref).reports.map((report) => report.kind)).toEqual(["created", "result"]);
    const workroom = ok(await api.read(owner, fromChannel.ref)).messages;
    expect(resultOf(links, fromWorkroom.ref)).toBe(`${fromChannel.ref}:${posted(workroom, fromWorkroom.ref)}`);

    expect(resultOf(ok(await api.links(owner, fromReply.ref)), fromReply.ref)).toBe(`${channel}:${root}:${posted(channelThread, fromReply.ref)}`);
    const dm = ok(await api.read(owner, `@${agent.handle}`)).messages;
    const pair = [owner.handle, agent.handle].map((handle) => handle.toLowerCase()).toSorted().join("+");
    expect(resultOf(ok(await api.links(owner, fromDirect.ref)), fromDirect.ref)).toBe(`dm:${pair}:${posted(dm, fromDirect.ref)}`);

    // The thread at the center: made here and reported here are each found, not inferred from one another.
    const thread = ok(await api.links(owner, `${channel}:${root}`));
    expect(thread.center).toBe(`thread:${channel}:${root}`);
    expect(thread.nodes[0]).toMatchObject({ kind: "thread", root: `${channel}:${root}`, conversation_target: channel, seq: root });
    expect(edge(thread, thread.center, fromChannel.ref)).toEqual({ from: thread.center, to: fromChannel.ref, relations: ["made_from", "reports_here"], at: `${channel}:${root}` });
    expect(edge(thread, thread.center, fromReply.ref)).toMatchObject({ relations: ["made_from", "reports_here"], at: `${channel}:${root}:${reply}` });
    expect(edge(thread, fromChannel.ref, fromWorkroom.ref)?.relations).toEqual(["made_from"]);
    expect([taskAt(thread, fromChannel.ref).depth, taskAt(thread, fromWorkroom.ref).depth]).toEqual([1, 2]);

    // Under a direct message, the Task made from it reports in the conversation: the thread is only where it came from.
    await say(`@${agent.handle}:${direct}`, "a reply");
    const dmThread = ok(await api.links(owner, `@${agent.handle}:${direct}`));
    expect(edge(dmThread, dmThread.center, fromDirect.ref)?.relations).toEqual(["made_from"]);
  });

  it("claims no report when none was posted, and a thread with no reply yet is a center too", async () => {
    const { owner } = workspace;
    const closed = await database.db.transaction((tx) => createConversation(tx, { kind: "channel" }, [owner.id, workspace.agent.id]));
    const channel = `#${closed.name}`;
    const root = await say(channel, "Archive me.");
    const made = await task({ title: "from a channel about to close", from_message: { target: channel, seq: root } });
    await database.db.update(schema.conversations).set({ archivedAt: new Date() }).where(eq(schema.conversations.id, closed.id));
    await finish(made.ref, "done after the channel closed");
    const links = ok(await api.links(owner, made.ref));
    expect(taskAt(links, made.ref).reports.map((report) => report.kind)).toEqual(["created"]);

    const quiet = await say(`#${workspace.channelName}`, "Nobody replies to this.");
    const empty = ok(await api.links(owner, `${workspace.channelId}:${quiet}`));
    expect(empty).toMatchObject({ center: `thread:#${workspace.channelName}:${quiet}`, edges: [], truncated: false });
    expect(empty.nodes).toHaveLength(1);
  });

  it("stops at three Task hops and at sixty nodes, and says so without counting what it left out", async () => {
    let parent = await task({ title: "chain 0" });
    const chain = [parent];
    for (let depth = 1; depth <= 4; depth += 1) {
      const said = await say(parent.ref, `step ${depth}`);
      parent = await task({ title: `chain ${depth}`, from_message: { target: parent.ref, seq: said } });
      chain.push(parent);
    }
    const [head, , , third, fourth] = chain.map((each) => each.ref);
    const deep = ok(await api.links(workspace.owner, head ?? ""));
    expect(taskAt(deep, third ?? "").depth).toBe(3);
    expect(ids(deep)).not.toContain(fourth);
    expect(deep.truncated).toBe(true);

    const wide = await task({ title: "many children" });
    const said = await say(wide.ref, "split it up");
    for (let child = 0; child < 60; child += 1) await task({ title: `child ${child}`, from_message: { target: wide.ref, seq: said } });
    const crowded = ok(await api.links(workspace.owner, wide.ref));
    expect(crowded.nodes).toHaveLength(60);
    expect(crowded.truncated).toBe(true);
  });

  it("says who had each Task in turn, whom it waited on and how that ended, and Codex's reviews as Pier said them", async () => {
    const { owner, agent } = workspace;
    const made = await task({ title: "worked on together", home: null });
    // Handed to the reviewer and back.
    ok(await api.updateTask(owner, made.ref, { assignee: reviewer.handle }));
    ok(await api.updateTask(owner, made.ref, { assignee: agent.handle }));
    ok(await api.updateTask(agent, made.ref, { status: "in_progress" }));
    // Asked the reviewer, then asked the owner instead: the first wait moved on without an answer.
    ok(await api.updateTask(agent, made.ref, { status: "waiting", waiting_on: "answer", waiting_for: reviewer.handle, waiting_note: "which way?" }));
    ok(await api.updateTask(agent, made.ref, { waiting_for: owner.handle }));
    ok(await api.read(owner, made.ref));
    ok(await api.answerTask(owner, made.ref, { answer: "the first way" }));
    ok(await api.updateTask(agent, made.ref, { status: "waiting", waiting_on: "approval", waiting_note: "merge it?" }));
    ok(await api.decideTask(owner, made.ref, "decline", { note: "not yet" }));
    // The owner makes it wait for their own approval, and gives it.
    ok(await api.updateTask(owner, made.ref, { status: "waiting", waiting_on: "approval", waiting_for: owner.handle, waiting_note: "my call" }));
    ok(await api.decideTask(owner, made.ref, "approve", { note: "go" }));
    ok(await api.updateTask(agent, made.ref, { status: "waiting", waiting_on: "answer", waiting_for: owner.handle, waiting_note: "now?" }));

    // Codex reviewed one pull request twice, at two heads; the second reading was said twice. A general answer is no review.
    const said = (key: string, head: string) =>
      sayPrResult(database.db, Number(made.ref.slice(2)), "o/r#7", key, head, `sees Codex's code review of o/r#7 at ${head.slice(0, 7)}.`);
    const first = "a".repeat(40);
    const second = "b".repeat(40);
    await said(`review:code:${first}:completed`, first);
    await said(`checks:${first}:sig`, first);
    await said(`review:code:${second}:failed`, second);
    await said(`review:code:${second}:failed`, second);

    const collab = taskAt(ok(await api.links(owner, made.ref)), made.ref).collab;
    expect(collab?.holders).toEqual([agent.handle, reviewer.handle, agent.handle]);
    expect(collab?.asks.map(({ from, to, waiting_on, state, by }) => ({ from, to, waiting_on, state, by }))).toEqual([
      { from: agent.handle, to: reviewer.handle, waiting_on: "answer", state: "moved_on", by: agent.handle },
      { from: agent.handle, to: owner.handle, waiting_on: "answer", state: "answered", by: owner.handle },
      { from: agent.handle, to: owner.handle, waiting_on: "approval", state: "declined", by: owner.handle },
      { from: owner.handle, to: owner.handle, waiting_on: "approval", state: "approved", by: owner.handle },
      { from: agent.handle, to: owner.handle, waiting_on: "answer", state: "waiting", by: undefined },
    ]);
    expect(collab?.asks.every((ask) => ask.at.startsWith(`${made.ref}:`))).toBe(true);
    expect(collab?.reviews).toEqual([
      { pr: "o/r#7", url: "https://github.com/o/r/pull/7", kind: "code", head: "aaaaaaa", status: "completed" },
      { pr: "o/r#7", url: "https://github.com/o/r/pull/7", kind: "code", head: "bbbbbbb", status: "failed" },
    ]);
  });

  it("shows only what the reader may see, and what it may not see is as missing as what does not exist", async () => {
    const { owner, agent } = workspace;
    const secret = await database.db.transaction((tx) => createConversation(tx, { kind: "private" }, [owner.id, agent.id]));
    const hidden = await task({ title: "in private", home: `#${secret.name}` });
    const open = await task({ title: "needs the private one", home: null, depends_on: [hidden.ref] });
    const named = await task({ title: "names it", home: null, brief: `Goes on from ${hidden.ref}.` });

    const seen = ok(await api.links(outsider, open.ref));
    // A dependency it may not see: its number and status, as the Task itself lists it, and nothing further.
    expect(taskAt(seen, hidden.ref)).toMatchObject({ title: null, status: "todo", assignee: null, prs: [], reports: [] });
    expect(taskAt(seen, hidden.ref).collab).toBeUndefined();
    const fromNamed = ok(await api.links(outsider, named.ref));
    expect(ids(fromNamed)).toEqual([named.ref]);

    const missing = await api.links(outsider, hidden.ref);
    const nonexistent = await api.links(outsider, "T-999999");
    expect([missing.status, missing.error?.code]).toEqual([404, "TASK_NOT_FOUND"]);
    expect([nonexistent.status, nonexistent.error?.code]).toEqual([404, "TASK_NOT_FOUND"]);

    const privateRoot = await say(`#${secret.name}`, "secret plans");
    const thread = await api.links(outsider, `${secret.id}:${privateRoot}`);
    const noThread = await api.links(outsider, `${secret.id}:999`);
    expect(thread.error?.code).toBe("CONVERSATION_NOT_FOUND");
    expect(noThread.error?.code).toBe("CONVERSATION_NOT_FOUND");
    expect((await api.links(owner, "#general")).error?.code).toBe("INVALID_REQUEST");
  });
});
