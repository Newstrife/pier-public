import { describe, expect, it } from "vitest";
import type { InboxEntry, RunDto, TaskDto, WakeDto } from "@pier/shared/protocol";

import { filterActivityRows, groupActivityRows } from "./activityFeed.ts";
import { activityOverview, buildActivityRows } from "./liveActivity.ts";
import { arrangeBoard } from "./tasks/board.ts";
import { prLabel, returnLabel, waitAge, wakePreview } from "./tasks/liveLabels.ts";

const now = Date.parse("2026-12-12T13:25:00Z");
const task: TaskDto = {
  ref: "T-381", title: "Verify the upgrade", id: "task", workroom_conversation_id: "room",
  assignee: "v50", created_by: "owner", status: "waiting", decisions: [], labels: {}, result: null,
  depends_on: [], blocked: false, workspaces: [], watched_prs: [], home: null, origin_message_id: null,
  waiting_for: "scout", waiting_for_kind: "agent", waiting_on: "answer", waiting_note: "Check the version.",
  waiting_event_id: "ask", waiting_since: "2026-12-12T10:00:00Z",
  created_at: "2026-12-11T13:25:00Z", updated_at: "2026-12-12T10:00:00Z",
};
const wake: WakeDto = {
  number: 1, agent_handle: "scout", due_at: "2026-12-12T14:35:00Z", reason: "Check the build.",
  created_at: task.created_at, conversation: { id: "room", target: task.ref, kind: "task", name: null },
};
const run: RunDto = {
  agent_handle: "scout", status: "running", id: "run", runner_id: "mini", runner_name: "mini",
  runtime: "claude", for_task: false, started_at: wake.due_at, conversation: wake.conversation, side_question: { available: true },
};
const work = {
  me: "owner", viewerKind: "human" as const, agents: new Set(["scout", "v50"]),
  runs: [], queued: [], wakes: [wake], open: [task], inbox: [],
};
const history: InboxEntry = {
  conversation: wake.conversation, unread: 1, mentioned: true, unread_capped: false, last_chat_at: task.updated_at, task,
};
const inputs = { now, zone: "UTC", pages: [{ entries: [history] }, { entries: [history] }], work };

