import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "../db/client.ts";
import { createActor, createConversation, createPgliteDatabase, seedWorkspace, type TestActor } from "../db/testing.ts";
import { createApp } from "../http/app.ts";
import { apiClient, type ApiClient } from "../http/testing.ts";
import { decisionRecords, docRecords, statusOfEvent, type DocAbout, type OwnerEvent } from "./dayRecords.ts";

/** What a day did besides the Tasks (T-558): Docs changed and the owners' decisions. */

const at = (iso: string): Date => new Date(iso);
const about = new Map<string, DocAbout>([
  ["a", { ref: "D-1", title: "Plan", status: "working", home: "#dev" }],
  ["b", { ref: "D-2", title: "New", status: "working", home: null }],
  ["c", { ref: "D-3", title: "Settled", status: "settled", home: "#dev" }],
]);

describe("docRecords", () => {
  it("reads a range from the version before the span's first, so a merge on an older base still reads v5 → v6", () => {
    const [doc] = docRecords([{ docId: "a", author: "max", count: 1, first: 6, last: 6, at: at("2026-12-12T09:00:00Z") }], [], about);
    expect(doc?.versions).toEqual({ from: 5, to: 6, count: 1, authors: [{ handle: "max", count: 1 }] });
  });

  it("starts a Doc the span made at 0, counts each author, the most first, and lists the latest changed first", () => {
    const docs = docRecords(
      [
        { docId: "b", author: "tibo", count: 1, first: 1, last: 3, at: at("2026-12-12T08:00:00Z") },
        { docId: "b", author: "max", count: 2, first: 2, last: 4, at: at("2026-12-12T10:00:00Z") },
        { docId: "a", author: "max", count: 1, first: 9, last: 9, at: at("2026-12-12T09:00:00Z") },
      ],
      [],
      about,
    );
    expect(docs.map((doc) => doc.ref)).toEqual(["D-2", "D-1"]);
    expect(docs[0]?.versions).toEqual({ from: 0, to: 4, count: 3, authors: [{ handle: "max", count: 2 }, { handle: "tibo", count: 1 }] });
    expect(docs[0]?.at).toBe("2026-12-12T10:00:00.000Z");
  });

  it("lists a change of status apart from the versions, and a Doc whose status alone changed", () => {
    const docs = docRecords(
      [{ docId: "c", author: "max", count: 1, first: 4, last: 4, at: at("2026-12-12T08:00:00Z") }],
      [
        { docId: "c", status: "settled", by: "ada", at: at("2026-12-12T11:00:00Z") },
        { docId: "a", status: "archived", by: "ada", at: at("2026-12-12T07:00:00Z") },
        { docId: "unseen", status: "archived", by: "ada", at: at("2026-12-12T12:00:00Z") },
      ],
      about,
    );
    expect(docs.map((doc) => [doc.ref, doc.versions?.count ?? null, doc.statuses.map((each) => each.status)])).toEqual([
      ["D-3", 1, ["settled"]],
      ["D-1", null, ["archived"]],
    ]);
  });

  it("reads a status event from its metadata, or the words of an older one", () => {
    expect(statusOfEvent("anything", { doc_status: "settled" })).toBe("settled");
    expect(statusOfEvent("Settled D-4 at version 3", {})).toBe("settled");
    expect(statusOfEvent("Archived D-4", {})).toBe("archived");
    expect(statusOfEvent("D-4 is working again", {})).toBe("working");
    expect(statusOfEvent("D-4 is working again", { doc_status: "bogus" })).toBeUndefined();
    expect(statusOfEvent("Renamed", {})).toBeUndefined();
    // A version written on a settled Doc makes it working again; a summary that only says so does not.
    expect(statusOfEvent("Changed D-4 to version 5; it is working again", {})).toBe("working");
    expect(statusOfEvent("Changed D-4 to version 6 (written over version 3, merged with the changes since); it is working again: fix", {})).toBe("working");
    expect(statusOfEvent("Changed D-4 to version 5: it is working again", {})).toBeUndefined();
    expect(statusOfEvent("Changed D-4 to version 5", {})).toBeUndefined();
  });
});

