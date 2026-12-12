import { describe, expect, it } from "vitest";

import type { TaskDayEntryDto, TaskDayKind, TaskDto, TaskMergedPrDto, TaskStatus } from "@pier/shared/protocol";

import { daySpan, formatDateKeyDay, shiftDateKey } from "../time.ts";
import type { BoardColumn, TaskCard } from "./board.ts";
import { arrangeDay, dayProjects, needsAttention, STUCK_WAIT_MS, stuckLabel, uniquePrs } from "./today.ts";

const task = (number: number, status: TaskStatus, overrides: Partial<TaskDto> = {}): TaskDto => ({
  id: `task-${number}`,
  ref: `T-${number}`,
  title: `Task ${number}`,
  status,
  waiting_on: null,
  waiting_note: null,
  waiting_for: null,
  waiting_for_kind: null,
  waiting_event_id: null,
  waiting_since: null,
  decisions: [],
  assignee: "scout",
  created_by: "tao",
  home: null,
  workroom_conversation_id: `room-${number}`,
  origin_message_id: null,
  labels: {},
  result: null,
  depends_on: [],
  blocked: false,
  workspaces: [],
  created_at: "2026-12-01T10:00:00.000Z",
  updated_at: "2026-12-01T10:00:00.000Z",
  ...overrides,
});
const home = (name: string): TaskDto["home"] => ({ id: `home-${name}`, kind: "channel", name, target: `#${name}` });
const pr = (repo: string, number: number, deployed?: boolean): TaskMergedPrDto => ({
  repo,
  number,
  url: `https://github.com/${repo}/pull/${number}`,
  merge_commit: "a".repeat(40),
  ...(deployed === undefined ? {} : { deployed }),
});
const entry = (kind: TaskDayKind, number: number, at: string, overrides: Partial<TaskDto> = {}, prs: TaskMergedPrDto[] = []): TaskDayEntryDto => ({
  task: task(number, kind === "moving" ? "in_progress" : kind, overrides),
  kind,
  at,
  messages: 0,
  merged_prs: prs,
});

describe("arrangeDay", () => {
  const entries = [
    entry("done", 1, "2026-12-12T09:00:00Z", { home: home("pier") }, [pr("o/pier", 7, false)]),
    entry("done", 2, "2026-12-12T11:00:00Z", { home: home("pier") }, [pr("o/pier", 8, true), pr("O/Pier", 7, false)]),
    entry("done", 3, "2026-12-12T10:00:00Z", { home: home("money") }, [pr("o/voyager", 1)]),
    entry("done", 4, "2026-12-12T08:00:00Z"),
    entry("canceled", 5, "2026-12-12T07:00:00Z", { home: home("pier") }),
    entry("moving", 6, "2026-12-12T12:00:00Z", { home: home("money") }),
  ];

  it("groups what was done by project, the biggest first and each the latest first, and counts each pull request once", () => {
    const day = arrangeDay(entries, "all");
    expect(day.done.map((group) => [group.name, group.entries.map((each) => each.task.ref)])).toEqual([
      ["#pier", ["T-2", "T-1"]],
      ["#money", ["T-3"]],
      ["No Home", ["T-4"]],
    ]);
    expect(day.doneCount).toBe(4);
    expect(day.mergedPrs.map((each) => `${each.repo}#${each.number}`)).toEqual(["o/pier#7", "o/pier#8", "o/voyager#1"]);
    expect(day.notInBuild).toBe(1);
    // Canceled is listed apart and not counted as done.
    expect(day.canceled.map((each) => each.task.ref)).toEqual(["T-5"]);
    expect(day.moving.map((group) => group.name)).toEqual(["#money"]);
    expect(day.movingCount).toBe(1);
  });

  it("keeps only the project asked for, or the Tasks without a Home", () => {
    expect(arrangeDay(entries, "#money").done.map((group) => group.name)).toEqual(["#money"]);
    expect(arrangeDay(entries, "#money").mergedPrs).toHaveLength(1);
    expect(arrangeDay(entries, "none").done.map((group) => group.name)).toEqual(["No Home"]);
  });

  it("names the day's projects for the filter", () => {
    expect(dayProjects(entries)).toEqual([
      { value: "#money", label: "#money" },
      { value: "#pier", label: "#pier" },
      { value: "none", label: "No Home" },
    ]);
  });

  it("counts a pull request on two Tasks once", () => {
    expect(uniquePrs([entry("done", 1, "2026-12-12T09:00:00Z", {}, [pr("o/r", 1)]), entry("done", 2, "2026-12-12T09:00:00Z", {}, [pr("o/r", 1)])])).toHaveLength(1);
  });
});