describe("the live Activity overview", () => {
  it("shows the local check-in and elapsed wait, then finds the same question under both filters", () => {
    const waiting = buildActivityRows(inputs);
    expect(waiting).toHaveLength(1);
    expect(waiting[0]?.chips.map((chip) => chip.label)).toEqual(["Waiting on @scout · 3h", "@scout · Back 14:35", "@v50"]);
    const rows = buildActivityRows({ ...inputs, work: { ...work, runs: [run, { ...run, agent_handle: "v50" }] } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ group: "waiting", workingLabel: "@scout, @v50 are working", unread: { mentioned: true } });
    expect(rows[0]?.chips.map((chip) => chip.label)).toEqual(["Waiting on @scout · 3h"]);
    expect(groupActivityRows(rows, new Date(now)).map((group) => group.key)).toEqual(["waiting"]);
    expect(activityOverview(rows, "all").map((item) => item.count)).toEqual([0, 1, 1, 0]);
    expect(activityOverview(rows, "thread").map((item) => item.count)).toEqual([0, 0, 0, 0]);
    for (const focus of ["running", "waiting"] as const) {
      expect(filterActivityRows(rows, { kind: "all", onlyAttention: false, focus })).toEqual(rows);
    }
  });

  it("uses the assignee's own return for an external wait even when another agent comes back earlier", () => {
    const external: TaskDto = { ...task, waiting_for: null, waiting_for_kind: null, waiting_on: "external", waiting_note: "Fly support" };
    const ownerWake = { ...wake, number: 2, agent_handle: "v50", due_at: "2026-12-12T20:00:00Z" };
    const rows = buildActivityRows({ ...inputs, pages: [], work: { ...work, open: [external], wakes: [wake, ownerWake] } });
    expect(rows[0]?.chips.map((chip) => chip.label)).toEqual(["External · 3h", "Back 20:00", "@v50"]);
  });

  it("shows open PR numbers without claiming that the machine is connected", () => {
    const resumed: TaskDto = {
      ...task, status: "in_progress", waiting_for: null, waiting_on: null, waiting_for_kind: null,
      waiting_since: null, waiting_note: null, watched_prs: [
        { pr: "org/pier#274", last_event_at: "2026-12-12T11:25:00Z" },
        { pr: "org/pier#275", last_event_at: task.updated_at },
      ],
    };
    const question: TaskDto = { ...task, waiting_for: "owner", waiting_for_kind: "human", watched_prs: resumed.watched_prs };
    const asked = buildActivityRows({ ...inputs, pages: [], work: { ...work, open: [question], wakes: [] } });
    expect(asked.map((row) => row.group)).toEqual(["requests"]);
    const rows = buildActivityRows({ ...inputs, pages: [], work: { ...work, open: [resumed], wakes: [] } });
    expect(rows[0]?.group).toBe("waiting");
    expect(rows[0]?.chips[0]).toMatchObject({ label: "PR #274, #275 · Last event 2h ago" });
    const duplicates = ["org/a#1", "org/b#1"].map((pr) => ({ pr, last_event_at: task.updated_at }));
    expect(prLabel(duplicates, now)?.label).toBe("PR org/a#1, org/b#1 · Last event 3h ago");
    expect(prLabel([], now)).toBeUndefined();
  });

  it("omits idle and hidden Runs and distinguishes a queued thread from a running one", () => {
    const conversation = { kind: "thread" as const, target: "#pier:1", name: null, id: "chat" };
    const rows = buildActivityRows({ ...inputs, pages: [], work: {
      ...work, open: [], runs: [{ ...run, conversation: null }, { ...run, status: "idle" }],
      queued: [{ ...run, conversation, reason: "no_slot", since: task.created_at, until: null, held_by: [] }],
    } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ group: "waiting", target: "#pier:1", chips: [{ label: "@scout · Waiting for a slot" }] });
    expect(activityOverview(rows, "all").map((item) => item.count)).toEqual([0, 0, 1, 0]);
  });

  it("keeps useful references in a return preview and drops only its own repeated prefix", () => {
    expect(wakePreview("T-12", "T-12：核对 PR")).toBe("核对 PR");
    expect(wakePreview("T-12", "T-12: Check the build.")).toBe("Check the build.");
    for (const text of [null, "T-12", "T-12:3 Check this.", "T-123: Recheck", "T-2 Check"]) {
      expect(wakePreview("T-12", text)).toBe(text);
    }
  });

  it("shows the return date in the reader's time zone and never guesses the wait time", () => {
    const future = { ...wake, due_at: "2026-12-18T01:53:00Z" };
    expect(returnLabel(future, now, "America/Los_Angeles")).toBe("Back Dec 17 17:53");
    expect(returnLabel(wake, Date.parse(wake.due_at), "UTC")).toBe("Due now");
    expect(waitAge({ waiting_since: null }, now)).toBeUndefined();
    expect(waitAge({ waiting_since: "2026-12-06T13:25:00Z" }, now)).toBe("6d");
  });
});

const page = (summary: TaskDto) => ({ entries: [{ ...history, unread: 2, task: summary }] });
const requests = (rows: ReturnType<typeof buildActivityRows>) => activityOverview(rows, "all").find((group) => group.id === "requests")?.count;

describe("Activity next to a Board whose Task list and history pages are not equally fresh (T-416)", () => {
  const working: TaskDto = {
    ...task, status: "in_progress", waiting_for: null, waiting_for_kind: null, waiting_on: null,
    waiting_note: null, waiting_event_id: null, waiting_since: null,
  };
  const asksOwner: TaskDto = { ...task, waiting_for: "owner", waiting_for_kind: "human", waiting_note: "Which one?" };

  it("distinguishes a request for the owner from a Task with no follow-up", () => {
    const request = buildActivityRows({ ...inputs, pages: [], work: { ...work, open: [asksOwner], wakes: [] } });
    const unattended = buildActivityRows({ ...inputs, pages: [], work: { ...work, open: [working], wakes: [] } });
    expect(request[0]?.chips[0]?.tone).toBe("signal");
    expect(unattended[0]?.chips).toContainEqual({ label: "No follow-up scheduled", tone: "amber" });
  });

  it("lists a question the Task list already has, though the loaded history still says the Task is in progress", () => {
    const sources = { ...work, wakes: [], open: [asksOwner] };
    const rows = buildActivityRows({ ...inputs, pages: [page(working)], work: sources });
    expect(arrangeBoard({ ...sources, closed: [] }).find((column) => column.id === "requests")?.cards).toHaveLength(1);
    expect(requests(rows)).toBe(1);
    expect(rows[0]).toMatchObject({ group: "requests", unread: { count: 2 }, preview: "Which one?" });
  });

  it("drops a question the Task list says was answered, though the loaded history still asks it", () => {
    const sources = { ...work, wakes: [], open: [working], runs: [{ ...run, for_task: true }] };
    const rows = buildActivityRows({ ...inputs, pages: [page(asksOwner)], work: sources });
    expect(requests(rows)).toBe(0);
    expect(rows[0]).toMatchObject({ group: "running", workingLabel: "@scout is working", chips: [] });
  });
});