describe("decisionRecords", () => {
  const task = { ref: "T-7", title: "Ship it", home: "#dev" };
  const event = (seq: number, iso: string, content: string): OwnerEvent => ({
    taskId: "t7", task, room: "r7", seq, by: "ada", at: at(iso), content, metadata: {},
  });

  it("matches an answer to the last ask before it, from an earlier day too, and after asking again", () => {
    const decisions = decisionRecords(
      [
        event(9, "2026-12-12T09:00:00Z", "answered: yes, both; waiting → in progress"),
        event(14, "2026-12-12T11:00:00Z", "answered: the second; waiting → in progress"),
      ],
      [],
      [
        { room: "r7", seq: 3, note: "first question" },
        { room: "r7", seq: 12, note: "old wording" },
        { room: "r7", seq: 13, note: "asked again" },
        { room: "other", seq: 13, note: "elsewhere" },
      ],
    );
    expect(decisions).toEqual([
      { kind: "answered", ref: "T-7:14", task, by: "ada", at: "2026-12-12T11:00:00.000Z", request: "asked again", text: "the second" },
      { kind: "answered", ref: "T-7:9", task, by: "ada", at: "2026-12-12T09:00:00.000Z", request: "first question", text: "yes, both" },
    ]);
  });

  it("takes a decision's request and note from the row written with it, and skips what is no decision", () => {
    const decisions = decisionRecords(
      [
        event(5, "2026-12-12T09:00:00Z", "approved: merge PR #1? (note: after CI); waiting → in progress"),
        event(8, "2026-12-12T10:00:00Z", "declined: deploy now?; waiting → in progress"),
        event(9, "2026-12-12T10:30:00Z", "approved, but cut off"),
      ],
      [
        { taskId: "t7", decision: "approved", request: "merge PR #1?", note: "after CI", at: at("2026-12-12T09:00:00Z") },
        { taskId: "t7", decision: "declined", request: "deploy now?", note: null, at: at("2026-12-12T10:00:00Z") },
      ],
      [{ room: "r7", seq: 4, note: "ask text" }],
    );
    expect(decisions.map(({ kind, ref, request, text }) => ({ kind, ref, request, text }))).toEqual([
      { kind: "declined", ref: "T-7:8", request: "deploy now?", text: null },
      { kind: "approved", ref: "T-7:5", request: "merge PR #1?", text: "after CI" },
    ]);
  });
});

const ok = <T>(response: { status: number; body: T; error?: { code: string; message?: string } | undefined }): T => {
  expect(response.error).toBeUndefined();
  return response.body;
};
/** The two hours around now. */
const around = (): string => {
  const now = Date.now();
  return `?since=${encodeURIComponent(new Date(now - 3_600_000).toISOString())}&until=${encodeURIComponent(new Date(now + 3_600_000).toISOString())}`;
};

