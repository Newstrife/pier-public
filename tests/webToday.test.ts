import { expect } from "vitest";

import type { DayRecordsResponse, TaskDayEntryDto, TaskDayResponse, TaskDto, TaskResponse } from "../packages/shared/src/protocol/index.ts";
import { describeWeb, webTest as it } from "./web/harness.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

const task = (number: number, status: TaskDto["status"], home: string): TaskDto => ({
  id: `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`,
  ref: `T-${number}`,
  title: `Task number ${number}`,
  status,
  waiting_on: null,
  waiting_note: null,
  waiting_for: null,
  waiting_for_kind: null,
  waiting_event_id: null,
  waiting_since: null,
  decisions: [],
  assignee: "keel",
  created_by: "ada",
  home: { id: `00000000-0000-4000-9000-${home.length}`, kind: "channel", name: home, target: `#${home}` },
  workroom_conversation_id: `00000000-0000-4000-a000-${String(number).padStart(12, "0")}`,
  origin_message_id: null,
  labels: {},
  result: null,
  depends_on: [],
  blocked: false,
  workspaces: [],
  merged_prs: [],
  created_at: "2026-12-01T00:00:00.000Z",
  updated_at: "2026-12-01T00:00:00.000Z",
});

const entry = (number: number, kind: TaskDayEntryDto["kind"], home: string, at: string, prs: number[] = []): TaskDayEntryDto => ({
  task: task(number, kind === "moving" ? "in_progress" : kind, home),
  kind,
  at,
  messages: kind === "moving" ? 3 : 0,
  merged_prs: prs.map((pr) => ({ repo: "o/pier", number: pr, url: `https://github.com/o/pier/pull/${pr}`, merge_commit: "c".repeat(40), deployed: pr % 2 === 0 })),
});

