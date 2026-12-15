import { describe, expect, it } from "vitest";

import { groupTaskView, parseTaskView, taskViewBlocks, type TaskView, type TaskViewTask } from "./protocol/index.ts";

const view = (source: string): TaskView => {
  const parsed = parseTaskView(source);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.view;
};
const refusal = (source: string): string => {
  const parsed = parseTaskView(source);
  if (parsed.ok) throw new Error(`accepted: ${source}`);
  return parsed.message;
};

describe("parseTaskView", () => {
  it("reads the five keys, with the defaults for those left out", () => {
    expect(view("filter: status=open\ngroup: home\n")).toEqual({
      query: "limit=200",
      filterLine: 1,
      group: { by: "home" },
      sort: "updated",
      show: { assignee: true, pr: true, labels: [] },
      layout: "columns",
    });
    expect(view("\n  sort: waiting-age\nshow: pr, label:phase\nlayout: list\ngroup: label:phase")).toMatchObject({
      query: "limit=200",
      filterLine: undefined,
      group: { by: "label", name: "phase" },
      sort: "waiting-age",
      show: { assignee: false, pr: true, labels: ["phase"] },
      layout: "list",
    });
    expect(view("show:").show).toEqual({ assignee: false, pr: false, labels: [] });
  });

  it("maps the filter as pier task list maps its options", () => {
    expect(view("filter: status=waiting,todo assignee=@ada home=general label=phase=b").query).toBe(
      "status=waiting%2Ctodo&assignee=ada&home=%23general&label=phase%3Db&limit=200",
    );
    expect(view("filter: mine waiting-on-me ready home=@bob").query).toBe("assignee=me&waiting_for=me&ready=true&home=%40bob&limit=200");
    // `open` alone is the server's default; beside others it stands for the statuses not closed.
    expect(view("filter: status=open").query).toBe("limit=200");
    expect(view("filter: status=open,done").query).toBe("status=backlog%2Ctodo%2Cin_progress%2Cwaiting%2Cdone&limit=200");
    expect(view("filter: status=done,all").query).toBe("status=all&limit=200");
  });

  it("names the line of what it does not know, and guesses nothing", () => {
    expect(refusal("filter: status=open\ngrup: home")).toBe('Line 2: Unknown key "grup". Use filter, group, sort, show or layout.');
    expect(refusal("group: hme")).toBe('Line 1: Unknown group "hme". Use status, home, assignee or label:<name>.');
    expect(refusal("\nsort: oldest")).toBe('Line 2: Unknown sort "oldest". Use updated or waiting-age.');
    expect(refusal("layout: board")).toBe('Line 1: Unknown layout "board". Use columns or list.');
    expect(refusal("show: assignee, title")).toMatch(/^Line 1: Unknown item "title" in show/);
    expect(refusal("group home")).toMatch(/^Line 1: Write each line as key: value/);
    expect(refusal("group: home\ngroup: status")).toBe("Line 2: group is given twice.");
    expect(refusal("filter: status=opened")).toMatch(/^Line 1: Unknown status "opened"/);
    expect(refusal("filter: owner=@ada")).toMatch(/^Line 1: Unknown filter "owner"/);
    expect(refusal("filter: mine assignee=@ada")).toBe("Line 1: Use mine or assignee, not both.");
    expect(refusal("filter: status=todo status=done")).toBe("Line 1: status is given twice in the filter.");
    expect(refusal("filter: label=phase")).toMatch(/^Line 1: Give the label as label=name=value/);
    expect(refusal("filter: ready=true")).toBe('Line 1: ready takes no value: write just "ready".');
    expect(refusal("filter: home")).toMatch(/^Line 1: Give home a value/);
  });
});

const task = (values: Partial<TaskViewTask> & { readonly ref: string }): TaskViewTask & { readonly ref: string } => ({
  status: "todo",
  home: null,
  assignee: null,
  labels: {},
  updated_at: "2026-12-01T00:00:00Z",
  waiting_since: null,
  ...values,
});
const home = (name: string) => ({ id: `id-${name}`, kind: "channel" as const, name, target: `#${name}` });
const refs = (groups: ReturnType<typeof groupTaskView<ReturnType<typeof task>>>) =>
  groups.map((group) => [group.title, group.tasks.map((one) => one.ref)]);

