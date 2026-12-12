import { describe, expect, it } from "vitest";
import type { InboxEntry, RunDto, TaskDto, WakeDto } from "@pier/shared/protocol";

import { filterActivityRows, groupActivityRows } from "./activityFeed.ts";
import { activityOverview, buildActivityRows } from "./liveActivity.ts";
import { arrangeBoard } from "./tasks/board.ts";
import { prLabel, returnLabel, waitAge } from "./tasks/liveLabels.ts";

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