describeWeb("Today", () => {
  it("opens from the Board, groups the day by project with its pull requests, and steps back a day without the now-only parts", async ({ web }) => {
    const context = await web.browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: "Asia/Shanghai", serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    const asked: URLSearchParams[] = [];
    try {
      await page.route("**/api/tasks/day?**", (route) => {
        const query = new URL(route.request().url()).searchParams;
        asked.push(query);
        const since = query.get("since") ?? "";
        const at = new Date(Date.parse(since) + 10 * 60 * 60 * 1000).toISOString();
        const response: TaskDayResponse = {
          since,
          until: query.get("until") ?? "",
          truncated: false,
          release_tracked: true,
          entries: [
            ...Array.from({ length: 7 }, (_, index) => entry(100 + index, "done", "pier", at, index === 0 ? [41, 42] : [])),
            entry(200, "done", "money", at),
            entry(201, "canceled", "money", at),
            entry(300, "moving", "money", at),
          ],
        };
        return route.fulfill({ json: response });
      });
      await web.signIn(page);
      await page.goto(`${web.server.url}/#/board`);
      await page.getByRole("navigation", { name: "Board or Today" }).getByRole("link", { name: "Today" }).click();
      await expect.poll(() => page.evaluate("location.hash")).toBe("#/today");

      const done = page.getByRole("region", { name: /^Done/ });
      await done.getByRole("heading", { name: /#pier/ }).waitFor();
      // The biggest project first; five rows until asked for more; a canceled Task apart and not counted.
      expect(await done.getByRole("heading", { level: 3 }).allTextContents()).toEqual(["#pier7 done · 2 PRs", "#money1 done", "Canceled1 · not counted as done"]);
      expect(await done.getByRole("link").count()).toBe(6);
      await done.getByRole("button", { name: "Show 2 more" }).click();
      await expect.poll(() => done.getByRole("link").count()).toBe(8);
      await expect.poll(() => done.getByText("#41 +1 · 1 not listed in this build").count()).toBe(1);
      await page.getByRole("region", { name: /^Waiting on you/ }).waitFor();
      // The panel preserves the expanded project and the scrolled list underneath it.
      const overview = page.getByRole("region", { name: "The day at a glance" });
      await overview.getByRole("link", { name: "1 moving" }).click();
      await expect.poll(() => page.evaluate("location.hash")).toBe("#/today?pane=moving");
      await page.getByRole("region", { name: "Moving Tasks", exact: true }).getByText("T-300").waitFor();
      await page.keyboard.press("Escape");
      await expect.poll(() => page.evaluate("location.hash")).toBe("#/today");
      expect(await done.getByRole("link").count()).toBe(8);
      await page.getByRole("region", { name: /^Moving/ }).waitFor();
      const today = asked[0];
      expect(today !== undefined && Date.parse(today.get("until") ?? "") - Date.parse(today.get("since") ?? "")).toBe(DAY_MS);

      await page.getByRole("link", { name: "The day before" }).click();
      await expect.poll(() => page.evaluate("location.hash")).toMatch(/^#\/today\?day=\d{4}-\d{2}-\d{2}$/);
      await expect.poll(() => asked.length).toBe(2);
      expect(Date.parse(asked[1]?.get("since") ?? "")).toBe(Date.parse(today?.get("since") ?? "") - DAY_MS);
      await page.getByRole("link", { name: "Back to today" }).waitFor();
      // The link shows while the day before is still loading: wait for its tiles before checking what is left out.
      await overview.getByRole("link", { name: "1 moving" }).waitFor();
      expect(await page.getByRole("region", { name: "Computers" }).count()).toBe(0);
      expect(await page.getByRole("region", { name: /^Waiting on you/ }).count()).toBe(0);

      await page.getByRole("navigation", { name: "Board or Today" }).getByRole("link", { name: "Board" }).click();
      await expect.poll(() => page.evaluate("location.hash")).toBe("#/board");
      await page.goto(`${web.server.url}/#/today`);
      await page.getByRole("combobox", { name: "Filter by project" }).click();
      await page.getByRole("option", { name: "#pier" }).click();
      await overview.getByRole("link", { name: /Tasks done.*7/ }).waitFor();
      expect(await overview.getByText("Est. cost").count()).toBe(0);
      expect(await page.getByRole("region", { name: "Computers" }).count()).toBe(0);
      await page.getByRole("combobox", { name: "Filter by project" }).click();
      await page.getByRole("option", { name: "All projects" }).click();
      await overview.getByText("Est. cost").waitFor();
    } finally {
      await context.close();
    }
  }, 90_000);

  it("opens a real closing through the hourly chart on a phone and keeps the list usable when usage fails", async ({ web }) => {
    const context = await web.browser.newContext({
      viewport: { width: 390, height: 844 }, timezoneId: "America/Los_Angeles",
      colorScheme: "dark", isMobile: true, hasTouch: true, serviceWorkers: "block",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    try {
      const { task: closed } = await web.api<TaskResponse>("POST", "/api/tasks", {
        title: "Restore a draft", assignee: web.workspace.agent.handle, home: null,
      });
      const path = `/api/tasks/${closed.ref}`;
      await web.api("PATCH", path, { status: "in_progress" }, web.workspace.agent.token);
      await web.api("PATCH", path, { status: "done" }, web.workspace.agent.token);
      let first = true;
      await page.route("**/api/usage?**", (route) => {
        if (!first) return route.continue();
        first = false;
        return route.fulfill({ status: 503, json: { error: { message: "Usage is offline." } } });
      });
      await web.signIn(page);
      await page.goto(`${web.server.url}/#/today`);
      const hours = page.getByRole("region", { name: "Hourly completions" });
      const bar = hours.getByRole("link", { name: /· 1 done/ });
      await bar.waitFor();
      await page.getByRole("alert").filter({ hasText: "Usage" }).getByRole("button", { name: "Retry" }).click();
      const overview = page.getByRole("region", { name: "The day at a glance" });
      await overview.getByText("0 Runs", { exact: true }).waitFor();
      expect(await page.getByRole("navigation", { name: "Day", exact: true }).evaluate((el) => el.parentElement!.clientHeight)).toBeLessThan(56);
      expect(await hours.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await bar.tap();
      const panel = page.getByRole("region", { name: /^Completed at/ });
      await panel.getByRole("link", { name: /Restore a draft/ }).tap();
      const detail = page.getByRole("region", { name: "Task " + closed.ref });
      await detail.waitFor();
      await page.goBack();
      await panel.waitFor();
      await panel.getByRole("link", { name: "Back to Today" }).tap();
      await overview.waitFor();
      await overview.getByRole("link", { name: /Tokens, seven-day table/ }).tap();
      const week = page.getByRole("region", { name: "Seven-day trends" });
      await week.waitFor();
      expect(await week.getByRole("link").filter({ hasText: /merged PRs/ }).count()).toBe(7);
      await page.goBack();
      await overview.getByRole("link", { name: /^Est. cost.*0/ }).tap();
      await page.getByRole("region", { name: "Token usage" }).getByText("Total tokens").waitFor();
      await page.goBack();
      const agents = page.getByRole("region", { name: "Agent results and usage" });
      await agents.evaluate((element) => element.scrollIntoView({ block: "center" }));
      const offset = await agents.evaluate((element) => element.getBoundingClientRect().top);
      expect(offset).toBeLessThan(550);
      await agents.getByRole("link", { name: "Agent review" }).tap();
      await page.getByRole("button", { name: "Review @" + web.workspace.agent.handle }).waitFor();
      await page.goBack();
      await agents.waitFor();
      // WebKit can round the scroll position by a CSS pixel when restoring the phone layout.
      await expect.poll(async () => Math.abs(await agents.evaluate((element) => element.getBoundingClientRect().top) - offset)).toBeLessThanOrEqual(1);
      await agents.getByRole("link", { name: /^@/ }).tap();
      await page.getByRole("region", { name: "Details of @" + web.workspace.agent.handle }).waitFor();
      await page.goBack();
      await agents.waitFor();
      expect(await page.evaluate("location.hash")).toBe("#/today");
    } finally {
      await context.close();
    }
  }, 90_000);

  it("lists the Docs the day changed and the owner's decisions, by project, and reads them again for the day before", async ({ web }) => {
    const context = await web.browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: "Asia/Shanghai", serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    const asked: string[] = [];
    try {
      await page.route("**/api/day?**", (route) => {
        const query = new URL(route.request().url()).searchParams;
        const since = query.get("since") ?? "";
        asked.push(since);
        const at = new Date(Date.parse(since) + 9 * 60 * 60 * 1000).toISOString();
        const first = asked.length === 1;
        const response: DayRecordsResponse = {
          since,
          until: query.get("until") ?? "",
          truncated: false,
          docs: first ? [
            { ref: "D-78", title: "What Pier can learn", status: "settled", home: "#notes", at,
              versions: { from: 0, to: 8, count: 8, authors: [{ handle: "tibo", count: 5 }, { handle: "max", count: 3 }] },
              statuses: [{ status: "settled", by: "ada", at }] },
            { ref: "D-2", title: "Guide", status: "working", home: "#pier", at,
              versions: { from: 49, to: 50, count: 1, authors: [{ handle: "pick", count: 1 }] }, statuses: [] },
          ] : [],
          decisions: first ? [
            { kind: "answered", ref: "T-554:7", task: { ref: "T-554", title: "Pick the proposals", home: "#notes" }, by: "ada", at,
              request: "Which ones?", text: "All five" },
            { kind: "approved", ref: "T-90:12", task: { ref: "T-90", title: "Merge the fix", home: "#pier" }, by: "ada", at,
              request: "May I merge PR #81?", text: null },
          ] : [],
        };
        return route.fulfill({ json: response });
      });
      await web.signIn(page);
      await page.goto(`${web.server.url}/#/today`);

      const docs = page.getByRole("region", { name: /^Docs/ });
      await docs.getByText("What Pier can learn").waitFor();
      await docs.getByText("New · v1 → v8").waitFor();
      await docs.getByText("8 edits · tibo 5, max 3").waitFor();
      await docs.getByText("Settled", { exact: true }).waitFor();
      expect(await docs.getByRole("link", { name: /D-78/ }).getAttribute("href")).toBe("#/d/D-78");
      const decisions = page.getByRole("region", { name: /^Decisions/ });
      await decisions.getByText("→ All five").waitFor();
      await decisions.getByText("Which ones?").waitFor();
      await decisions.getByText("Approved").waitFor();
      expect(await decisions.getByRole("link", { name: /T-554:7/ }).getAttribute("href")).toMatch(/T-554\?m=7$/);

      // A project only the records name can be chosen, and keeps them to it.
      await page.getByRole("combobox", { name: "Filter by project" }).click();
      await page.getByRole("option", { name: "#notes" }).click();
      await expect.poll(() => decisions.getByRole("link").count()).toBe(1);
      expect(await docs.getByRole("link").allTextContents()).toEqual([expect.stringContaining("D-78")]);
      await page.getByRole("combobox", { name: "Filter by project" }).click();
      await page.getByRole("option", { name: "All projects" }).click();

      await page.getByRole("link", { name: "The day before" }).click();
      await expect.poll(() => asked.length).toBe(2);
      expect(Date.parse(asked[1] ?? "")).toBe(Date.parse(asked[0] ?? "") - DAY_MS);
      await docs.getByText("No Doc changed this day.").waitFor();
      await decisions.getByText("Nothing was decided this day.").waitFor();
    } finally {
      await context.close();
    }
  }, 90_000);
});