describe("groupTaskView", () => {
  const tasks = [
    task({ ref: "T-1", home: home("web"), assignee: "ada", status: "done", updated_at: "2026-12-03T00:00:00Z" }),
    task({ ref: "T-2", home: home("api"), status: "waiting", waiting_since: "2026-12-02T00:00:00Z", labels: { phase: "b" } }),
    task({ ref: "T-3", assignee: "bob", status: "waiting", waiting_since: "2026-12-01T00:00:00Z", labels: { phase: "a" } }),
    task({ ref: "T-4", home: home("web"), status: "in_progress", updated_at: "2026-12-05T00:00:00Z" }),
  ];

  it("groups by status in the order of the way to done, leaving out empty groups", () => {
    expect(refs(groupTaskView(tasks, { group: { by: "status" }, sort: "updated" }))).toEqual([
      ["Waiting", ["T-2", "T-3"]],
      ["In progress", ["T-4"]],
      ["Done", ["T-1"]],
    ]);
  });

  it("groups by Home, assignee or label by name, those without one last", () => {
    expect(refs(groupTaskView(tasks, { group: { by: "home" }, sort: "updated" }))).toEqual([
      ["#api", ["T-2"]],
      ["#web", ["T-4", "T-1"]],
      ["Everyone", ["T-3"]],
    ]);
    expect(refs(groupTaskView(tasks, { group: { by: "assignee" }, sort: "updated" }))).toEqual([
      ["@ada", ["T-1"]],
      ["@bob", ["T-3"]],
      ["Nobody", ["T-4", "T-2"]],
    ]);
    expect(refs(groupTaskView(tasks, { group: { by: "label", name: "phase" }, sort: "updated" }))).toEqual([
      ["a", ["T-3"]],
      ["b", ["T-2"]],
      ["No phase", ["T-4", "T-1"]],
    ]);
  });

  it("puts Tasks without the label in its own group, whatever the label's name", () => {
    for (const name of ["constructor", "__proto__", "toString"]) {
      expect(refs(groupTaskView(tasks, { group: { by: "label", name }, sort: "updated" }))).toEqual([[`No ${name}`, ["T-4", "T-1", "T-2", "T-3"]]]);
    }
  });

  it("sorts by the longest wait first, then those not waiting by their last change", () => {
    const [all] = groupTaskView(tasks.map((one) => ({ ...one, home: null })), { group: { by: "home" }, sort: "waiting-age" });
    expect(all?.tasks.map((one) => one.ref)).toEqual(["T-3", "T-2", "T-4", "T-1"]);
  });
});

describe("taskViewBlocks", () => {
  it("finds the blocks with the line of their fence, and none inside a longer fence", () => {
    const content = [
      "# Views", //  1
      "", //         2
      "```pier-view", // 3
      "filter: status=open", // 4
      "group: home", // 5
      "```", //      6
      "", //         7
      "````markdown", // 8
      "```pier-view", // 9
      "group: assignee", // 10
      "```", //      11
      "````", //     12
      "~~~pier-view", // 13
      "~~~", //      14
      "```js", //    15
      "```pier-view", // 16
      "```", //      17
      "```pier-view x", // 18
      "layout: list", // 19
    ].join("\n");
    expect(taskViewBlocks(content)).toEqual([
      { line: 3, source: "filter: status=open\ngroup: home" },
      { line: 18, source: "layout: list" },
    ]);
  });

  it("reads a block in a quote or a list item as code, as the page does, and finds the next one at the first column", () => {
    const content = [
      "> ```pier-view", // 1
      "> group: status", // 2
      "> ```", //    3
      "", //         4
      "- an item", // 5
      "", //         6
      "  ```pier-view", // 7
      "  group: assignee", // 8
      "```pier-view", // 9: back at the first column, the item and its fence are over
      "group: home", // 10
      "```", //      11
      "1. ```pier-view", // 12
      "   layout: list", // 13
      "   ```", //   14
    ].join("\n");
    expect(taskViewBlocks(content)).toEqual([{ line: 9, source: "group: home" }]);
  });

  it("keeps an indented top-level fence open through lines at the first column", () => {
    const content = [
      "Text.", //    1
      "", //         2
      "  ````markdown", // 3: indented, but in no list item
      "Example:", // 4
      "", //         5
      "```pier-view", // 6: inside the outer fence
      "group: home", // 7
      "```", //      8
      "  ````", //   9
      "```pier-view", // 10
      "group: status", // 11
      "```", //      12
    ].join("\n");
    expect(taskViewBlocks(content)).toEqual([{ line: 10, source: "group: status" }]);
  });

  it("ends a list item only after a blank line or at a new block, not at a lazy line", () => {
    const content = [
      "- an item", // 1
      "carried on lazily", // 2
      "  ```pier-view", // 3: still in the item
      "  group: home", // 4
      "  ```", //    5
      "", //         6
      "Back at the top.", // 7
      "", //         8
      "  ```js", //  9: an indented top-level fence
      "```pier-view", // 10: code in it
      "  ```", //    11
    ].join("\n");
    expect(taskViewBlocks(content)).toEqual([]);
  });
});