describe("GET /api/day", () => {
  let database: Database;
  let api: ApiClient;
  let owner: TestActor;
  let scout: TestActor;
  let tibo: TestActor;
  beforeAll(async () => {
    database = await createPgliteDatabase();
    api = apiClient(createApp({ db: database.db, isDraining: () => false }));
    ({ owner, agent: scout } = await database.db.transaction(seedWorkspace));
    tibo = await database.db.transaction((tx) => createActor(tx, "agent"));
  });
  afterAll(async () => {
    await database.close();
  });


  it("lists the Docs changed and the owner's decisions the reader sees, and nothing else", async () => {
    const plan = ok(await api.createDoc(owner, { title: "Plan", content: "One.\n" })).doc;
    ok(await api.editDoc(scout, plan.ref, { edits: [{ old_text: "One.", new_text: "Two." }] }));
    ok(await api.editDoc(scout, plan.ref, { edits: [{ old_text: "Two.", new_text: "Three." }] }));
    ok(await api.updateDoc(owner, plan.ref, { status: "settled" }));
    // Editing it settled reopens it: a change of status as well as a version.
    const reopened = ok(await api.createDoc(owner, { title: "Reopened", content: "A.\n" })).doc;
    ok(await api.updateDoc(owner, reopened.ref, { status: "settled" }));
    ok(await api.editDoc(scout, reopened.ref, { edits: [{ old_text: "A.", new_text: "B." }], reopen: true }));
    const secret = await database.db.transaction((tx) => createConversation(tx, { kind: "private" }, [owner.id]));
    const hiddenDoc = ok(await api.createDoc(owner, { title: "Hidden", content: "x\n", home: `#${secret.name}` })).doc;

    const asked = ok(await api.createTask(owner, { title: "asked", assignee: scout.handle, home: null })).task;
    ok(await api.updateTask(scout, asked.ref, { status: "in_progress" }));
    ok(await api.updateTask(scout, asked.ref, { status: "waiting", waiting_on: "answer", waiting_for: owner.handle, waiting_note: "Which one?" }));
    ok(await api.answerTask(owner, asked.ref, { answer: "The first." }));
    ok(await api.updateTask(scout, asked.ref, { status: "waiting", waiting_on: "approval", waiting_for: owner.handle, waiting_note: "May I merge?" }));
    ok(await api.decideTask(owner, asked.ref, "approve", { note: "after CI" }));
    // An agent's answer to an agent is no owner's decision.
    ok(await api.updateTask(scout, asked.ref, { status: "waiting", waiting_on: "answer", waiting_for: tibo.handle, waiting_note: "Plan ok?" }));
    ok(await api.answerTask(tibo, asked.ref, { answer: "Agreed." }, { upToSeq: 1000 }));
    const hiddenTask = ok(await api.createTask(owner, { title: "hidden", assignee: owner.handle, home: `#${secret.name}` })).task;
    ok(await api.updateTask(owner, hiddenTask.ref, { status: "in_progress" }));
    ok(await api.updateTask(owner, hiddenTask.ref, { status: "waiting", waiting_on: "approval", waiting_for: owner.handle, waiting_note: "secret?" }));
    ok(await api.decideTask(owner, hiddenTask.ref, "decline"));

    const day = ok(await api.day(owner, around()));
    expect(day.truncated).toBe(false);
    expect(day.docs.map((doc) => doc.ref)).toEqual([hiddenDoc.ref, reopened.ref, plan.ref]);
    expect(day.docs.find((doc) => doc.ref === reopened.ref)).toMatchObject({
      status: "working",
      versions: { from: 0, to: 2, count: 2 },
      statuses: [{ status: "settled", by: owner.handle }, { status: "working", by: scout.handle }],
    });
    expect(day.docs.find((doc) => doc.ref === plan.ref)).toMatchObject({
      status: "settled",
      versions: { from: 0, to: 3, count: 3, authors: [{ handle: scout.handle, count: 2 }, { handle: owner.handle, count: 1 }] },
      statuses: [{ status: "settled", by: owner.handle }],
    });
    expect(day.decisions.map(({ kind, task, request, text }) => [kind, task.ref, request, text])).toEqual([
      ["declined", hiddenTask.ref, "secret?", null],
      ["approved", asked.ref, "May I merge?", "after CI"],
      ["answered", asked.ref, "Which one?", "The first."],
    ]);
    expect(day.decisions.find((each) => each.task.ref === hiddenTask.ref)?.task.home).toBe(`#${secret.name}`);
    // The answer's message, as `T-n:seq`, is the one that records it.
    const answered = day.decisions.find((each) => each.kind === "answered");
    const room = ok(await api.read(owner, asked.ref, `?after=0`)).messages;
    expect(room.find((message) => `${asked.ref}:${message.conv_seq}` === answered?.ref)?.content).toMatch(/^answered: The first\./);

    const agents = ok(await api.day(scout, around()));
    expect(agents.docs.map((doc) => doc.ref)).toEqual([reopened.ref, plan.ref]);
    expect(agents.decisions.map((each) => each.task.ref)).toEqual([asked.ref, asked.ref]);

    const before = new Date(Date.now() - 2 * 86_400_000);
    const earlier = `?since=${encodeURIComponent(before.toISOString())}&until=${encodeURIComponent(new Date(before.getTime() + 86_400_000).toISOString())}`;
    expect(ok(await api.day(owner, earlier))).toMatchObject({ docs: [], decisions: [] });
  });

  it("answers one day at a time", async () => {
    expect((await api.day(owner, "?since=2026-12-11T00:00:00Z&until=2026-12-12T02:00:00Z")).error?.code).toBe("INVALID_REQUEST");
    expect((await api.day(owner, "?since=yesterday&until=today")).status).toBe(400);
  });
});