describe("requests in Activity", () => {
  const mine: TaskDto = {
    ...task, waiting_for: "owner", waiting_for_kind: "human", waiting_by: "scout",
    waiting_note: "Which layout?", waiting_options: [{ text: "List" }, { text: "Grid" }],
  };
  const request = (overrides: Partial<TaskDto> = {}) => buildActivityRows({
    ...inputs, pages: [], work: { ...work, open: [{ ...mine, ...overrides }] },
  })[0]?.request;

  const ask = (ref: string, waiting_since: string | null) => ({ ...mine, id: ref, workroom_conversation_id: ref, ref, waiting_since });
  const withNote = (waiting_note: string) => request({ waiting_note });
  it("sorts the request section by wait time, keeping undated Tasks before Docs and other groups in order", () => {
    const doc: InboxEntry = {
      ...history, task: undefined, conversation: { kind: "doc", id: "doc", target: "D-1", name: null },
      doc: { title: "Guide", status: "working", version: 1, needs_me: true, open_comments: 1 },
    };
    const open = [ask("T-6", null), ask("T-5", "2026-12-12T11:50:00Z"), ask("T-2", "2026-12-12T08:00:00Z"), task];
    const rows = buildActivityRows({ ...inputs, unreadDocs: [doc], work: { ...work, open } });
    const groups = groupActivityRows(rows, new Date(now));
    expect(groups.map((group) => group.rows.map((row) => row.target))).toEqual([["T-2", "T-5", "T-6", "D-1"], [task.ref]]);
    expect(groups[0]?.rows.map((row) => row.request?.age)).toEqual(["5h 25m", "1h 35m", undefined, undefined]);
    expect(activityOverview(rows, "all")[0]?.count).toBe(4);
    expect(activityOverview(rows, "task")[0]?.count).toBe(3);
    expect(rows.at(-1)?.request).toBeUndefined();
  });

  it("offers only complete short answers bound to the current question", () => {
    expect(request()).toMatchObject({
      action: "Choose", asker: "scout", prompt: "Which layout?", quick: { task: mine, options: mine.waiting_options },
    });
    expect(request({ waiting_note: "看板默认按什么分组？", waiting_options: [{ text: "按状态" }, { text: "按负责人" }] })?.quick).toBeDefined();
    for (const overrides of [
      { waiting_event_id: null }, { waiting_note: null }, { waiting_note: "Which layout?\nCheck the phone too." },
      { waiting_note: "See [the options](https://example.com)." }, { waiting_note: "a".repeat(73) },
      { waiting_options: [{ text: "No", detail: "Cancel the release" }] },
      { waiting_note: "看板默认按什么分组？".repeat(4) },
      { waiting_options: [{ text: "a".repeat(25) }] },
      { waiting_options: [{ text: "按时间".repeat(4) }, { text: "按名称".repeat(4) }] },
      { waiting_options: ["A", "B", "C", "D"].map((text) => ({ text })) },
      { waiting_questions: [{ text: "First?", options: [{ text: "Yes" }] }] },
      { waiting_on: "approval", waiting_options: [{ text: "Yes", decision: "approved" }] },
    ] satisfies Partial<TaskDto>[]) {
      expect(request(overrides)?.quick).toBeUndefined();
    }
    expect(request({ waiting_on: "approval" })?.action).toBe("Review");
  });

  it("links one explicit GitHub PR, keeping the words around it and refusing ambiguous destinations", () => {
    const href = "https://github.com/example/pier/pull/42";
    expect(withNote(`请合并 PR #42（${href}）。`)).toMatchObject({
      prompt: "请合并 PR #42。", pr: { href, label: "PR #42" }, quick: undefined,
    });
    expect(withNote(`See [the change](${href}) and ${href}.`)?.prompt).toBe("See the change and PR #42.");
    expect(withNote(`Merge PR #42 once ready. ${href}`)?.prompt).toBe("Merge PR #42 once ready.");
    for (const note of [`${href} and ${href}3`, `${href} and ${href}3/files`, "PR #42", `${href}/files`, `https://example.org/?next=${href}`]) {
      expect(withNote(note)?.pr).toBeUndefined();
    }
  });
});
