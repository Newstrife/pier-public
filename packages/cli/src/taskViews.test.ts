import { describe, expect, it } from "vitest";

import type { TaskDto, TasksResponse } from "@pier/shared/protocol";

import { ApiError } from "./api.ts";
import { formatTaskViews, readTaskViews } from "./taskViews.ts";

const task = (number: number, values: Partial<TaskDto> = {}): TaskDto =>
  ({
    ref: `T-${number}`,
    title: `Task ${number}`,
    status: "todo",
    waiting_on: null,
    waiting_for: null,
    assignee: null,
    home: null,
    labels: {},
    blocked: false,
    updated_at: new Date(Date.UTC(2026, 11, 1) + number * 60_000).toISOString(),
    waiting_since: null,
    ...values,
  }) as TaskDto;
const many = (count: number, truncated: boolean): TasksResponse => ({ tasks: Array.from({ length: count }, (_, at) => task(count - at)), truncated });
const home = (name: string) => ({ id: `id-${name}`, kind: "channel" as const, name, target: `#${name}` });

/** Answers each query with the Tasks given for it, and records what was asked. */
function client(answers: Record<string, TasksResponse | Error>) {
  const asked: string[] = [];
  return {
    asked,
    get: async <T,>(path: string): Promise<T> => {
      asked.push(path);
      const answer = answers[path];
      if (answer === undefined) throw new Error(`unexpected ${path}`);
      if (answer instanceof Error) throw answer;
      return answer as T;
    },
  };
}

const doc = [
  "# Board", // 1
  "", // 2
  "```pier-view", // 3
  "filter: status=open", // 4
  "group: home", // 5
  "```", // 6
  "", // 7
  "```pier-view", // 8
  "filter: assignee=@nobody", // 9
  "```", // 10
  "", // 11
  "```pier-view", // 12
  "grup: home", // 13
  "```", // 14
  "", // 15
  "````markdown", // 16
  "```pier-view", // 17
  "group: status", // 18
  "```", // 19
  "````", // 20
].join("\n");

describe("readTaskViews", () => {
  it("prints each block's Tasks by group, and a block that fails or is wrong on its own", async () => {
    const api = client({
      "/api/tasks?limit=200": {
        tasks: [task(3, { home: home("web"), assignee: "ada" }), task(2, { home: home("api") }), task(1, { home: home("web"), status: "waiting", waiting_on: "external" })],
        truncated: false,
      },
      "/api/tasks?assignee=nobody&limit=200": new ApiError(404, { error: { code: "NOT_FOUND", message: "There is no @nobody." } }),
    });
    const views = await readTaskViews(api, doc);
    // The block inside the four-backtick example is code, and the wrong one is not asked for.
    expect(api.asked).toEqual(["/api/tasks?limit=200", "/api/tasks?assignee=nobody&limit=200"]);
    expect(formatTaskViews(views)).toBe(
      [
        "pier-view at line 3: 3 Tasks by home",
        "  #api (1)",
        "    T-2  todo    #api  Task 2",
        "  #web (2)",
        "    T-3  todo                                @ada  #web  Task 3",
        "    T-1  waiting for something outside Pier        #web  Task 1",
        "",
        "pier-view at line 8: Line 1 (filter): There is no @nobody.",
        "",
        'pier-view at line 12: Line 1: Unknown key "grup". Use filter, group, sort, show or layout.',
      ].join("\n"),
    );
  });

  it("says when nothing matches, and when only the newest 200 are shown", async () => {
    const none = await readTaskViews(client({ "/api/tasks?ready=true&limit=200": { tasks: [], truncated: false } }), "```pier-view\nfilter: ready\n```", 10);
    expect(formatTaskViews(none)).toBe("pier-view at line 10: No Tasks match this view.");

    const exactly = await readTaskViews(client({ "/api/tasks?limit=200": many(200, false) }), "```pier-view\nlayout: list\n```");
    expect(formatTaskViews(exactly)).toMatch(/^pier-view at line 1: 200 Tasks by status\n/);
    expect(formatTaskViews(exactly)).not.toMatch(/newest/);
    const over = await readTaskViews(client({ "/api/tasks?limit=200": many(200, true) }), "```pier-view\nlayout: list\n```");
    expect(formatTaskViews(over)).toMatch(/\n  Only the 200 newest matching Tasks are shown\.$/);
  });

  it("finds no block in a Doc without one", async () => {
    expect(await readTaskViews(client({}), "# Plain\n\n```js\nx\n```")).toEqual([]);
    expect(formatTaskViews([])).toBe("");
  });
});