const card = (t: TaskDto, waitsOnMe = false): TaskCard => ({
  task: t,
  inbox: undefined,
  working: false,
  activeRun: undefined,
  queued: undefined,
  scheduledWakes: [],
  unattended: false,
  heldUpBy: [],
  waitsOnMe,
});

describe("needsAttention", () => {
  const now = Date.parse("2026-12-12T12:00:00Z");
  const ago = (ms: number): string => new Date(now - ms).toISOString();
  const waiting = (number: number, on: "answer" | "external", whom: string | null, since: string, extra: Partial<TaskDto> = {}): TaskDto =>
    task(number, "waiting", { waiting_on: on, waiting_for: whom, waiting_for_kind: whom === null ? null : "agent", waiting_since: since, ...extra });
  const columns: BoardColumn[] = [
    { id: "requests", title: "Waiting on you", cards: [card(task(1, "waiting", { waiting_on: "approval", waiting_for: "tao" }), true)] },
    { id: "running", title: "Running", cards: [] },
    {
      id: "waiting",
      title: "Waiting",
      cards: [
        card(waiting(2, "answer", "tibo", ago(STUCK_WAIT_MS + 1))),
        card(waiting(3, "answer", "tibo", ago(STUCK_WAIT_MS - 60_000))),
        card(waiting(4, "external", null, ago(2 * STUCK_WAIT_MS), { home: home("money") })),
        // Waiting on a pull request or a return: not waiting on anyone.
        card(task(5, "in_progress", { watched_prs: [{ pr: "o/r#1", last_event_at: ago(3 * STUCK_WAIT_MS) }] })),
      ],
    },
    { id: "unattended", title: "Unattended", cards: [card(task(6, "in_progress"))] },
  ];

  it("lists what waits on you, and as stuck the unattended and what waited on another or outside Pier a day or more", () => {
    const attention = needsAttention(columns, now, "all");
    expect(attention?.waitingOnYou.map((each) => each.task.ref)).toEqual(["T-1"]);
    expect(attention?.stuck.map((each) => [each.card.task.ref, stuckLabel(each.reason)])).toEqual([
      ["T-6", "Unattended"],
      ["T-2", "Waiting on @tibo"],
      ["T-4", "Waiting outside Pier"],
    ]);
  });

  it("keeps to the project asked for, and waits for the board", () => {
    expect(needsAttention(columns, now, "#money")?.stuck.map((each) => each.card.task.ref)).toEqual(["T-4"]);
    expect(needsAttention(undefined, now, "all")).toBeUndefined();
  });
});

describe("days", () => {
  it("steps calendar days across months and years", () => {
    expect(shiftDateKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDateKey("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("spans a day from its midnight to the next, in the zone the page shows", () => {
    const span = daySpan("2026-12-12", "Asia/Shanghai");
    expect([span.since.toISOString(), span.until.toISOString()]).toEqual(["2026-12-11T16:00:00.000Z", "2026-12-12T16:00:00.000Z"]);
    const far = daySpan("2026-12-12", "Pacific/Kiritimati");
    expect([far.since.toISOString(), far.until.toISOString()]).toEqual(["2026-12-11T10:00:00.000Z", "2026-12-12T10:00:00.000Z"]);
    const west = daySpan("2026-12-12", "Etc/GMT+12");
    expect(west.since.toISOString()).toBe("2026-12-12T12:00:00.000Z");
  });

  it("is 25 hours on the day the clocks go back, and 23 on the day they go forward", () => {
    const back = daySpan("2026-11-01", "America/New_York");
    expect(back.until.getTime() - back.since.getTime()).toBe(25 * 60 * 60 * 1000);
    const forward = daySpan("2026-03-08", "America/New_York");
    expect(forward.until.getTime() - forward.since.getTime()).toBe(23 * 60 * 60 * 1000);
  });

  it("names a day by its weekday and date", () => {
    expect(formatDateKeyDay("2026-12-12")).toBe("Sat, Dec 12");
  });
});
